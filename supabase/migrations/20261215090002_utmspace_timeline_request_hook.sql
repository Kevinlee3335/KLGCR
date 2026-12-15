-- Add only the two narrowly projected, role-gated status-history RPCs to the
-- existing UTMSPACE read-only request whitelist. Their independent function
-- guards validate active identity, exact record reference and A/B scope.
-- Existing table/Storage RLS, role permissions, and legacy hook behavior stay
-- unchanged; this migration does not expose any raw history or write path.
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
       '/rpc/utmspace_checkout_snapshot',
       '/rpc/utmspace_activity',
       '/rpc/utmspace_defect_detail',
       '/rpc/utmspace_defect_timeline',
       '/rpc/utmspace_checkout_timeline'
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

do $$
begin
 if not exists(select 1 from pg_roles r,unnest(coalesce(r.rolconfig,'{}')) c
   where r.rolname='authenticator' and c='pgrst.db_pre_request=public.check_checkout_summary_request')
 or exists(select 1 from pg_roles r,unnest(coalesce(r.rolconfig,'{}')) c
  where r.rolname='authenticator' and c like 'pgrst.db_pre_request=%'
    and c<>'pgrst.db_pre_request=public.check_checkout_summary_request') then
   raise exception 'Unexpected Data API request hook; verify before installing UTMSPACE status timelines';
 end if;
end $$;
notify pgrst,'reload config';
notify pgrst,'reload schema';
