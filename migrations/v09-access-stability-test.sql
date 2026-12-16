-- Kitchen Stock Control v0.9 — TEST only. Review and migrate separately before production.
-- Keep existing confirmed test users; all new/unconfirmed users are denied by default.
alter table public.profiles add column access_status text not null default 'pending'
  check (access_status in ('pending','approved','suspended'));
update public.profiles p set access_status='approved'
where exists (select 1 from auth.users u where u.id=p.id and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false));

create or replace function private.user_role() returns text
language sql stable security definer set search_path='' as $$
  select p.role from public.profiles p join auth.users u on u.id=p.id
  where p.id=(select auth.uid()) and p.access_status='approved'
    and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
$$;
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.profiles(id,display_name,role,access_status)
  values(new.id,left(coalesce(new.raw_user_meta_data->>'display_name',''),120),'editor','pending')
  on conflict(id) do nothing;
  return new;
end $$;

create table private.kitchen_access_requests (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  display_name text not null,
  status text not null default 'pending' check(status in ('pending','inviting','invite_failed','approved','rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  invited_user_id uuid references auth.users(id) on delete set null,
  admin_email_status text not null default 'not_configured' check(admin_email_status in ('not_configured','sent','failed'))
);
create index kitchen_access_requests_created_idx on private.kitchen_access_requests(created_at);
create table private.kitchen_access_audit (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  target_id uuid not null,
  action text not null,
  created_at timestamptz not null default now()
);
alter table private.kitchen_access_requests enable row level security;
alter table private.kitchen_access_audit enable row level security;
revoke all on private.kitchen_access_requests,private.kitchen_access_audit from public,anon,authenticated;

-- Public RPCs are invoker wrappers; private functions alone perform checked privileged work.
create function private.kitchen_v09_submit(p_name text,p_email text) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_name text:=trim(p_name); v_email text:=lower(trim(p_email));
begin
  if v_name is null or length(v_name) not between 2 and 120
     or v_email is null or length(v_email)>254
     or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Datos de solicitud inválidos' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(9040901);
  if exists(select 1 from private.kitchen_access_requests where email=v_email) then return null; end if;
  if (select count(*) from private.kitchen_access_requests where created_at>now()-interval '1 hour')>=10
     or (select count(*) from private.kitchen_access_requests where created_at>now()-interval '1 day')>=40 then
    raise exception 'Límite temporal de solicitudes' using errcode='54000';
  end if;
  insert into private.kitchen_access_requests(display_name,email) values(v_name,v_email) returning id into v_id;
  return v_id;
end $$;
create function public.kitchen_v09_submit(p_name text,p_email text) returns uuid
language sql set search_path='' as $$select private.kitchen_v09_submit(p_name,p_email)$$;

create function private.kitchen_v09_email_status(p_id uuid,p_status text) returns void
language sql security definer set search_path='' as $$
  update private.kitchen_access_requests set admin_email_status=p_status where id=p_id
$$;
create function public.kitchen_v09_email_status(p_id uuid,p_status text) returns void
language sql set search_path='' as $$select private.kitchen_v09_email_status(p_id,p_status)$$;

create function private.kitchen_v09_admin_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not private.is_admin() then raise exception 'Acceso exclusivo del administrador' using errcode='42501'; end if;
 return jsonb_build_object(
 'requests',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from private.kitchen_access_requests r),'[]'::jsonb),
 'users',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'display_name',p.display_name,'role',p.role,
 'access_status',p.access_status,'email',u.email,'confirmed',u.email_confirmed_at is not null) order by p.created_at)
 from public.profiles p join auth.users u on u.id=p.id),'[]'::jsonb));
end $$;
create function public.kitchen_v09_admin_list() returns jsonb
language sql stable set search_path='' as $$select private.kitchen_v09_admin_list()$$;

create function private.kitchen_v09_set_access(p_user uuid,p_status text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not private.is_admin() then raise exception 'Acceso exclusivo del administrador' using errcode='42501'; end if;
 if p_status not in ('approved','suspended','pending') or p_status is null then raise exception 'Estado inválido' using errcode='22023'; end if;
 update public.profiles set access_status=p_status where id=p_user and role='editor';
 if not found then raise exception 'No se puede modificar esta cuenta' using errcode='42501'; end if;
 insert into private.kitchen_access_audit(actor_id,target_id,action) values(auth.uid(),p_user,'account_'||p_status);
end $$;
create function public.kitchen_v09_set_access(p_user uuid,p_status text) returns void
language sql set search_path='' as $$select private.kitchen_v09_set_access(p_user,p_status)$$;

create function private.kitchen_v09_reject(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not private.is_admin() then raise exception 'Acceso exclusivo del administrador' using errcode='42501'; end if;
 update private.kitchen_access_requests set status='rejected',decided_by=auth.uid(),decided_at=now()
 where id=p_id and status in ('pending','invite_failed');
 if not found then raise exception 'Solicitud no disponible' using errcode='22023'; end if;
 insert into private.kitchen_access_audit(actor_id,target_id,action) values(auth.uid(),p_id,'request_rejected');
end $$;
create function public.kitchen_v09_reject(p_id uuid) returns void
language sql set search_path='' as $$select private.kitchen_v09_reject(p_id)$$;

create function private.kitchen_v09_claim_invite(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.kitchen_access_requests%rowtype;
begin
 if not private.is_admin() then raise exception 'Acceso exclusivo del administrador' using errcode='42501'; end if;
 update private.kitchen_access_requests set status='inviting',decided_by=auth.uid(),decided_at=now()
 where id=p_id and (status in ('pending','invite_failed') or (status='inviting' and decided_at<now()-interval '10 minutes'))
 returning * into r;
 if not found then raise exception 'Solicitud no disponible' using errcode='22023'; end if;
 insert into private.kitchen_access_audit(actor_id,target_id,action) values(auth.uid(),p_id,'invite_requested');
 return jsonb_build_object('email',r.email,'display_name',r.display_name);
end $$;
create function public.kitchen_v09_claim_invite(p_id uuid) returns jsonb
language sql set search_path='' as $$select private.kitchen_v09_claim_invite(p_id)$$;

-- Only the trusted edge function may complete an invitation. Never authorize based on editable metadata.
create function private.kitchen_v09_finish_invite(p_id uuid,p_actor uuid,p_user uuid) returns void
language plpgsql security definer set search_path='' as $$
declare r private.kitchen_access_requests%rowtype;
begin
 select * into r from private.kitchen_access_requests where id=p_id and status='inviting' and decided_by=p_actor for update;
 if not found then raise exception 'Solicitud no disponible' using errcode='22023'; end if;
 if p_user is null then
   update private.kitchen_access_requests set status='invite_failed' where id=p_id;
   return;
 end if;
 if not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=p_actor and p.role='admin' and p.access_status='approved' and u.email_confirmed_at is not null) then
   raise exception 'Administrador no autorizado' using errcode='42501';
 end if;
 if not exists(select 1 from auth.users u where u.id=p_user and lower(u.email)=r.email and not coalesce(u.is_anonymous,false)) then
   raise exception 'Cuenta no coincide' using errcode='22023';
 end if;
 update public.profiles set access_status='approved',display_name=r.display_name
 where id=p_user and role='editor' and access_status='pending';
 if not found then raise exception 'Cuenta no disponible; revisa Usuarios existentes' using errcode='22023'; end if;
 update private.kitchen_access_requests set status='approved',invited_user_id=p_user where id=p_id;
 insert into private.kitchen_access_audit(actor_id,target_id,action) values(p_actor,p_user,'invitation_approved');
end $$;
create function public.kitchen_v09_finish_invite(p_id uuid,p_actor uuid,p_user uuid) returns void
language sql set search_path='' as $$select private.kitchen_v09_finish_invite(p_id,p_actor,p_user)$$;

-- Change signature for polling, safe for authenticated approved users only.
create function public.kitchen_v09_revision() returns text
language sql stable set search_path='' as $$
 select case when private.is_editor() then md5(concat_ws('|',
   (select md5(coalesce(string_agg(id||':'||revision::text,',' order by id),'')) from public.products),
   (select md5(coalesce(string_agg(to_jsonb(c)::text,',' order by c.name),'')) from public.categories c),
   (select md5(coalesce(string_agg(id::text,',' order by id),'')) from public.inventory_snapshots),
   (select md5(coalesce(string_agg(to_jsonb(c)::text,',' order by c.stock_date,c.product_id),'')) from public.stock_checks c)
 )) else null end
$$;

-- Restrict all new RPCs. Only authenticated users may call admin wrappers, which also check the role.
grant usage on schema private to service_role;
do $$
declare r record;
begin
 for r in select n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) args
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname in ('private','public') and p.proname like 'kitchen_v09_%'
 loop
  execute format('revoke all on function %I.%I(%s) from public,anon,authenticated,service_role',r.nspname,r.proname,r.args);
  if r.proname in ('kitchen_v09_submit','kitchen_v09_email_status','kitchen_v09_finish_invite') then
   execute format('grant execute on function %I.%I(%s) to service_role',r.nspname,r.proname,r.args);
  else
   execute format('grant execute on function %I.%I(%s) to authenticated',r.nspname,r.proname,r.args);
  end if;
 end loop;
end $$;
-- Ensure existing private role functions are callable only by intended roles.
revoke execute on function private.handle_new_user() from public,anon,authenticated;

-- Serialize retries with the same request ID; verify existing result before validating current product state.
CREATE OR REPLACE FUNCTION private.atomic_save_inventory_count(p_stock_date date, p_values jsonb, p_request_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_id uuid;
  v_author uuid;
  v_date date;
  v_old_values jsonb;
  v_key text;
  v_raw jsonb;
  v_value numeric;
  v_kind text;
BEGIN
  IF v_user IS NULL OR NOT (SELECT private.is_editor()) THEN
    RAISE EXCEPTION 'No tienes permiso para registrar conteos' USING ERRCODE='42501';
  END IF;
  IF p_stock_date IS NULL OR p_request_id IS NULL OR
     p_values IS NULL OR jsonb_typeof(p_values)<>'object' THEN
    RAISE EXCEPTION 'Fecha, valores e identificador de solicitud obligatorios' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM jsonb_each(p_values)) THEN
    RAISE EXCEPTION 'El conteo debe tener al menos un producto' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request_id::text,0));
  SELECT id,created_by,stock_date
  INTO v_id,v_author,v_date
  FROM public.inventory_snapshots WHERE request_id=p_request_id;
  IF FOUND THEN
    IF v_author IS DISTINCT FROM v_user OR v_date IS DISTINCT FROM p_stock_date THEN
      RAISE EXCEPTION 'Identificador de conteo ya utilizado' USING ERRCODE='23505';
    END IF;
    SELECT coalesce(jsonb_object_agg(product_id,to_jsonb(value)), '{}'::jsonb)
      INTO v_old_values FROM public.inventory_values WHERE snapshot_id=v_id;
    IF v_old_values IS DISTINCT FROM p_values THEN
      RAISE EXCEPTION 'Esta solicitud ya fue utilizada con otros valores' USING ERRCODE='23505';
    END IF;
    RETURN v_id;
  END IF;
  -- Validate new counts only, including range and active-product state.
  FOR v_key,v_raw IN SELECT key,value FROM jsonb_each(p_values) ORDER BY key LOOP
    IF jsonb_typeof(v_raw)<>'number' THEN
      RAISE EXCEPTION 'Valor inválido para %',v_key USING ERRCODE='22023';
    END IF;
    v_value:=(v_raw #>> '{}')::numeric;
    SELECT control_type INTO v_kind FROM public.products
      WHERE id=v_key AND is_active=true FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Producto desconocido o archivado: %',v_key USING ERRCODE='22023';
    END IF;
    IF v_value<0 OR (v_kind='percent' AND v_value>100) THEN
      RAISE EXCEPTION 'Valor fuera de rango para %',v_key USING ERRCODE='22023';
    END IF;
  END LOOP;
  INSERT INTO public.inventory_snapshots(stock_date,created_by,request_id,saved_at)
  VALUES (p_stock_date,v_user,p_request_id,now()) RETURNING id INTO v_id;
  INSERT INTO public.inventory_values(snapshot_id,product_id,value)
  SELECT v_id,e.key,(e.value #>> '{}')::numeric FROM jsonb_each(p_values) AS e;
  INSERT INTO public.activity_log(action,entity_type,entity_id,description,created_by)
  VALUES ('create','inventory_snapshot',v_id::text,'Conteo independiente guardado',v_user);
  RETURN v_id;
END;
$function$;

-- Active product names are unique (case and surrounding whitespace ignored).
create unique index kitchen_v09_unique_active_product_name on public.products(lower(btrim(name))) where is_active;
create function private.kitchen_v09_protect_product_history() returns trigger
language plpgsql set search_path='' as $$
begin
 if (new.unit is distinct from old.unit or new.control_type is distinct from old.control_type)
    and exists(select 1 from public.inventory_values where product_id=old.id) then
   raise exception 'No se puede cambiar la unidad o tipo de un producto con historial' using errcode='22023';
 end if;
 return new;
end $$;
revoke execute on function private.kitchen_v09_protect_product_history() from public,anon,authenticated;
create trigger kitchen_v09_protect_product_history before update on public.products
for each row execute function private.kitchen_v09_protect_product_history();
create index if not exists kitchen_v09_inventory_values_product_idx on public.inventory_values(product_id);
