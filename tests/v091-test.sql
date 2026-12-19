-- Supabase Test only. Run in a single transaction without committing fixtures.
begin;
do $test$
declare
  editor_id uuid;
  admin_id uuid;
  pending_id uuid;
  k text := 'fixture-' || gen_random_uuid();
  sample_request uuid := gen_random_uuid();
  delivery_id uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  count_id uuid;
  result jsonb;
  meta jsonb;
  vals jsonb := jsonb_build_object(k,0);
  initial_counts bigint := (select count(*) from public.inventory_snapshots);
  n bigint := (select count(*) from public.inventory_values);
begin
  select id into strict admin_id from public.profiles where role='admin' and access_status='approved' limit 1;
  select id into strict editor_id from public.profiles where role='editor' and access_status='approved' limit 1;
  select id into strict pending_id from public.profiles where access_status='pending' limit 1;
  if has_function_privilege('anon','public.kitchen_v091_read(uuid[],boolean)','execute')
     or has_function_privilege('anon','public.kitchen_v091_save(date,jsonb,uuid,jsonb)','execute')
     or has_function_privilege('authenticated','public.kitchen_v091_delivery(uuid,uuid,text)','execute')
  then raise exception 'ACL'; end if;
  insert into private.kitchen_access_requests(id,display_name,email,status)
    values(sample_request,'Fixture',sample_request::text||'@example.invalid','rejected');
  set local role service_role;
  perform public.kitchen_v091_delivery(sample_request,delivery_id,'sent');
  perform public.kitchen_v091_delivery(sample_request,delivery_id,'delivered');
  reset role;
  if not exists(select from private.kitchen_access_requests where id=sample_request and delivery_event='delivered')
    then raise exception 'delivery'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',pending_id::text,true);
  begin perform public.kitchen_v091_read('{}',false);raise exception 'pending read';
    exception when insufficient_privilege then null;end;
  begin perform public.kitchen_v091_save(current_date,vals,request_id,null);raise exception 'pending save';
    exception when insufficient_privilege then null;end;
  perform set_config('request.jwt.claim.sub',editor_id::text,true);
  begin perform public.kitchen_v091_read('{}',true);raise exception 'editor export';
    exception when insufficient_privilege then null;end;
  begin perform public.kitchen_v091_reopen(sample_request);raise exception 'editor reopen';
    exception when insufficient_privilege then null;end;
  insert into public.products(id,name,category,control_type,unit,min_value,is_active)
    values(k,k,(select name from public.categories limit 1),'quantity','kg',0,true);
  select jsonb_build_object(k,jsonb_build_object('revision',revision,'unit',unit,'type',control_type))
    into meta from public.products where id=k;
  update public.products set unit='L' where id=k;
  begin perform public.kitchen_v091_save(current_date,vals,request_id,meta);raise exception 'stale';
    exception when sqlstate 'KC091' then null;end;
  begin perform public.kitchen_v091_save(current_date,vals,request_id,null);raise exception 'missing metadata';
    exception when sqlstate 'KC091' then null;end;
  select jsonb_build_object(k,jsonb_build_object('revision',revision,'unit',unit,'type',control_type))
    into meta from public.products where id=k;
  begin perform public.kitchen_v091_save(current_date,vals,request_id,jsonb_set(meta,array[k,'unit'],'"kg"'));raise exception 'unit';
    exception when sqlstate 'KC091' then null;end;
  count_id:=public.kitchen_v091_save(current_date,vals,request_id,meta);
  result:=public.kitchen_v091_read(array[count_id],false);
  if not exists(select from jsonb_array_elements(result->'snapshots') s
    where s->>'id'=count_id::text and s->'values'='null'::jsonb) then raise exception 'cache'; end if;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  perform public.kitchen_v091_reopen(sample_request);
  if not exists(select from jsonb_array_elements(public.kitchen_v09_admin_list()->'requests') r
    where r->>'id'=sample_request::text and r->>'status'='pending') then raise exception 'reopen';end if;
  update public.products set is_active=false where id=k;
  result:=public.kitchen_v091_read(array[count_id],true);
  if jsonb_array_length(result->'snapshots')<>initial_counts+1 or (result->>'valueCount')::bigint<>n+1
    or not exists(select from jsonb_array_elements(result->'snapshots') s
    where s->>'id'=count_id::text and s->'values'=vals) then raise exception 'backup';end if;
  perform set_config('request.jwt.claim.sub',editor_id::text,true);
  begin perform public.kitchen_v091_save(current_date,vals,gen_random_uuid(),meta);raise exception 'archive';
    exception when sqlstate 'KC091' then null;end;
  if public.kitchen_v091_save(current_date,vals,request_id,null) is distinct from count_id
     or public.save_inventory_count(current_date,vals,request_id) is distinct from count_id
     or (select count(*) from public.inventory_snapshots)<>initial_counts+1 then raise exception 'retry';end if;
  begin perform public.kitchen_v091_save(current_date,jsonb_build_object(k,2),request_id,meta);raise exception 'changed replay';
    exception when unique_violation then null;end;
  reset role;
end $test$;
select 'ok' as assertions;
rollback;
