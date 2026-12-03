-- Summary data is selected by an explicitly authorized server page. This role
-- cannot query operational tables, Storage, views or RPCs directly.
create or replace function public.is_checkout_summary_viewer()
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles where id=auth.uid() and role::text='checkout_viewer')
$$;
revoke all on function public.is_checkout_summary_viewer() from public,anon;
grant execute on function public.is_checkout_summary_viewer() to authenticated,service_role;

do $$
declare target record;
begin
 for target in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity
 loop
  if target.relname='profiles' then
   execute format('create policy checkout_summary_scope on public.%I as restrictive for all to authenticated using (not (select public.is_checkout_summary_viewer()) or id=(select auth.uid())) with check (not (select public.is_checkout_summary_viewer()))',target.relname);
  else
   execute format('create policy checkout_summary_scope on public.%I as restrictive for all to authenticated using (not (select public.is_checkout_summary_viewer())) with check (not (select public.is_checkout_summary_viewer()))',target.relname);
  end if;
 end loop;
end $$;
create policy checkout_summary_scope on storage.objects as restrictive for all to authenticated
 using (not (select public.is_checkout_summary_viewer()))
 with check (not (select public.is_checkout_summary_viewer()));

-- RLS cannot guard SECURITY DEFINER RPCs or owner-rights views. Reject the
-- external identity before PostgREST reaches either. Other roles return early.
create or replace function public.check_checkout_summary_request()
returns void language plpgsql security invoker set search_path='' as $$
begin
 if current_user::text <> 'authenticated' then return; end if;
 if not public.is_checkout_summary_viewer() then return; end if;
 if current_setting('request.method',true) in ('GET','HEAD')
   and current_setting('request.path',true)='/profiles' then return; end if;
 raise sqlstate '42501' using message='This account can only view Room Summary Status.';
end $$;
revoke all on function public.check_checkout_summary_request() from public;
grant execute on function public.check_checkout_summary_request() to anon,authenticated,service_role;
-- Do not silently replace an independently installed request hook.
do $$
begin
 if exists(select 1 from pg_roles r,unnest(coalesce(r.rolconfig,'{}')) c where r.rolname='authenticator' and c like 'pgrst.db_pre_request=%' and c<>'pgrst.db_pre_request=public.check_checkout_summary_request') then
  raise exception 'An existing Data API request hook needs integration before this migration can run';
 end if;
end $$;
alter role authenticator set pgrst.db_pre_request='public.check_checkout_summary_request';
notify pgrst,'reload config';
