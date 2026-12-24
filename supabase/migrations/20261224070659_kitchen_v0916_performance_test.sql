-- Kitchen Stock Control v0.9.16. Supabase TEST only. Run atomically.
-- Refuse a different baseline, changed policy definitions or non-identical indexes.
-- No changes to grants, stored records, v0.8 functions or count history.
do $guard$
declare
  n integer;
  admin_expr constant text := '( SELECT private.is_admin() AS is_admin)';
  editor_expr constant text := '((( SELECT private.user_role() AS user_role) = ''editor''::text) AND (is_active = true))';
begin
  if not exists(select from supabase_migrations.schema_migrations
                where version='20261222211340' and name='kitchen_v0910_restore_test') then
    raise exception 'Expected the v0.9 Test baseline';
  end if;
  -- Do not wait for other transactions. Retry later if either table is busy.
  lock table public.products, public.inventory_values in access exclusive mode nowait;
  select count(*) into n from pg_index i join pg_class c on c.oid=i.indexrelid
    where i.indrelid='public.inventory_values'::regclass
      and c.relname in ('idx_values_product','inventory_values_product_id_idx','kitchen_v09_inventory_values_product_idx')
      and pg_get_indexdef(c.oid)=format('CREATE INDEX %I ON public.inventory_values USING btree (product_id)',c.relname)
      and i.indisready and i.indislive and i.indisvalid and not i.indisclustered and not i.indisreplident
      and not i.indisunique and not i.indisprimary and c.reloptions is null and c.reltablespace=0
      and obj_description(c.oid,'pg_class') is null
      and not exists(select from pg_constraint where conindid=c.oid);
  if n<>3 then raise exception 'Inventory index definitions differ'; end if;
  select count(*) into n from pg_policy where polrelid='public.products'::regclass
    and polcmd='w' and polpermissive and polroles=array['authenticated'::regrole::oid]
    and pg_get_expr(polqual,polrelid)=pg_get_expr(polwithcheck,polrelid)
    and pg_get_expr(polqual,polrelid)=case polname
      when 'products_update_admin' then admin_expr when 'products_update_editor' then editor_expr end;
  if n<>2 or (select count(*) from pg_policy where polrelid='public.products'::regclass and polcmd in ('w','*'))<>2
    or not (select relrowsecurity from pg_class where oid='public.products'::regclass)
    then raise exception 'Check product policies first'; end if;
  -- Existing permissive rules are ORed for both the old row and the new row.
  create policy products_update_team on public.products as permissive for update to authenticated
    using ((select private.is_admin()) or ((select private.user_role())='editor' and is_active=true))
    with check ((select private.is_admin()) or ((select private.user_role())='editor' and is_active=true));
  drop policy products_update_admin on public.products;
  drop policy products_update_editor on public.products;
  -- Retain the original idx_values_product index and the composite primary key.
  drop index public.inventory_values_product_id_idx, public.kitchen_v09_inventory_values_product_idx restrict;
end $guard$;
