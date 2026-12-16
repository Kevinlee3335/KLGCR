-- An operational display name is shared only when it belongs to an approved
-- staff/admin profile. Never project an identifier, contact or unrestricted text.
-- Keep helper private: only existing authorized definer projections may call it.
create function public.utmspace_timeline_staff_name(p_name text,p_role text)
returns text language sql immutable security invoker set search_path=''
as $$
  select case
    when p_role in ('admin','maintenance_staff','cleaner')
      and length(btrim(p_name)) between 1 and 160
      and p_name !~ '[[:cntrl:]]'
      and btrim(p_name) ~ '^[[:alpha:] .''’/·-]+$'
      and btrim(p_name) ~ '[[:alpha:]]'
    then btrim(p_name)
    else null
  end
$$;
revoke all on function public.utmspace_timeline_staff_name(text,text)
  from public,anon,authenticated,service_role;
