-- Supabase Test only. Additive to the 0.9.1 schema; retain existing versioned RPCs.
-- A request ID deduplicates retries. A separate countId per product guards
-- a draft against new counts on that date, including an initially empty day.
create or replace function private.kitchen_v092_save(
  p_stock_date date, p_values jsonb, p_request_id uuid, p_expected jsonb
) returns uuid language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.is_editor() then
    raise exception 'Se requiere acceso aprobado' using errcode='42501';
  end if;
  if p_stock_date is null or p_request_id is null or jsonb_typeof(p_values) is distinct from 'object' then
    raise exception 'Conteo incompleto' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,0));
  if not exists (select from public.inventory_snapshots where request_id=p_request_id) then
    -- Serialize overlapping writers, even for a product's first count. Use
    -- consistent row order and read committed data AFTER waiting for the locks.
    perform p.id from public.products p
      join jsonb_object_keys(p_values) as keys(k) on keys.k=p.id
      order by p.id for no key update of p;

    if exists (
      select 1 from jsonb_object_keys(p_values) as keys(k)
      left join lateral (
        select s.id from public.inventory_snapshots s
          join public.inventory_values v on v.snapshot_id=s.id
          where s.stock_date=p_stock_date and v.product_id=keys.k
          order by s.saved_at desc,s.id desc limit 1
      ) latest on true
      -- Missing metadata (legacy draft) differs from an explicit JSON null.
      where p_expected->keys.k->'countId' is distinct from coalesce(to_jsonb(latest.id),'null'::jsonb)
    ) then
      raise exception 'Hay conteos nuevos. Revisa el borrador antes de guardar.' using errcode='KC092';
    end if;
  end if;

  -- Catalog checks, exact replay (including author/date/payload), atomic
  -- inserts and audit logging stay in the existing validated write path.
  return private.kitchen_v091_save(p_stock_date,p_values,p_request_id,p_expected);
end $$;

create or replace function public.kitchen_v092_save(
  p_stock_date date, p_values jsonb, p_request_id uuid, p_expected jsonb
) returns uuid language sql volatile security invoker set search_path = '' as $$
  select private.kitchen_v092_save(p_stock_date,p_values,p_request_id,p_expected)
$$;
revoke all on function private.kitchen_v092_save(date,jsonb,uuid,jsonb),
  public.kitchen_v092_save(date,jsonb,uuid,jsonb) from public,anon,service_role;
grant execute on function private.kitchen_v092_save(date,jsonb,uuid,jsonb),
  public.kitchen_v092_save(date,jsonb,uuid,jsonb) to authenticated;

-- Limit shared labels to actual count authors. Never expose profile rows,
-- emails or authentication metadata to editors. Missing names use role labels.
create or replace function private.kitchen_v092_authors()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_editor() then
    raise exception 'Se requiere acceso aprobado' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_object_agg(p.id::text,
      case when p.role='admin' then 'Administrador' else 'Editor' end ||
      case when nullif(btrim(p.display_name),'') is not null and position('@' in p.display_name)=0
        then ' · '||left(btrim(p.display_name),100)
        when p.role='admin' and (select count(*) from public.profiles where role='admin')=1 then ''
        else ' · '||left(p.id::text,6) end)
    from public.profiles p
    where exists (select 1 from public.inventory_snapshots s where s.created_by=p.id)
  ),'{}'::jsonb);
end $$;

create or replace function public.kitchen_v092_read(p_cached uuid[], p_export boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select public.kitchen_v091_read(p_cached,p_export)
    || jsonb_build_object('authors',private.kitchen_v092_authors())
$$;
revoke all on function private.kitchen_v092_authors(),public.kitchen_v092_read(uuid[],boolean)
  from public,anon,service_role;
grant execute on function private.kitchen_v092_authors(),public.kitchen_v092_read(uuid[],boolean)
  to authenticated;
