-- Test only. Run as one transaction; never commit test records.
begin;
do $check$
declare
  a uuid;
  e uuid;
  pending uuid;
  chicken text := 'fixture-'||gen_random_uuid();
  fish text := 'fixture-'||gen_random_uuid();
  d date := current_date;
  req_a uuid := gen_random_uuid();
  req_e uuid := gen_random_uuid();
  first_id uuid;
  next_id uuid;
  result jsonb;
  before_meta jsonb;
  reviewed jsonb;
  quantities jsonb := jsonb_build_object(chicken,8,fish,5);
  n bigint := (select count(*) from public.inventory_snapshots);
begin
  select id into strict a from public.profiles where role='admin' and access_status='approved' limit 1;
  select id into strict e from public.profiles where role='editor' and access_status='approved' limit 1;
  select id into strict pending from public.profiles where access_status='pending' limit 1;
  if has_function_privilege('anon','public.kitchen_v092_read(uuid[],boolean)','execute')
     or has_function_privilege('anon','public.kitchen_v092_save(date,jsonb,uuid,jsonb)','execute')
     or has_function_privilege('anon','private.kitchen_v092_authors()','execute')
    then raise exception 'anon'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',pending::text,true);
  begin perform public.kitchen_v092_read('{}',false);raise exception 'pending';
    exception when insufficient_privilege then null;end;
  begin perform public.kitchen_v092_save(d,quantities,req_e,null);raise exception 'pending save';
    exception when insufficient_privilege then null;end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  insert into public.products(id,name,category,control_type,unit,min_value,is_active)
    select k,k,(select name from public.categories limit 1),'quantity','kg',0,true
      from unnest(array[chicken,fish]) k;
  select jsonb_object_agg(id,jsonb_build_object('unit',unit,'type',control_type,
    'revision',revision,'countId',null)) into before_meta from public.products where id in (chicken,fish);
  first_id:=public.kitchen_v092_save(d,jsonb_build_object(chicken,10),req_a,before_meta);
  perform set_config('request.jwt.claim.sub',e::text,true);
  begin perform public.kitchen_v092_read('{}',true);raise exception 'editor backup';
    exception when insufficient_privilege then null;end;
  begin perform public.kitchen_v092_save(d,quantities,req_e,before_meta);
    raise exception 'stale count accepted';exception when sqlstate 'KC092' then null;end;
  begin perform public.kitchen_v092_save(d,jsonb_build_object(fish,5),req_e,before_meta #- array[fish,'countId']);
    raise exception 'legacy draft';exception when sqlstate 'KC092' then null;end;
  if exists(select from public.inventory_snapshots where request_id=req_e)
    or (select count(*) from public.inventory_snapshots)<>n+1
    or exists(select from public.inventory_values where product_id=fish)
    then raise exception 'partial save';end if;
  -- No overlap with a different date. An unrelated quantity does not invalidate chicken.
  perform public.kitchen_v092_save(d-1,jsonb_build_object(chicken,0),gen_random_uuid(),before_meta);
  reviewed:=jsonb_set(before_meta,array[chicken,'countId'],to_jsonb(first_id));
  begin perform public.kitchen_v092_save(d,quantities,req_e,jsonb_set(reviewed,array[chicken,'unit'],'"L"'));
    raise exception 'wrong unit';exception when sqlstate 'KC091' then null;end;
  next_id:=public.kitchen_v092_save(d,quantities,req_e,reviewed);
  if first_id=next_id or next_id is null or first_id is null
    or not exists(select from public.inventory_values where product_id=chicken and snapshot_id=first_id and value=10)
    or not exists(select from public.inventory_values where product_id=chicken and snapshot_id=next_id and value=8)
    or not exists(select from public.inventory_values where product_id=fish and snapshot_id=next_id and value=5)
    then raise exception 'independent counts';end if;
  if public.kitchen_v092_save(d,quantities,req_e,null) is distinct from next_id then raise exception 'retry';end if;
  begin perform public.kitchen_v092_save(d,jsonb_build_object(chicken,9),req_e,reviewed);
    raise exception 'altered retry';exception when unique_violation then null;end;
  result:=public.kitchen_v092_read(array[first_id],false);
  if (result->'authors'->>a::text) not like 'Administrador%'
    or (result->'authors'->>e::text) not like 'Editor%'
    or not ((result->'authors') ?& array[a::text,e::text])
    or result->'authors' ? pending::text or position('@' in (result->'authors')::text)>0
    then raise exception 'unsafe author data';end if;
  perform set_config('request.jwt.claim.sub',a::text,true);
  if public.kitchen_v092_save(d,jsonb_build_object(chicken,10),req_a,before_meta) is distinct from first_id
    or (select count(*) from public.inventory_snapshots)<>n+3 then raise exception 'replay';end if;
  begin perform public.kitchen_v092_save(d,jsonb_build_object(fish,5),gen_random_uuid(),before_meta);
    raise exception 'same value should still require review';exception when sqlstate 'KC092' then null;end;
  -- Keep existing fish: exclude it and submit a new product for that date.
  perform public.kitchen_v092_save(d-1,jsonb_build_object(fish,5),gen_random_uuid(),before_meta);
  if (select count(*) from public.inventory_snapshots)<>n+4 then raise exception 'unexpected count';end if;
  reset role;
end $check$;
select 'ok' as v092_checks;
rollback;
