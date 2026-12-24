-- TEST only. Run the entire script together, never commit the fixture.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '8s';
do $test$
declare
  admin_id uuid; editor_id uuid; pending_id uuid; k text := 'bestelling-test-' || gen_random_uuid();
  board jsonb; command jsonb; item jsonb; oid uuid; r jsonb; source jsonb;
begin
  select id into strict admin_id from public.profiles where role='admin' and access_status='approved' limit 1;
  select id into strict editor_id from public.profiles where role='editor' and access_status='approved' limit 1;
  select id into strict pending_id from public.profiles where access_status='pending' limit 1;
  if has_table_privilege('anon','public.products','UPDATE') or
    not (select relrowsecurity from pg_class c where c.oid='public.products'::regclass)
    then raise exception 'product grants or RLS'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  insert into public.products(id,name,category,control_type,unit)
    values(k,k,(select name from public.categories limit 1),'quantity','kg');
  perform set_config('request.jwt.claim.sub',pending_id::text,true);
  update public.products set min_value=10 where id=k;
  if found or exists(select from public.products where id=k) then raise exception 'pending access'; end if;
  perform set_config('request.jwt.claim.sub',editor_id::text,true);
  update public.products set min_value=2 where id=k;
  if not found then raise exception 'active editor'; end if;
  begin
    update public.products set is_active=false where id=k;
    raise exception 'editor archived a product';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  update public.products set is_active=false where id=k;
  if not found then raise exception 'admin archive'; end if;
  perform set_config('request.jwt.claim.sub',editor_id::text,true);
  update public.products set min_value=7 where id=k;
  if found then raise exception 'editor changed archived product'; end if;
  update public.products set is_active=true where id=k;
  if found then raise exception 'editor restored product'; end if;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  update public.products set is_active=true where id=k and not is_active and min_value=2;
  if not found then raise exception 'admin restore'; end if;
  perform set_config('request.jwt.claim.sub',editor_id::text,true);
  select v into strict item from jsonb_array_elements(public.kitchen_v098_orders(0,false)->'products') v where v->>'id'=k;
  source:=jsonb_build_object('product',k,'revision',item->'revision','count_id',item->'count_id');
  command:=source||jsonb_build_object('action','request','unit','unid.','qty',5,'token',gen_random_uuid());
  oid:=public.kitchen_v098_change(command);
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  begin
    perform public.kitchen_v098_change(command||jsonb_build_object('token',gen_random_uuid()));
    raise exception 'duplicate accepted';
  exception when sqlstate 'KC096' then null; end;
  perform public.kitchen_v098_change(command||jsonb_build_object('id',oid,'action','review','version',1,'token',gen_random_uuid()));
  perform public.kitchen_v098_change(source||jsonb_build_object('id',oid,'action','order','version',2,'token',gen_random_uuid()));
  command:=jsonb_build_object('id',oid,'action','receive','version',3,'qty',2,'token',gen_random_uuid());
  perform public.kitchen_v098_change(command);
  perform public.kitchen_v098_change(command);
  perform public.kitchen_v098_change(jsonb_build_object('id',oid,'action','cancel','version',4,'token',gen_random_uuid()));
  begin
    perform public.kitchen_v098_change(command||jsonb_build_object('token',gen_random_uuid(),'version',5));
    raise exception 'receipt after cancellation';
  exception when sqlstate 'KC099' then null; end;
  perform set_config('request.jwt.claim.sub',editor_id::text,true);
  board:=public.kitchen_v098_orders(25,false);
  select v into strict r from jsonb_array_elements(board->'orders') v where v->>'id'=oid::text;
  if r->>'state' is distinct from 'cancelled' or r->>'unit' is distinct from 'unid.'
    or (r->>'qty')::numeric is distinct from 5 or (r->>'received')::numeric is distinct from 2
    or jsonb_array_length(r->'events') is distinct from 5 or r#>>'{events,3,state}' is distinct from 'partial'
    or (select v from jsonb_array_elements(board->'products') v where v->>'id'=k) is distinct from item
    or exists(select from public.inventory_values where product_id=k)
    then raise exception 'partial cancellation or inventory changed'; end if;
end $test$;
select 'permissions and cancelled balance OK' as result;
rollback;
