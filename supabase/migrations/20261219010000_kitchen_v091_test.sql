-- Kitchen Stock Control 0.9.1, Supabase Test only. Requires the 0.9 schema.
-- Separate entry point so older clients keep their 3-argument save RPC.
create or replace function private.kitchen_v091_save(
  p_stock_date date, p_values jsonb, p_request_id uuid, p_expected jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  k text;
  current_product record;
begin
  if not private.is_editor() then
    raise exception 'Se requiere acceso aprobado' using errcode='42501';
  end if;
  if p_request_id is null or jsonb_typeof(p_values) is distinct from 'object' then
    raise exception 'Conteo incompleto' using errcode='22023';
  end if;
  -- Same advisory lock as the original function. A confirmed retry must work
  -- even if the products changed after commit or a legacy tab was reloaded.
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,0));
  if not exists (select from public.inventory_snapshots where request_id=p_request_id) then
    for k in select jsonb_object_keys(p_values) order by 1 loop
      select revision, unit, control_type into current_product
        from public.products where id=k and is_active for share;
      if not found
         or p_expected->k->'revision' is distinct from to_jsonb(current_product.revision)
         or p_expected->k->>'unit' is distinct from current_product.unit
         or p_expected->k->>'type' is distinct from current_product.control_type then
        raise exception 'Revisa los productos modificados o archivados' using errcode='KC091';
      end if;
    end loop;
  end if;
  -- Revalidates actor/date/values on replay and writes a new count atomically.
  return private.atomic_save_inventory_count(p_stock_date,p_values,p_request_id);
end $$;
create or replace function public.kitchen_v091_save(
  p_stock_date date, p_values jsonb, p_request_id uuid, p_expected jsonb
) returns uuid language sql security invoker set search_path = '' as $$
  select private.kitchen_v091_save(p_stock_date,p_values,p_request_id,p_expected)
$$;
revoke all on function private.kitchen_v091_save(date,jsonb,uuid,jsonb),
  public.kitchen_v091_save(date,jsonb,uuid,jsonb) from public,anon,service_role;
grant execute on function private.kitchen_v091_save(date,jsonb,uuid,jsonb),
  public.kitchen_v091_save(date,jsonb,uuid,jsonb) to authenticated;

-- One statement snapshot. History is append-only for app clients. The UI may
-- reuse values for known IDs, but never when preparing a backup.
create or replace function public.kitchen_v091_read(p_cached uuid[], p_export boolean)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if not private.is_editor() or (p_export is true and not private.is_admin()) then
    raise exception 'Acceso no autorizado' using errcode='42501';
  end if;
  return jsonb_build_object(
    'revision',public.kitchen_v09_revision(),
    'asOf',statement_timestamp(),
    'products',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from (
      select id,name,category,control_type,unit,min_value,initial_value,pack_qty,
             pack_unit,note,aliases,is_active,control_every_days,revision
        from public.products
    ) p),'[]'::jsonb),
    'cats',coalesce((select jsonb_agg(name order by sort_order,name) from public.categories),'[]'::jsonb),
    'checks',coalesce((select jsonb_agg(jsonb_build_object('date',stock_date,'id',product_id,'at',checked_at))
      from public.stock_checks),'[]'::jsonb),
    'snapshots',coalesce((select jsonb_agg(jsonb_build_object(
        'id',s.id,'date',s.stock_date,'savedAt',s.saved_at,'createdBy',s.created_by,
        'values',case when p_export is false and s.id=any(p_cached) then null
                      else coalesce((select jsonb_object_agg(v.product_id,v.value)
                          from public.inventory_values v where v.snapshot_id=s.id),'{}'::jsonb) end
      ) order by s.saved_at,s.id) from public.inventory_snapshots s),'[]'::jsonb),
    'valueCount',case when p_export then (select count(*) from public.inventory_values) end
  );
end $$;
revoke all on function public.kitchen_v091_read(uuid[],boolean) from public,anon,service_role;
grant execute on function public.kitchen_v091_read(uuid[],boolean) to authenticated;

-- Keep prior notification states. Never infer delivery from HTTP acceptance.
alter table private.kitchen_access_requests
  add column if not exists provider_id uuid,
  add column if not exists delivery_event text,
  add column if not exists delivery_checked_at timestamptz;
create or replace function private.kitchen_v091_delivery(
  p_id uuid, p_provider_id uuid, p_event text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_provider_id is null or p_event is null or p_event not in
    ('sent','queued','scheduled','delivered','delivery_delayed','bounced','failed',
     'suppressed','opened','clicked','complained','canceled') then
    raise exception 'Evento inválido' using errcode='22023';
  end if;
  update private.kitchen_access_requests
  set admin_email_status='sent', provider_id=p_provider_id, delivery_event=p_event,
      delivery_checked_at=clock_timestamp()
  where id=p_id and (provider_id=p_provider_id or (provider_id is null and p_event='sent'));
  if not found then raise exception 'Aviso desconocido' using errcode='22023'; end if;
end $$;
create or replace function public.kitchen_v091_delivery(
  p_id uuid, p_provider_id uuid, p_event text
) returns void language sql security invoker set search_path = '' as $$
  select private.kitchen_v091_delivery(p_id,p_provider_id,p_event)
$$;
revoke all on function private.kitchen_v091_delivery(uuid,uuid,text),
  public.kitchen_v091_delivery(uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.kitchen_v091_delivery(uuid,uuid,text),
  public.kitchen_v091_delivery(uuid,uuid,text) to service_role;

-- Only an administrator can reconsider a rejection. It stays pending until
-- a separate approval and does not trigger a new email, grant, or account.
create or replace function private.kitchen_v091_reopen(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Solo administrador' using errcode='42501'; end if;
  update private.kitchen_access_requests set status='pending',decided_by=null,decided_at=null
    where id=p_id and status='rejected' and invited_user_id is null;
  if not found then raise exception 'Solicitud no disponible' using errcode='22023'; end if;
  insert into private.kitchen_access_audit(actor_id,target_id,action)
    values(auth.uid(),p_id,'request_reopened');
end $$;
create or replace function public.kitchen_v091_reopen(p_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select private.kitchen_v091_reopen(p_id)
$$;
revoke all on function private.kitchen_v091_reopen(uuid),public.kitchen_v091_reopen(uuid)
  from public,anon,service_role;
grant execute on function private.kitchen_v091_reopen(uuid),public.kitchen_v091_reopen(uuid) to authenticated;
