-- Kitchen Stock Control Test, 0.9.3. No inventory or auth changes.
alter table public.recipe_items add column line_no integer not null default 0;
create index kitchen_recipe_lines on public.recipe_items(recipe_id,line_no);
alter table public.recipes add column archived boolean not null default false;
-- Only the atomic recipe operation writes these previously unused tables.
revoke insert,update,delete on public.recipes,public.recipe_items from authenticated,anon,public;
create table private.kitchen_photos(
 product_id text unique references public.products(id) on update cascade on delete cascade,
 recipe_id text unique references public.recipes(id) on update cascade on delete cascade,
 version uuid primary key default gen_random_uuid(),
 thumb bytea not null check(octet_length(thumb) between 100 and 8192),
 image bytea not null check(octet_length(image) between 100 and 245760),
 updated_by uuid not null, updated_at timestamptz not null default clock_timestamp(),
 check(num_nonnulls(product_id,recipe_id)=1)
);
alter table private.kitchen_photos enable row level security;
revoke all on private.kitchen_photos from public,anon,authenticated;
grant select on private.kitchen_photos to authenticated;
create policy read_photos on private.kitchen_photos for select to authenticated using ((select private.is_editor()));

create function public.kitchen_v093_revision()
returns text language sql stable security invoker set search_path='' as $$
 select case when private.is_editor() then concat_ws('|',public.kitchen_v09_revision(),
  (select md5(coalesce(string_agg(id||':'||updated_at::text,',' order by id),'')) from public.recipes),
  (select md5(coalesce(string_agg(version::text,',' order by version),'')) from private.kitchen_photos)) end
$$;
create function public.kitchen_v093_read(p_cached uuid[],p_export boolean)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare b jsonb;
begin
 b:=public.kitchen_v092_read(p_cached,p_export);
 return b||jsonb_build_object('revision',public.kitchen_v093_revision(),
 'recipes',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'out',r.output_product_id,
   'yq',r.yield_qty,'yu',r.yield_unit,'steps',r.steps,'notes',r.notes,'version',r.updated_at,'archived',r.archived,
   'items',coalesce((select jsonb_agg(jsonb_build_object('pid',i.product_id,'n',i.ingredient_name,
    'q',i.quantity,'u',i.unit,'note',i.note) order by i.line_no,i.id)
   from public.recipe_items i where i.recipe_id=r.id),'[]'::jsonb)) order by r.name,r.id)
   from public.recipes r where p_export or not r.archived),'[]'::jsonb),
 'photos',coalesce((select jsonb_agg(jsonb_build_object('kind',case when f.product_id is null then 'recipe' else 'product' end,
   'id',coalesce(f.product_id,f.recipe_id),'version',f.version,'thumb',replace(encode(f.thumb,'base64'),chr(10),'')) order by f.version)
   from private.kitchen_photos f where p_export or exists(select 1 from public.products p where p.id=f.product_id and p.is_active)
   or exists(select 1 from public.recipes r where r.id=f.recipe_id and not r.archived)),'[]'::jsonb));
end $$;

create function public.kitchen_v093_photo(p_version uuid)
returns text language sql stable security invoker set search_path='' as $$
 select replace(encode(image,'base64'),chr(10),'') from private.kitchen_photos
 where version=p_version and private.is_editor()
$$;
create function private.kitchen_v093_set_photo(p_kind text,p_id text,p_expected uuid,p_image text,p_thumb text)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare old_id uuid; new_id uuid; img bytea; mini bytea;
begin
 if not private.is_editor() then raise insufficient_privilege; end if;
 if p_kind='product' then
   perform 1 from public.products where id=p_id and is_active for no key update;
 elsif p_kind='recipe' then
   perform 1 from public.recipes where id=p_id and not archived for no key update;
 else raise invalid_parameter_value; end if;
 if not found then raise exception 'Registro no disponible' using errcode='KC093'; end if;
 select version into old_id from private.kitchen_photos
 where (p_kind='recipe' and recipe_id=p_id) or (p_kind='product' and product_id=p_id);
 if old_id is distinct from p_expected then raise exception 'Foto modificada' using errcode='KC093'; end if;
 if p_image is null and p_thumb is null then
   if not private.is_admin() then raise insufficient_privilege; end if;
   if old_id is null then raise invalid_parameter_value; end if;
   delete from private.kitchen_photos where version=old_id;
   return old_id;
 end if;
 if p_image is null or p_thumb is null or length(p_image)>327680 or length(p_thumb)>10924 then raise invalid_parameter_value; end if;
 img:=decode(p_image,'base64'); mini:=decode(p_thumb,'base64');
 if substring(img from 1 for 3)<>decode('ffd8ff','hex') or substring(mini from 1 for 3)<>decode('ffd8ff','hex')
   or substring(img from octet_length(img)-1)<>decode('ffd9','hex')
   or substring(mini from octet_length(mini)-1)<>decode('ffd9','hex') then raise invalid_parameter_value; end if;
 delete from private.kitchen_photos where version=old_id;
 insert into private.kitchen_photos(product_id,recipe_id,image,thumb,updated_by)
   values(case when p_kind='product' then p_id end,case when p_kind='recipe' then p_id end,img,mini,auth.uid())
   returning version into new_id;
 return new_id;
end $$;
create function public.kitchen_v093_set_photo(p_kind text,p_id text,p_expected uuid,p_image text,p_thumb text)
returns uuid language sql volatile security invoker set search_path='' as $$
 select private.kitchen_v093_set_photo(p_kind,p_id,p_expected,p_image,p_thumb)
$$;

create function private.kitchen_v093_recipe(p_record jsonb,p_expected timestamptz,p_archive boolean)
returns text language plpgsql volatile security definer set search_path='' as $$
declare k text:=p_record->>'id'; prev timestamptz; a boolean; nm text:=btrim(p_record->>'name');
 amount numeric:=(p_record->>'yq')::numeric; item jsonb; ord int:=0;
begin
 if not private.is_editor() then raise insufficient_privilege; end if;
 if k is null or length(k) not between 1 and 80 or p_archive is null then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(hashtextextended('recipe:'||k,0));
 select updated_at,archived into prev,a from public.recipes where id=k for update;
 if prev is distinct from p_expected or a then raise exception 'Receta modificada' using errcode='KC093'; end if;
 if p_archive then
   if not private.is_admin() then raise insufficient_privilege; end if;
   if prev is null then raise invalid_parameter_value; end if;
   update public.recipes set archived=true,updated_at=clock_timestamp() where id=k;
   return k;
 end if;
 if nm is null or length(nm) not between 1 and 150 or length(p_record::text)>65536
   or coalesce(p_record->>'yu','') not in ('g','kg','ml','L','unid.')
   or (amount is not null and not (amount>0 and amount<=1000000))
   or jsonb_typeof(p_record->'items') is distinct from 'array' or jsonb_array_length(p_record->'items')>100
   then raise invalid_parameter_value; end if;
 if prev is null then insert into public.recipes(id,name,created_by) values(k,nm,auth.uid()); end if;
 update public.recipes set name=nm,output_product_id=p_record->>'out',yield_qty=amount,
   yield_unit=p_record->>'yu',steps=coalesce(p_record->>'steps',''),notes=coalesce(p_record->>'notes',''),
   updated_at=clock_timestamp() where id=k;
 delete from public.recipe_items where recipe_id=k;
 for item in select value from jsonb_array_elements(p_record->'items') loop
   ord:=ord+1;
   if length(btrim(coalesce(item->>'n',''))) not between 1 and 200 or
     coalesce(item->>'u','') not in ('g','kg','ml','L','unid.') or
     not (coalesce((item->>'q')::numeric,0)>0 and (item->>'q')::numeric<=1000000)
     then raise invalid_parameter_value; end if;
   insert into public.recipe_items(recipe_id,line_no,product_id,ingredient_name,quantity,unit,note)
     values(k,ord,item->>'pid',item->>'n',(item->>'q')::numeric,item->>'u',coalesce(item->>'note',''));
 end loop;
 return k;
end $$;
create function public.kitchen_v093_recipe(p_record jsonb,p_expected timestamptz,p_archive boolean)
returns text language sql volatile security invoker set search_path='' as $$
 select private.kitchen_v093_recipe(p_record,p_expected,p_archive)
$$;
do $acl$
declare f regprocedure;
begin
 foreach f in array array[
   'public.kitchen_v093_revision()'::regprocedure,
   'public.kitchen_v093_read(uuid[],boolean)'::regprocedure,
   'public.kitchen_v093_photo(uuid)'::regprocedure,
   'public.kitchen_v093_set_photo(text,text,uuid,text,text)'::regprocedure,
   'private.kitchen_v093_set_photo(text,text,uuid,text,text)'::regprocedure,
   'public.kitchen_v093_recipe(jsonb,timestamptz,boolean)'::regprocedure,
   'private.kitchen_v093_recipe(jsonb,timestamptz,boolean)'::regprocedure
 ] loop
   execute format('revoke all on function %s from public,anon,service_role',f);
   execute format('grant execute on function %s to authenticated',f);
 end loop;
end $acl$;
