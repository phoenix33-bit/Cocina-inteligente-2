-- Kitchen Stock Control · Test only. Missing records may be inserted, never overwritten.
-- History is validated as data. No imported command is ever executed.
create function private.kitchen_v0910_order(o private.kitchen_orders, history jsonb, add_line boolean)
returns integer language plpgsql security invoker set search_path='' as $$
declare
 e private.kitchen_order_events; last_state text; amount numeric; received_qty numeric:=0;
 units text; op text; seq integer:=0; delta numeric; memo text; last_at timestamptz;
begin
 if o.id is null or o.version is null or o.version<1 or o.updated_at is null or not isfinite(o.updated_at)
    or length(btrim(coalesce(o.name,''))) not between 1 and 200 or o.note is null or length(o.note)>200
    or o.version is distinct from jsonb_array_length(history) then raise invalid_parameter_value; end if;
 if add_line then insert into private.kitchen_orders select (o).*; end if;
 for e in select * from jsonb_populate_recordset(null::private.kitchen_order_events,history) order by version loop
   seq:=seq+1;
   op:=e.command->>'action';
   if e.order_id is distinct from o.id or e.actor is null or e.token is null or e.version is distinct from seq
      or e.at is null or not isfinite(e.at) or e.at<last_at or length(e.command::text)>4096
      or e.command->>'token' is distinct from e.token::text or op is null
      or (seq>1 and (e.command->>'id' is distinct from o.id::text
          or (e.command->>'version')::integer is distinct from seq-1))
      or last_state in ('received','cancelled') then raise invalid_parameter_value; end if;
   last_at:=e.at;
   if op in ('request','review','receive') then
     delta:=(e.command->>'qty')::numeric;
     if delta is null or not(delta>0 and delta<=1000000) or delta<>round(delta,3) then raise invalid_parameter_value; end if;
   end if;
   if op='request' and seq=1 and e.command->>'product'=o.product then last_state:='requested';
   elsif op='review' and last_state in ('requested','reviewed') then last_state:='reviewed';
   elsif op='order' and last_state='reviewed' then last_state:='ordered';
   elsif op='receive' and last_state in ('ordered','partial') then
     received_qty:=received_qty+delta;
     if received_qty>amount then raise invalid_parameter_value; end if;
     last_state:=case when received_qty=amount then 'received' else 'partial' end;
   elsif op='cancel' and seq>1 then last_state:='cancelled';
   else raise invalid_parameter_value;
   end if;
   if op in ('request','review') then
     amount:=delta; units:=e.command->>'unit'; memo:=btrim(coalesce(e.command->>'note',''));
     if coalesce(units,'') not in ('kg','g','L','ml','unid.','bandejas','cajas','bolsas','baldes','botellas','paquetes')
       or length(memo)>200 then raise invalid_parameter_value; end if;
   end if;
   if row(e.state,e.qty,e.unit,e.received) is distinct from row(last_state,amount,units,received_qty)
     then raise invalid_parameter_value; end if;
   if add_line then insert into private.kitchen_order_events select (e).*; end if;
 end loop;
 if row(o.state,o.qty,o.unit,o.received,o.note) is distinct from row(last_state,amount,units,received_qty,memo)
   then raise invalid_parameter_value; end if;
 return seq;
end $$;
revoke all on function private.kitchen_v0910_order(private.kitchen_orders,jsonb,boolean) from public,anon,authenticated,service_role;

create function private.kitchen_v0910_restore(p_doc jsonb,p_expected text)
returns jsonb language plpgsql volatile security definer set search_path='' set timezone='UTC' as $$
declare
 actor_id uuid:=auth.uid(); writing boolean:=p_expected is not null;
 stamp text; plan_key text; section text; rec jsonb; ref text; nm text; d date; ts timestamptz;
 k text; sid uuid; old_snapshot public.inventory_snapshots; old_product public.products;
 ids jsonb; recipe_ids jsonb; snapshot_ids jsonb; seen jsonb; initial_sort integer;
 cats_n int:=0; products_n int:=0; snapshots_n int:=0; values_n int:=0; checks_n int:=0;
 recipes_n int:=0; photos_n int:=0; orders_n int:=0; events_n int:=0; row_n int;
 img bytea; small_img bytea; o private.kitchen_orders; history jsonb; histories jsonb; missing boolean;
begin
 if actor_id is null or private.is_admin() is not true then raise insufficient_privilege; end if;
 if writing then
   if p_doc is null or p_expected='' then raise invalid_parameter_value; end if;
   -- Serialize only the explicit commit. An in-flight edit invalidates this preview.
   lock table public.categories,public.products,public.inventory_snapshots,public.inventory_values,
     public.stock_checks,public.recipes,public.recipe_items,private.kitchen_photos,
     private.kitchen_orders,private.kitchen_order_events,private.kitchen_buyers in share row exclusive mode nowait;
 end if;
 stamp:=md5(concat_ws('|',actor_id,public.kitchen_v093_revision(),
   (select string_agg(token::text,',' order by token) from private.kitchen_order_events),
   (select string_agg(user_id::text,',' order by user_id) from private.kitchen_buyers)));
 if p_doc is null then return jsonb_build_object('stamp',stamp); end if;
 if p_doc->>'format' is distinct from 'KSC-TEST-1' or jsonb_typeof(p_doc->'legacy') is distinct from 'boolean'
    or octet_length(p_doc::text)>16777216
    then raise invalid_parameter_value; end if;
 plan_key:=md5(stamp||p_doc::text);
 if writing and plan_key<>p_expected then raise exception 'Vista previa vencida' using errcode='KC110'; end if;
 foreach section in array array['cats','products','snapshots','checks','recipes','photos','orders','events'] loop
   if jsonb_typeof(p_doc->section) is distinct from 'array' or jsonb_array_length(p_doc->section)>50000
     then raise invalid_parameter_value; end if;
 end loop;
 -- Duplicate identifiers and broken links invalidate the whole document even in preview.
 foreach section in array array['products','recipes','orders','events'] loop
   ref:=case when section='events' then 'token' else 'id' end;
   if exists(select 1 from jsonb_array_elements(p_doc->section) a
     group by a->>ref having count(*)>1 or a->>ref is null) then raise invalid_parameter_value; end if;
 end loop;
 select coalesce(jsonb_object_agg(x->>'id',x->>'type'),'{}') into ids from jsonb_array_elements(p_doc->'products') x;
 select coalesce(jsonb_object_agg(x->>'id',true),'{}') into recipe_ids from jsonb_array_elements(p_doc->'recipes') x;
 if exists(select 1 from jsonb_array_elements(p_doc->'products') x where x->>'active'='true'
     group by lower(btrim(x->>'name')) having count(*)>1)
    or exists(select 1 from jsonb_array_elements_text(p_doc->'cats') x group by lower(btrim(x)) having count(*)>1)
    then raise invalid_parameter_value; end if;
 select coalesce(max(sort_order),0) into initial_sort from public.categories;
 for rec in select value from jsonb_array_elements(p_doc->'cats') loop
   nm:=rec#>>'{}';
   if jsonb_typeof(rec)<>'string' or length(btrim(nm)) not between 1 and 160 then raise invalid_parameter_value; end if;
   if not exists(select 1 from public.categories where name=nm) then
     if exists(select 1 from public.categories where lower(btrim(name))=lower(btrim(nm))) then
       raise exception 'Categoría ambigua' using errcode='KC111'; end if;
     cats_n:=cats_n+1;
     if writing then insert into public.categories(name,sort_order) values(nm,initial_sort+cats_n); end if;
   end if;
 end loop;
 for rec in select value from jsonb_array_elements(p_doc->'products') loop
   k:=rec->>'id'; nm:=rec->>'name';
   if jsonb_typeof(rec->'id')<>'string' or jsonb_typeof(rec->'name') is distinct from 'string'
      or k!~'^[a-zA-Z0-9_-]{1,80}$' or k in ('__proto__','constructor','prototype','toString','valueOf','hasOwnProperty')
      or length(btrim(coalesce(nm,''))) not between 1 and 200 or not coalesce((p_doc->'cats') ? (rec->>'cat'),false)
      or jsonb_typeof(rec->'active') is distinct from 'boolean'
      or jsonb_typeof(rec->'min') is distinct from 'number' or (rec->>'min')::numeric<0
      or coalesce(jsonb_typeof(rec->'initial'),'null') not in ('number','null') or (rec->>'initial')::numeric<0
      or coalesce(jsonb_typeof(rec->'packQty'),'null') not in ('number','null') or (rec->>'packQty')::numeric<=0
      or (rec->>'type'='percent' and ((rec->>'initial')::numeric>100 or (rec->>'min')::numeric>100))
      or (rec->>'packQty' is not null and coalesce(rec->>'packUnit','')='')
      or coalesce(rec->>'packUnit','') not in ('','kg','g','L','ml','unid.')
      or coalesce((rec->>'controlEvery')::int,0) not between 1 and 365
      or coalesce(rec->>'type','') not in ('quantity','percent') or
        (case when rec->>'type'='percent' then coalesce(rec->>'unit','')<>'%'
         else coalesce(rec->>'unit','') not in ('kg','g','L','ml','unid.','cajas','bandejas','bolsas','baldes') end)
      then raise invalid_parameter_value; end if;
   select * into old_product from public.products where id=k;
   if found then
     if old_product.unit<>rec->>'unit' or old_product.control_type<>rec->>'type'
       or (p_doc->>'legacy'='true' and lower(btrim(old_product.name))<>lower(btrim(nm)))
       then raise exception 'Producto incompatible' using errcode='KC111'; end if;
   else
     if exists(select 1 from public.products where lower(btrim(name))=lower(btrim(nm))) then
       raise exception 'Producto ambiguo' using errcode='KC111'; end if;
     products_n:=products_n+1;
     if writing then
       insert into public.products(id,name,category,control_type,unit,min_value,initial_value,pack_qty,pack_unit,note,
        aliases,control_every_days,is_active,created_by,updated_by)
       values(k,nm,rec->>'cat',rec->>'type',rec->>'unit',(rec->>'min')::numeric,(rec->>'initial')::numeric,
        (rec->>'packQty')::numeric,rec->>'packUnit',coalesce(rec->>'note',''),coalesce(rec->>'alias',''),
        (rec->>'controlEvery')::int,(rec->>'active')::boolean,actor_id,actor_id);
     end if;
   end if;
 end loop;
 -- Build the history index once, including deterministic IDs for pre-cloud copies.
 select coalesce(jsonb_object_agg(x.sid,true),'{}'),count(distinct x.sid)
   into snapshot_ids,row_n from (
     select case when p_doc->>'legacy'='true' then md5('ksc-legacy:'||(s->>'date')||':'||(s->>'savedAt'))::uuid
                 else (s->>'id')::uuid end as sid from jsonb_array_elements(p_doc->'snapshots') s
   ) x;
 if row_n<>jsonb_array_length(p_doc->'snapshots') or exists(
   select 1 from jsonb_array_elements(p_doc->'snapshots') s group by s->>'date',s->>'savedAt',s->'values' having count(*)>1)
   then raise invalid_parameter_value; end if;
 for rec in select value from jsonb_array_elements(p_doc->'snapshots') loop
   d:=(rec->>'date')::date;
   ts:=to_timestamp((rec->>'savedAt')::bigint/1000.0);
   sid:=case when p_doc->>'legacy'='true' then md5('ksc-legacy:'||d::text||':'||(rec->>'savedAt'))::uuid
             else (rec->>'id')::uuid end;
   if sid is null or d is null
      or coalesce(rec->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or jsonb_typeof(rec->'savedAt') is distinct from 'number' or (rec->>'savedAt')::bigint<=0 or not isfinite(d) or ts is null or not isfinite(ts)
      or jsonb_typeof(rec->'values') is distinct from 'object' or rec->'values'='{}'
      or exists(select 1 from jsonb_each(rec->'values') v where not(ids ? v.key)
         or jsonb_typeof(v.value) not in ('number','null') or (v.value#>>'{}')::numeric<0
         or (ids->>v.key='percent' and (v.value#>>'{}')::numeric>100))
     then raise invalid_parameter_value; end if;
   select * into old_snapshot from public.inventory_snapshots s where s.id=sid;
   if not found and p_doc->>'legacy'='true' then
     select * into old_snapshot from public.inventory_snapshots s where s.stock_date=d
       and date_trunc('milliseconds',s.saved_at)=ts limit 1;
   end if;
   if found then
     if old_snapshot.stock_date<>d or date_trunc('milliseconds',old_snapshot.saved_at)<>ts
        or (select jsonb_object_agg(product_id,value) from public.inventory_values where snapshot_id=old_snapshot.id)
           is distinct from rec->'values' then raise exception 'Conteo incompatible' using errcode='KC112'; end if;
   else
     -- A second ID cannot be used to replay an identical historical count.
     if exists(select 1 from public.inventory_snapshots s where s.stock_date=d and date_trunc('milliseconds',s.saved_at)=ts
       and (select jsonb_object_agg(product_id,value) from public.inventory_values where snapshot_id=s.id)=rec->'values')
       then raise exception 'Conteo duplicado' using errcode='KC112'; end if;
     snapshots_n:=snapshots_n+1;
     values_n:=values_n+(select count(*) from jsonb_object_keys(rec->'values'));
     if writing then
       insert into public.inventory_snapshots(id,stock_date,saved_at,created_by)
         values(sid,d,ts,(select id from auth.users where id=(rec->>'createdBy')::uuid));
       insert into public.inventory_values(snapshot_id,product_id,value)
         select sid,key,value::numeric from jsonb_each_text(rec->'values');
     end if;
   end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(p_doc->'checks') c group by c->>'id',c->>'date' having count(*)>1)
   then raise invalid_parameter_value; end if;
 for rec in select value from jsonb_array_elements(p_doc->'checks') loop
   k:=rec->>'id'; d:=(rec->>'date')::date; ts:=to_timestamp((rec->>'at')::bigint/1000.0);
   if k is null or not(ids ? k) or d is null or coalesce(rec->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or not isfinite(d) or ts is null or not isfinite(ts)
     then raise invalid_parameter_value; end if;
   if not exists(select 1 from public.stock_checks where product_id=k and stock_date=d) then
     checks_n:=checks_n+1;
     if writing then insert into public.stock_checks(stock_date,product_id,checked_at) values(d,k,ts); end if;
   end if;
 end loop;
 for rec in select value from jsonb_array_elements(p_doc->'recipes') loop
   k:=rec->>'id'; nm:=rec->>'name';
   if k!~'^[a-zA-Z0-9_-]{1,80}$' or k in ('__proto__','constructor','prototype') or length(btrim(coalesce(nm,''))) not between 1 and 150
      or (rec->>'out' is not null and not(ids ? (rec->>'out')))
      or jsonb_typeof(rec->'archived') is distinct from 'boolean' or length(rec::text)>66000
      or coalesce(rec->>'yu','') not in ('g','kg','ml','L','unid.')
      or (rec->>'yq' is not null and not((rec->>'yq')::numeric>0 and (rec->>'yq')::numeric<=1000000))
      or jsonb_typeof(rec->'items') is distinct from 'array' or jsonb_array_length(rec->'items')>100
      or exists(select 1 from jsonb_array_elements(rec->'items') i where length(btrim(coalesce(i->>'n',''))) not between 1 and 200
        or coalesce(i->>'u','') not in ('g','kg','ml','L','unid.')
        or jsonb_typeof(i->'q') is distinct from 'number' or not((i->>'q')::numeric>0 and (i->>'q')::numeric<=1000000)
        or (i->>'pid' is not null and not(ids ? (i->>'pid')))) then raise invalid_parameter_value; end if;
   if not exists(select 1 from public.recipes where id=k) then
     recipes_n:=recipes_n+1;
     if writing then
       insert into public.recipes(id,name,output_product_id,yield_qty,yield_unit,steps,notes,archived,created_by)
         values(k,nm,rec->>'out',(rec->>'yq')::numeric,rec->>'yu',coalesce(rec->>'steps',''),
           coalesce(rec->>'notes',''),(rec->>'archived')::boolean,actor_id);
       insert into public.recipe_items(recipe_id,product_id,ingredient_name,quantity,unit,note,line_no)
         select k,i->>'pid',i->>'n',(i->>'q')::numeric,i->>'u',coalesce(i->>'note',''),n
         from jsonb_array_elements(rec->'items') with ordinality a(i,n);
     end if;
   end if;
 end loop;
 seen:='{}';
 for rec in select value from jsonb_array_elements(p_doc->'photos') loop
   k:=rec->>'id'; ref:=(rec->>'kind')||':'||k;
   if ref is null or seen ? ref or rec->>'kind' not in ('product','recipe')
     or not((case rec->>'kind' when 'product' then ids else recipe_ids end) ? k)
     then raise invalid_parameter_value; end if;
   seen:=seen||jsonb_build_object(ref,true);
   img:=decode(rec->>'image','base64'); small_img:=decode(rec->>'thumb','base64');
   if img is null or small_img is null or octet_length(img) not between 100 and 245760
     or octet_length(small_img) not between 100 and 8192
     or exists(select 1 from unnest(array[img,small_img]) b where substr(b,1,3)<>decode('ffd8ff','hex')
       or substr(b,octet_length(b)-1)<>decode('ffd9','hex')) then raise invalid_parameter_value; end if;
   if not exists(select 1 from private.kitchen_photos where
     (rec->>'kind'='product' and product_id=k) or (rec->>'kind'='recipe' and recipe_id=k)) then
     photos_n:=photos_n+1;
     if writing then
       insert into private.kitchen_photos(product_id,recipe_id,image,thumb,updated_by) values(
         case when rec->>'kind'='product' then k end,case when rec->>'kind'='recipe' then k end,img,small_img,actor_id);
     end if;
   end if;
 end loop;
 -- Only order histories are eligible. No roles, delegations, credentials or access requests.
 select coalesce(jsonb_object_agg(order_id,rows_for_order),'{}') into histories from
   (select e->>'order_id' order_id,jsonb_agg(e) rows_for_order from jsonb_array_elements(p_doc->'events') e group by 1) h;
 seen:='{}';
 for o in select * from jsonb_populate_recordset(null::private.kitchen_orders,p_doc->'orders') loop
   history:=histories->o.id::text;
   if history is null or o.product is null or not(ids ? o.product)
     or (o.count_id is not null and not(snapshot_ids ? o.count_id::text)) then raise invalid_parameter_value; end if;
   histories:=histories-o.id::text;
   missing:=not exists(select 1 from private.kitchen_orders where id=o.id);
   if not missing and exists(select 1 from private.kitchen_orders where id=o.id and product<>o.product)
     then raise exception 'Pedido incompatible' using errcode='KC113'; end if;
   if o.state not in ('cancelled','received') then
     if seen ? o.product or (missing and exists(select 1 from private.kitchen_orders
        where product=o.product and state not in ('received','cancelled'))) then
       raise exception 'Pedido abierto duplicado' using errcode='KC113'; end if;
     seen:=seen||jsonb_build_object(o.product,true);
   end if;
   if not missing and exists(select 1 from jsonb_array_elements(history) x
       where not exists(select 1 from private.kitchen_order_events h where h.order_id=o.id
         and h.token=(x->>'token')::uuid and h.command=x->'command' and h.version=(x->>'version')::integer))
       then raise exception 'Historia de pedido incompatible' using errcode='KC113'; end if;
   if missing and exists(select 1 from jsonb_array_elements(history) x join private.kitchen_order_events h
     on h.token=(x->>'token')::uuid) then raise exception 'Evento duplicado' using errcode='KC113'; end if;
   row_n:=private.kitchen_v0910_order(o,history,writing and missing);
   if missing then orders_n:=orders_n+1; events_n:=events_n+row_n; end if;
 end loop;
 if histories<>'{}' then raise invalid_parameter_value; end if;
 return jsonb_build_object('stamp',stamp,'key',plan_key,'applied',writing,'add',jsonb_build_object(
   'cats',cats_n,'products',products_n,'snapshots',snapshots_n,'values',values_n,'checks',checks_n,
   'recipes',recipes_n,'photos',photos_n,'orders',orders_n,'events',events_n));
end $$;

create function public.kitchen_v0910_restore(p_doc jsonb,p_expected text)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.kitchen_v0910_restore(p_doc,p_expected)
$$;
revoke all on function private.kitchen_v0910_restore(jsonb,text),public.kitchen_v0910_restore(jsonb,text) from public,anon,service_role;
grant execute on function private.kitchen_v0910_restore(jsonb,text),public.kitchen_v0910_restore(jsonb,text) to authenticated;
