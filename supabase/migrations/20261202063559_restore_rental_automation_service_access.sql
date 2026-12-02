-- Backend monthly generation still needs ordinary table privileges even though
-- service_role bypasses RLS. Keep browser grants and all RLS policies unchanged.
grant select on table public.billing_preview_settings to service_role;
grant select, insert on table public.billing_preview_runs to service_role;

-- Save rental tenancies without reading or resending utility meter photo bytes.
-- Invoker permissions preserve the caller's existing table grants and RLS.
create function public.save_billing_rental_tenancies(p_tenants jsonb, p_revision integer)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  next_revision integer;
begin
  if jsonb_typeof(p_tenants) is distinct from 'array' then
    raise exception 'Invalid rental tenancy settings';
  end if;
  if jsonb_array_length(p_tenants) > 100 or p_revision is null or p_revision < 0 then
    raise exception 'Invalid rental tenancy settings';
  end if;

  update public.billing_preview_settings as settings
  set config = jsonb_set(settings.config, '{tenants}', p_tenants),
      revision = settings.revision + 1,
      updated_at = now(),
      updated_by = auth.uid()
  where settings.id = 1 and settings.revision = p_revision
  returning settings.revision into next_revision;

  return next_revision;
end;
$$;

revoke all on function public.save_billing_rental_tenancies(jsonb, integer) from public, anon;
grant execute on function public.save_billing_rental_tenancies(jsonb, integer) to authenticated;
