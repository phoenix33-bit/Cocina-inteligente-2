-- Kitchen Stock Control v0.9.18. Validated in Supabase Test.
-- Keep editor reads and authenticated inventory RPCs. Direct writes require an approved admin.
alter policy stock_checks_insert on public.stock_checks
  to authenticated with check ((select private.is_admin()));
alter policy stock_checks_update on public.stock_checks
  to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
alter policy notifications_insert on public.notifications
  to authenticated with check ((select private.is_admin()));
alter policy notifications_update on public.notifications
  to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- No contact details, IP addresses or credentials in the rolling window.
create table private.kitchen_access_tickets (
  id uuid primary key default gen_random_uuid(),
  issued_at timestamptz not null default clock_timestamp(),
  used_at timestamptz
);
alter table private.kitchen_access_tickets enable row level security;
revoke all on private.kitchen_access_tickets from public, anon, authenticated, service_role;
grant select, insert, delete, update(used_at) on private.kitchen_access_tickets to service_role;

-- Only the Edge Function can issue and redeem tickets. Shared limits across isolates.
create function public.kitchen_v0918_ticket() returns uuid
language plpgsql security invoker set search_path = '' as $$
declare t timestamptz; ticket uuid;
begin
  perform pg_advisory_xact_lock(9040918);
  t := clock_timestamp();
  delete from private.kitchen_access_tickets where issued_at <= t - interval '15 minutes';
  if (select count(*) from private.kitchen_access_tickets where issued_at > t - interval '1 minute') >= 30
    or (select count(*) from private.kitchen_access_tickets) >= 120 then
    raise exception 'Inténtalo más tarde' using errcode='54000';
  end if;
  insert into private.kitchen_access_tickets default values returning id into ticket;
  return ticket;
end $$;
revoke all on function public.kitchen_v0918_ticket() from public, anon, authenticated;
grant execute on function public.kitchen_v0918_ticket() to service_role;

create function public.kitchen_v0918_request(p_ticket uuid, p_name text, p_email text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare t timestamptz;
begin
  perform pg_advisory_xact_lock(9040918);
  t := clock_timestamp();
  update private.kitchen_access_tickets set used_at=t
    where id=p_ticket and used_at is null and issued_at <= t - interval '2 seconds'
      and issued_at > t - interval '15 minutes';
  if not found then
    raise exception 'Reinicia la solicitud' using errcode='KC918';
  end if;
  if (select count(*) from private.kitchen_access_tickets where used_at > t - interval '1 minute') > 4 then
    raise exception 'Inténtalo más tarde' using errcode='54000';
  end if;
  -- Retain existing normalization, duplicate checks, and the 10/hour and 40/day caps.
  return private.kitchen_v09_submit(p_name,p_email);
end $$;
revoke all on function public.kitchen_v0918_request(uuid,text,text) from public, anon, authenticated;
grant execute on function public.kitchen_v0918_request(uuid,text,text) to service_role;
