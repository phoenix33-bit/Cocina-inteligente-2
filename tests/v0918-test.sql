-- Supabase Test only. Execute all statements together, including ROLLBACK.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '10s';
do $test$
declare
  a uuid; e uuid; pending uuid; unconfirmed uuid; actor uuid;
  item text := 'fixture-' || gen_random_uuid();
  stock_id uuid; expected jsonb; d date:=current_date;
  ticket uuid; req uuid; bad uuid; i int;
  addr text:=gen_random_uuid()::text||'@example.invalid';
begin
  select p.id into strict a from public.profiles p join auth.users u on u.id=p.id
    where p.role='admin' and p.access_status='approved' and u.email_confirmed_at is not null limit 1;
  select p.id into strict e from public.profiles p join auth.users u on u.id=p.id
    where p.role='editor' and p.access_status='approved' and u.email_confirmed_at is not null limit 1;
  select id into strict pending from public.profiles where access_status='pending' limit 1;
  select p.id into strict unconfirmed from public.profiles p join auth.users u on u.id=p.id
    where p.access_status='approved' and u.email_confirmed_at is null limit 1;
  if has_table_privilege('anon','public.stock_checks','select,insert,update,delete')
    or has_table_privilege('anon','public.notifications','select,insert,update,delete')
    or has_table_privilege('authenticated','private.kitchen_access_tickets','select,insert,update,delete')
    or has_table_privilege('anon','private.kitchen_access_tickets','select,insert,update,delete')
    or exists(select from pg_proc p where p.pronamespace in ('public'::regnamespace,'private'::regnamespace)
      and p.proname in ('kitchen_v0918_ticket','kitchen_v0918_request','kitchen_v09_submit')
      and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute')))
    then raise exception 'unexpected grant'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',a::text,true);
  insert into public.products(id,name,category,control_type,unit)
    values(item,item,(select name from public.categories limit 1),'quantity','kg');
  insert into public.stock_checks(stock_date,product_id,checked_by) values(d,item,a);
  insert into public.notifications(id,type,title,created_by) values(item,'test','fixture',a);
  update public.stock_checks set checked_at=now() where product_id=item;
  if not found then raise exception 'admin check update'; end if;
  update public.notifications set title='admin' where id=item;
  if not found then raise exception 'admin notice update'; end if;
  foreach actor in array array[e,pending,unconfirmed] loop
    perform set_config('request.jwt.claim.sub',actor::text,true);
    if exists(select from public.stock_checks where product_id=item) <> (actor=e)
       or exists(select from public.notifications where id=item) <> (actor=e)
       then raise exception 'unexpected visibility'; end if;
    begin
      insert into public.stock_checks(stock_date,product_id,checked_by) values(d-1,item,actor);
      raise exception 'check insert allowed';
    exception when insufficient_privilege then null; end;
    begin
      insert into public.notifications(id,type,title,created_by) values(item||'-b','test','fixture',actor);
      raise exception 'notice insert allowed';
    exception when insufficient_privilege then null; end;
    update public.stock_checks set checked_by=actor where product_id=item;
    if found then raise exception 'check update allowed'; end if;
    update public.notifications set body='changed' where id=item;
    if found then raise exception 'notice update allowed'; end if;
    delete from public.notifications where id=item;
    if found then raise exception 'notice delete allowed'; end if;
  end loop;
  perform set_config('request.jwt.claim.sub',e::text,true);
  select jsonb_build_object(item,jsonb_build_object('unit',unit,'type',control_type,
    'revision',revision,'countId',null)) into expected from public.products where id=item;
  stock_id:=public.kitchen_v092_save(d,jsonb_build_object(item,8),gen_random_uuid(),expected);
  if not exists(select from public.inventory_values where snapshot_id=stock_id and product_id=item and value=8)
    then raise exception 'editor count failed'; end if;
  perform set_config('request.jwt.claim.sub',a::text,true);
  if not exists(select from public.stock_checks where product_id=item and checked_by=a)
    or not exists(select from public.notifications where id=item and title='admin' and body='')
    then raise exception 'fixture changed'; end if;
  delete from public.notifications where id=item;
  if not found then raise exception 'admin delete failed'; end if;
  reset role;

  -- Test fresh tickets, expiry, replay, duplicates and quotas without any HTTP or email.
  set local role service_role;
  ticket:=public.kitchen_v0918_ticket();
  begin
    perform public.kitchen_v0918_request(ticket,'Test',addr);
    raise exception 'instant submission accepted';
  exception when sqlstate 'KC918' then null; end;
  bad:=public.kitchen_v0918_ticket();
  reset role;
  update private.kitchen_access_tickets set issued_at=now()-interval '16 minutes' where id=bad;
  update private.kitchen_access_tickets set issued_at=now()-interval '5 seconds' where id=ticket;
  set local role service_role;
  begin
    perform public.kitchen_v0918_request(bad,'Test',addr);
    raise exception 'expired ticket accepted';
  exception when sqlstate 'KC918' then null; end;
  req:=public.kitchen_v0918_request(ticket,'Test',addr);
  if req is null then raise exception 'request missing'; end if;
  begin
    perform public.kitchen_v0918_request(ticket,'Test',addr);
    raise exception 'used ticket accepted';
  exception when sqlstate 'KC918' then null; end;
  for i in 2..5 loop
    ticket:=public.kitchen_v0918_ticket();
    reset role;
    update private.kitchen_access_tickets set issued_at=now()-interval '5 seconds' where id=ticket;
    set local role service_role;
    begin
      if public.kitchen_v0918_request(ticket,'Test',upper(addr)) is not null then raise exception 'duplicate accepted'; end if;
      if i=5 then raise exception 'submission cap missing'; end if;
    exception when sqlstate '54000' then if i<>5 then raise; end if; end;
  end loop;
  reset role;
  if (select count(*) from private.kitchen_access_requests where email=addr)<>1
    or exists(select from private.kitchen_access_tickets where id=bad)
    then raise exception 'deduplication or expiry failed'; end if;
  insert into private.kitchen_access_tickets(issued_at)
    select now() from generate_series(1,30);
  set local role service_role;
  begin
    perform public.kitchen_v0918_ticket();
    raise exception 'ticket cap missing';
  exception when sqlstate '54000' then null; end;
  reset role;
end $test$;
select 'KSC 0.9.18 OK' as result;
rollback;
