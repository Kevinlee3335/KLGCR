-- Identity checks are deliberately independent of the active flag: a disabled or
-- soft-deleted external account must never fall back to broader authenticated access.
create or replace function public.is_utmspace_identity()
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.profiles
    where id=(select auth.uid()) and role::text='utmspace_viewer'
  )
$$;
revoke all on function public.is_utmspace_identity() from public,anon;
grant execute on function public.is_utmspace_identity() to authenticated,service_role;

create or replace function public.is_utmspace_viewer()
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.profiles
    where id=(select auth.uid()) and role::text='utmspace_viewer'
      and is_active and deleted_at is null
  )
$$;
revoke all on function public.is_utmspace_viewer() from public,anon;
grant execute on function public.is_utmspace_viewer() to authenticated,service_role;

-- Prevent direct SQL/Realtime and relationship-expanded raw reads. Only the
-- caller's own profile is visible; it cannot be modified through the Data API.
do $$
declare target record;
begin
 for target in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity
 loop
   if target.relname='profiles' then
     execute 'create policy utmspace_portal_scope on public.profiles as restrictive for select to authenticated using (not (select public.is_utmspace_identity()) or id=(select auth.uid()))';
     execute 'create policy utmspace_portal_insert_scope on public.profiles as restrictive for insert to authenticated with check (not (select public.is_utmspace_identity()))';
     execute 'create policy utmspace_portal_update_scope on public.profiles as restrictive for update to authenticated using (not (select public.is_utmspace_identity())) with check (not (select public.is_utmspace_identity()))';
     execute 'create policy utmspace_portal_delete_scope on public.profiles as restrictive for delete to authenticated using (not (select public.is_utmspace_identity()))';
   else
     execute format('create policy utmspace_portal_scope on public.%I as restrictive for all to authenticated using (not (select public.is_utmspace_identity())) with check (not (select public.is_utmspace_identity()))',target.relname);
   end if;
 end loop;
end $$;

create policy utmspace_portal_scope on storage.objects as restrictive for all to authenticated
 using (not (select public.is_utmspace_identity()))
 with check (not (select public.is_utmspace_identity()));

-- Preserve the existing PostgREST hook name and the full behavior of the
-- legacy checkout_viewer accounts. RLS alone cannot block owner-rights views
-- or SECURITY DEFINER RPCs; this is an exact read-path allowlist for the new role.
create or replace function public.check_checkout_summary_request()
returns void language plpgsql security invoker set search_path='' as $$
begin
 if current_user::text <> 'authenticated' then return; end if;
 if public.is_utmspace_identity() then
   if current_setting('request.method',true) in ('GET','HEAD')
      and current_setting('request.path',true)='/profiles' then return; end if;
   if public.is_utmspace_viewer()
      and current_setting('request.method',true)='POST'
      and current_setting('request.path',true) in (
       '/rpc/utmspace_operational_metrics',
       '/rpc/utmspace_maintenance_jobs',
       '/rpc/utmspace_checkout_snapshot'
      ) then return; end if;
   raise sqlstate '42501' using message='UTMSPACE access is read only and restricted to Block A & B.';
 end if;
 if not public.is_checkout_summary_viewer() then return; end if;
 if current_setting('request.method',true) in ('GET','HEAD')
   and current_setting('request.path',true)='/profiles' then return; end if;
 raise sqlstate '42501' using message='This account can only view Room Summary Status.';
end $$;
revoke all on function public.check_checkout_summary_request() from public;
grant execute on function public.check_checkout_summary_request() to anon,authenticated,service_role;

-- Do not overwrite unrelated hooks silently. Production already has this hook.
do $$
begin
 if not exists(select 1 from pg_roles r,unnest(coalesce(r.rolconfig,'{}')) c
   where r.rolname='authenticator' and c='pgrst.db_pre_request=public.check_checkout_summary_request')
 or exists(select 1 from pg_roles r,unnest(coalesce(r.rolconfig,'{}')) c
  where r.rolname='authenticator' and c like 'pgrst.db_pre_request=%'
    and c<>'pgrst.db_pre_request=public.check_checkout_summary_request') then
   raise exception 'Unexpected Data API request hook; verify before installing UTMSPACE scope';
 end if;
end $$;
notify pgrst,'reload config';
notify pgrst,'reload schema';
