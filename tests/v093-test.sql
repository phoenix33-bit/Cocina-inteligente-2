-- Only on Kitchen Stock Control Test, as one rolled-back transaction.
begin;
do $checks$
declare
 a uuid; e uuid; p uuid; k text; r text:=gen_random_uuid()::text; meta jsonb; ver uuid; original text;
 entry jsonb; img text:=encode(decode('ffd8ff'||repeat('01',100)||'ffd9','hex'),'base64');
begin
 select id into strict a from public.profiles where role='admin' and access_status='approved' limit 1;
 select id into strict e from public.profiles where role='editor' and access_status='approved' limit 1;
 select id into strict p from public.profiles where access_status='pending' limit 1;
 select id into strict k from public.products where is_active and not exists(select from private.kitchen_photos f where f.product_id=products.id) limit 1;
 entry:=jsonb_build_object('id',r,'name','Test','yu','kg','out',k,'items',
   jsonb_build_array(jsonb_build_object('n','Uno','q',0.5,'u','kg','pid',k),
                     jsonb_build_object('n','Dos','q',2,'u','g')));
 if has_function_privilege('anon','public.kitchen_v093_photo(uuid)','execute')
 or has_table_privilege('authenticated','public.recipes','update')
 then raise exception 'acl';end if;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',e::text,true);
 original:=public.kitchen_v093_revision();
 perform public.kitchen_v093_recipe(entry,null,false);
 meta:=public.kitchen_v093_read('{}',false);
 select v into meta from jsonb_array_elements(meta->'recipes') v where v->>'id'=r;
 if meta is null or meta#>>'{items,0,n}'<>'Uno' or meta#>>'{items,1,n}'<>'Dos' or original=public.kitchen_v093_revision() then raise exception 'recipe';end if;
 begin perform public.kitchen_v093_recipe(entry,null,false);raise exception 'stale recipe';exception when sqlstate 'KC093' then null;end;
 begin perform public.kitchen_v093_recipe(entry,(meta->>'version')::timestamptz,true);raise exception 'editor archive';exception when insufficient_privilege then null;end;
 perform public.kitchen_v093_recipe(entry||'{"name":"New"}',(meta->>'version')::timestamptz,false);
 begin perform public.kitchen_v093_set_photo('product',k,null,'aGVsbG8=',img);raise exception 'bad image';exception when invalid_parameter_value then null;end;
 original:=public.kitchen_v093_revision();
 ver:=public.kitchen_v093_set_photo('product',k,null,img,img);
 if original=public.kitchen_v093_revision() or decode(public.kitchen_v093_photo(ver),'base64') is distinct from decode(img,'base64') then raise exception 'image'; end if;
 begin perform public.kitchen_v093_set_photo('product',k,null,img,img);raise exception 'stale image';exception when sqlstate 'KC093' then null;end;
 begin perform public.kitchen_v093_set_photo('product',k,ver,null,null);raise exception 'editor removal';exception when insufficient_privilege then null;end;
 ver:=public.kitchen_v093_set_photo('product',k,ver,img,img);
 perform public.kitchen_v093_set_photo('recipe',r,null,img,img);
 perform set_config('request.jwt.claim.sub',p::text,true);
 if public.kitchen_v093_photo(ver) is not null then raise exception 'pending read';end if;
 begin perform public.kitchen_v093_set_photo('product',k,ver,img,img);raise exception 'pending write';exception when insufficient_privilege then null;end;
 begin perform public.kitchen_v093_recipe(entry,null,false);raise exception 'pending recipe';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform public.kitchen_v093_set_photo('product',k,ver,null,null);
 perform public.kitchen_v093_recipe(entry,(select updated_at from public.recipes where id=r),true);
 if public.kitchen_v093_photo(ver) is not null or exists(select from jsonb_array_elements(public.kitchen_v093_read('{}',false)->'recipes') v where v->>'id'=r)
 or not exists(select from jsonb_array_elements(public.kitchen_v093_read('{}',true)->'photos') v where v->>'id'=r) then raise exception 'archive or backup'; end if;
 reset role;
end $checks$;
select 'ok' as v093;
rollback;
