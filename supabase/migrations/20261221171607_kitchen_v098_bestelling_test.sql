-- Kitchen Stock Control Test only. A line is an independent purchase lifecycle.
-- No write path to products, profiles or inventory counts.
create table private.kitchen_buyers(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 delegated_by uuid not null, delegated_at timestamptz not null default clock_timestamp()
);
create table private.kitchen_orders(
 id uuid primary key default gen_random_uuid(),
 product text not null references public.products(id),
 name text not null, qty numeric not null check(qty>0 and qty<=1000000),
 unit text not null, note text not null,
 received numeric not null default 0 check(received>=0 and received<=qty),
 state text not null check(state in ('requested','reviewed','ordered','partial','received','cancelled')),
 version integer not null default 1, count_id uuid,
 updated_at timestamptz not null default clock_timestamp()
);
create unique index kitchen_one_open_order on private.kitchen_orders(product)
 where state not in ('received','cancelled');
create index kitchen_orders_history on private.kitchen_orders(updated_at desc,id);
create index kitchen_orders_product on private.kitchen_orders(product,count_id);
create table private.kitchen_order_events(
 token uuid primary key, actor uuid not null, command jsonb not null,
 order_id uuid references private.kitchen_orders(id),
 version integer, at timestamptz not null default clock_timestamp(),
 state text, qty numeric, unit text, received numeric,
 unique(order_id,version)
);
alter table private.kitchen_buyers enable row level security;
alter table private.kitchen_orders enable row level security;
alter table private.kitchen_order_events enable row level security;
revoke all on private.kitchen_buyers,private.kitchen_orders,private.kitchen_order_events from public,anon,authenticated,service_role;

create function private.kitchen_v098_orders(p_limit integer,p_backup boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare admin_ok boolean:=private.is_admin(); result jsonb;
begin
 if auth.uid() is null or not private.is_editor() or (p_backup and not admin_ok) then raise insufficient_privilege; end if;
 if p_limit is null or p_limit<0 or p_backup is null then raise invalid_parameter_value; end if;
 if p_backup then
   return jsonb_build_object('asOf',statement_timestamp(),
     'orders',coalesce((select jsonb_agg(o) from private.kitchen_orders o),'[]'),
     'events',coalesce((select jsonb_agg(e) from private.kitchen_order_events e),'[]'),
     'buyers',coalesce((select jsonb_agg(b) from private.kitchen_buyers b),'[]'));
 end if;
 with latest as (
   select distinct on(v.product_id) v.product_id,s.id,s.stock_date,v.value
   from public.inventory_values v join public.inventory_snapshots s on s.id=v.snapshot_id
   order by v.product_id,s.stock_date desc,s.saved_at desc,s.id desc
 ), closed as (
   select * from private.kitchen_orders where state in ('received','cancelled')
   order by updated_at desc,id limit p_limit
 ), visible as (
   select * from private.kitchen_orders where state not in ('received','cancelled')
   union all select * from closed
 )
 select jsonb_build_object(
   'manager',admin_ok or exists(select from private.kitchen_buyers where user_id=auth.uid()),
   'team',case when admin_ok then coalesce((
     select jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(nullif(p.display_name,''),u.email),
       'enabled',b.user_id is not null,'approved',p.access_status='approved') order by p.display_name,p.id)
     from public.profiles p join auth.users u on p.id=u.id left join private.kitchen_buyers b on b.user_id=p.id
     where p.role='editor' and u.email_confirmed_at is not null and (p.access_status='approved' or b.user_id is not null)
   ),'[]') else '[]'::jsonb end,
   'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'cat',p.category,
     'alias',p.aliases,'unit',case when p.control_type='percent' then '%' else p.unit end,
     'min',p.min_value,'controlEvery',p.control_every_days,'revision',p.revision,
     'count_id',l.id,'date',l.stock_date,'value',l.value,
     'delivered',exists(select from private.kitchen_orders d where d.product=p.id and d.received>0 and d.count_id=l.id)
   ) order by p.name,p.id) from public.products p left join latest l on l.product_id=p.id where p.is_active),'[]'),
   'closed',(select count(*) from private.kitchen_orders where state in ('received','cancelled')),
   'orders',coalesce((select jsonb_agg(to_jsonb(o)||jsonb_build_object('events',(
     select jsonb_agg(jsonb_build_object('at',e.at,'action',e.command->>'action','actor',
       coalesce(nullif(split_part(p.display_name,'@',1),''),'Equipo'),'qty',e.qty,'unit',e.unit,
       'received',e.received,'note',e.command->>'note','state',e.state) order by e.version)
     from private.kitchen_order_events e left join public.profiles p on p.id=e.actor where e.order_id=o.id
   )) order by o.updated_at desc,o.id) from visible o),'[]')
 ) into result;
 return result;
end $$;
create function public.kitchen_v098_orders(p_limit integer,p_backup boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
 select private.kitchen_v098_orders(p_limit,p_backup)
$$;

-- Each command carries a retry token. Lock the order and check the displayed version
-- before accumulating a receipt, even when two managers use different devices.
create function private.kitchen_v098_change(p_input jsonb)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare
 actor_id uuid:=auth.uid(); admin_ok boolean:=private.is_admin();
 op text:=p_input->>'action'; tok uuid:=(p_input->>'token')::uuid; target uuid;
 q numeric; u text:=p_input->>'unit'; memo text:=btrim(coalesce(p_input->>'note',''));
 k text:=p_input->>'product'; latest_id uuid; pr public.products%rowtype;
 line private.kitchen_orders%rowtype; prev private.kitchen_order_events%rowtype;
begin
 if actor_id is null or not private.is_editor() then raise insufficient_privilege; end if;
 if tok is null or op is null or op not in ('grant','revoke','request','review','order','receive','cancel')
    or length(p_input::text)>4096 or length(memo)>200 then raise invalid_parameter_value; end if;
 if op in ('grant','revoke') and not admin_ok then raise insufficient_privilege; end if;
 if op<>'request' and not admin_ok then
   perform 1 from private.kitchen_buyers where user_id=actor_id for share;
   if not found then raise exception 'Se requiere responsable' using errcode='KC098'; end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('order:'||tok::text,0));
 select * into prev from private.kitchen_order_events where token=tok;
 if found then
   if prev.actor<>actor_id or prev.command<>p_input then raise invalid_parameter_value; end if;
   return coalesce(prev.order_id,tok);
 end if;
 if op in ('grant','revoke') then
   target:=(p_input->>'target')::uuid;
   if op='grant' then
     perform 1 from public.profiles p join auth.users a on a.id=p.id
       where p.id=target and p.role='editor' and p.access_status='approved'
       and a.email_confirmed_at is not null and not coalesce(a.is_anonymous,false) for share of p;
     if not found then raise invalid_parameter_value; end if;
     insert into private.kitchen_buyers(user_id,delegated_by) values(target,actor_id) on conflict do nothing;
   else
     delete from private.kitchen_buyers where user_id=target;
   end if;
   insert into private.kitchen_order_events(token,actor,command) values(tok,actor_id,p_input);
   return tok;
 end if;
 if op in ('request','review','receive') then
   q:=(p_input->>'qty')::numeric;
   if q is null or not(q>0 and q<=1000000) or round(q,3)<>q then raise invalid_parameter_value; end if;
 end if;
 if op in ('request','review') and (u is null or u not in ('kg','g','L','ml','unid.','bandejas','cajas','bolsas','baldes','botellas','paquetes'))
   then raise invalid_parameter_value; end if;
 if op<>'request' then
   select * into line from private.kitchen_orders where id=(p_input->>'id')::uuid for update;
   if not found or line.version is distinct from (p_input->>'version')::integer or line.state in ('received','cancelled')
     then raise exception 'Pedido modificado' using errcode='KC099'; end if;
   k:=line.product;
 end if;
 select * into pr from public.products where id=k for share;
 select s.id into latest_id from public.inventory_snapshots s join public.inventory_values v on v.snapshot_id=s.id
   where v.product_id=k order by s.stock_date desc,s.saved_at desc,s.id desc limit 1;
 if op in ('request','review','order') and (pr.is_active is not true
    or pr.revision is distinct from (p_input->>'revision')::integer
    or latest_id is distinct from (p_input->>'count_id')::uuid)
   then raise exception 'Cambió el producto o conteo' using errcode='KC097'; end if;
 if op='request' then
   insert into private.kitchen_orders(product,name,qty,unit,note,state,count_id)
     values(k,pr.name,q,u,memo,'requested',latest_id)
     on conflict (product) where state not in ('received','cancelled') do nothing returning * into line;
   if not found then raise exception 'Ya existe un pedido abierto' using errcode='KC096'; end if;
 else
   if op='review' and line.state in ('requested','reviewed') then
     line.state:='reviewed'; line.qty:=q; line.unit:=u; line.name:=pr.name; line.note:=memo;
   elsif op='order' and line.state='reviewed' then
     if line.name<>pr.name or line.count_id is distinct from latest_id then
       raise exception 'Revisar de nuevo' using errcode='KC097';
     end if;
     line.state:='ordered';
   elsif op='receive' and line.state in ('ordered','partial') then
     line.received:=line.received+q;
     if line.received>line.qty then raise invalid_parameter_value; end if;
     line.state:=case when line.received=line.qty then 'received' else 'partial' end;
   elsif op='cancel' then
     line.state:='cancelled';
   else raise invalid_parameter_value;
   end if;
   update private.kitchen_orders set state=line.state,qty=line.qty,unit=line.unit,name=line.name,
     note=line.note,received=line.received,version=line.version+1,updated_at=clock_timestamp(),count_id=latest_id
     where id=line.id returning * into line;
 end if;
 insert into private.kitchen_order_events(token,actor,command,order_id,version,state,qty,unit,received)
   values(tok,actor_id,p_input,line.id,line.version,line.state,line.qty,line.unit,line.received);
 return line.id;
end $$;
create function public.kitchen_v098_change(p_input jsonb)
returns uuid language sql volatile security invoker set search_path='' as $$
 select private.kitchen_v098_change(p_input)
$$;
do $acl$
declare f regprocedure;
begin
 foreach f in array array[
   'public.kitchen_v098_orders(integer,boolean)'::regprocedure,
   'private.kitchen_v098_orders(integer,boolean)'::regprocedure,
   'public.kitchen_v098_change(jsonb)'::regprocedure,
   'private.kitchen_v098_change(jsonb)'::regprocedure
 ] loop
   execute format('revoke all on function %s from public,anon,service_role',f);
   execute format('grant execute on function %s to authenticated',f);
 end loop;
end $acl$;
