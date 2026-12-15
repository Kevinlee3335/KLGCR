-- Click-through details for the existing ten UTMSPACE Dashboard cards.
-- Keep the membership predicates in parity with utmspace_operational_metrics.
-- Every row counts once (except tenant unavailable, once per affected job),
-- including A/B common-area work. The separate Jobs page remains room-only.
-- No raw description, user-entered location, resident details, UUIDs, notes,
-- photos, documents, or contact fields may be returned to this external role.

create function public.utmspace_activity_category(p_category text)
returns text language sql immutable security invoker set search_path='' as $$
  select case regexp_replace(lower(trim(coalesce(p_category,''))),
    '^(corridor|common bathroom|drying area|pantry|utility room|visitor room|lobby|balcony|lift)[[:space:]]*·[[:space:]]*','')
    when 'room maintenance' then 'Room Maintenance'
    when 'room' then 'Room Maintenance'
    when 'bathroom' then 'Bathroom'
    when 'air conditioning' then 'Air Conditioning'
    when 'air-condition' then 'Air Conditioning'
    when 'air conditioner' then 'Air Conditioning'
    when 'plumbing' then 'Plumbing'
    when 'electrical' then 'Electrical'
    when 'eletrical' then 'Electrical'
    when 'door' then 'Door'
    when 'door handle' then 'Door'
    when 'door closer' then 'Door'
    when 'door lock / key' then 'Door'
    when 'door knob' then 'Door'
    when 'bathroom · door knob' then 'Door'
    when 'furniture' then 'Furniture'
    when 'window' then 'Window'
    when 'fire safety' then 'Fire Safety'
    when 'common area' then 'Common Area'
    when 'floor' then 'Floor'
    when 'wall' then 'Wall'
    when 'ceiling' then 'Ceiling'
    when 'lighting' then 'Lighting'
    when 'cleaning' then 'Cleaning'
    when 'cleaner common area report' then 'Cleaning'
    when 'water leakage' then 'Water Leakage'
    when 'water supply' then 'Water Supply'
    else 'Other'
  end
$$;
revoke all on function public.utmspace_activity_category(text) from public,anon,authenticated,service_role;

create function public.utmspace_activity_location(p_block text,p_room text,p_category text)
returns text language sql immutable security invoker set search_path='' as $$
  select case when p_block not in ('A','B') or p_block is null then 'Location withheld'
    when lower(trim(coalesce(p_category,''))) in ('common area','cleaner common area report')
      or lower(trim(coalesce(p_category,''))) ~ '^(corridor|common bathroom|drying area|pantry|utility room|visitor room|lobby|balcony|lift)([[:space:]]*·|$)'
      or lower(trim(coalesce(p_room,''))) ~ '^(corridor|common bathroom|drying area|pantry|utility room|visitor room|lobby|balcony|lift)([[:space:]·]|$)'
      then 'Common area'
    else coalesce(public.utmspace_room_number(p_block,p_room),'Location withheld')
  end
$$;
revoke all on function public.utmspace_activity_location(text,text,text) from public,anon,authenticated,service_role;

create function public.utmspace_activity_reference(p_reference text,p_kind text)
returns text language sql immutable security invoker set search_path='' as $$
  select case when (p_kind='complaint' and p_reference ~ '^(KLGCR-)?CMP-[0-9]{4}-[0-9]{4,8}$')
    or (p_kind='job' and p_reference ~ '^(KLGCR-)?JOB-[0-9]{4}-[0-9]{4,8}$') then p_reference
    else 'Reference withheld' end
$$;
revoke all on function public.utmspace_activity_reference(text,text) from public,anon,authenticated,service_role;

create function public.utmspace_activity(p_metric text,p_page integer default 1)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
  v_page integer := greatest(1,least(coalesce(p_page,1),100000));
  v_result jsonb;
begin
  if public.is_utmspace_viewer() is not true then
    raise exception 'UTMSPACE viewer access required' using errcode='42501';
  end if;
  if p_metric is null or p_metric not in (
    'new_complaints','intake_today','kiv_complaints','tenant_not_available',
    'today_jobs','in_progress','pending_material','under_monitoring','completed_today','today_appointments'
  ) then
    raise exception 'Invalid UTMSPACE activity metric' using errcode='22023';
  end if;

  with malaysia_day as (
    select (now() at time zone 'Asia/Kuala_Lumpur')::date as today
  ), day_bounds as (
    select m.today, m.today::timestamp at time zone 'Asia/Kuala_Lumpur' as starts_at,
      (m.today+1)::timestamp at time zone 'Asia/Kuala_Lumpur' as ends_at
      from malaysia_day m
  ), complaint_rows as (
    select public.utmspace_activity_reference(c.complaint_no,'complaint') as reference,
      b.code::text as block, public.utmspace_activity_location(b.code,c.room_no,c.category) as location,
      public.utmspace_activity_category(c.category) as category,
      c.status::text as status, s.full_name::text as staff, c.priority::text as priority,
      c.submitted_at as submitted_at, null::date as scheduled_for,
      null::timestamptz as appointment_at, c.assigned_at as assigned_at,
      null::timestamptz as started_at,null::timestamptz as completed_at,
      c.submitted_at as sort_at, c.id::text as sort_id
    from public.complaints c join public.blocks b on b.id=c.block_id and b.code in ('A','B')
    left join public.profiles s on s.id=c.assigned_to
    cross join day_bounds d
    where (p_metric='new_complaints' and c.status='new')
      or (p_metric='intake_today' and c.submitted_at>=d.starts_at and c.submitted_at<d.ends_at)
      or (p_metric='kiv_complaints' and c.status='kiv')
  ), job_rows as (
    select public.utmspace_activity_reference(j.job_no,'job') as reference,
      b.code::text as block, public.utmspace_activity_location(b.code,j.room_no,j.category) as location,
      public.utmspace_activity_category(j.category) as category,
      j.status::text as status,s.full_name::text as staff,j.priority::text as priority,
      null::timestamptz as submitted_at,j.scheduled_for as scheduled_for,
      null::timestamptz as appointment_at,j.assigned_at as assigned_at,
      j.started_at as started_at,j.completed_at as completed_at,
      case when p_metric='completed_today' then j.completed_at else j.assigned_at end as sort_at,
      j.id::text as sort_id
    from public.maintenance_jobs j join public.blocks b on b.id=j.block_id and b.code in ('A','B')
    left join public.profiles s on s.id=j.assigned_to
    cross join day_bounds d
    where (p_metric='today_jobs' and j.scheduled_for=d.today and j.status not in ('completed','cancelled'))
      or (p_metric='in_progress' and j.status='in_progress')
      or (p_metric='pending_material' and j.status='pending_material')
      or (p_metric='under_monitoring' and j.status='under_monitoring')
      or (p_metric='completed_today' and j.status='completed' and j.completed_at>=d.starts_at and j.completed_at<d.ends_at)
  ), appointment_candidates as (
    select j.id as job_id,a.id as appointment_id,
      public.utmspace_activity_reference(j.job_no,'job') as reference,
      b.code::text as block,public.utmspace_activity_location(b.code,j.room_no,j.category) as location,
      public.utmspace_activity_category(j.category) as category,
      a.status::text as status,s.full_name::text as staff,j.priority::text as priority,
      null::timestamptz as submitted_at,j.scheduled_for as scheduled_for,
      (a.appointment_date+a.appointment_time) at time zone 'Asia/Kuala_Lumpur' as appointment_at,
      j.assigned_at as assigned_at,j.started_at as started_at,j.completed_at as completed_at
    from public.appointments a join public.maintenance_jobs j on j.id=a.job_id
    join public.blocks b on b.id=j.block_id and b.code in ('A','B')
    left join public.profiles s on s.id=a.assigned_staff
    cross join day_bounds d
    where (p_metric='tenant_not_available' and a.status='no_show' and j.status not in ('completed','cancelled')
      and not exists(select 1 from public.appointments future
        where future.job_id=a.job_id and future.status in ('pending_confirmation','confirmed')))
      or (p_metric='today_appointments' and a.appointment_date=d.today and a.status not in ('cancelled','no_show'))
  ), appointment_rows as (
    -- The no-show metric counts distinct affected jobs: show only the latest
    -- missed appointment per job. Today's visits remain one row per appointment.
    select r.reference,r.block,r.location,r.category,r.status,r.staff,r.priority,r.submitted_at,
      r.scheduled_for,r.appointment_at,r.assigned_at,r.started_at,r.completed_at,
      r.appointment_at as sort_at,r.appointment_id::text as sort_id
    from (
      select a.*,row_number() over(partition by a.job_id order by a.appointment_at desc nulls last,a.appointment_id desc) as visit_rank
      from appointment_candidates a
    ) r where p_metric='today_appointments' or r.visit_rank=1
  ), activity_rows as (
    select * from complaint_rows
    union all select * from job_rows
    union all select * from appointment_rows
  ), numbered as (
    select r.*,row_number() over(order by case when p_metric='today_appointments' then r.sort_at end asc nulls last,
      case when p_metric<>'today_appointments' then r.sort_at end desc nulls last,r.sort_id desc) as ordinal
    from activity_rows r
  ), ordered_page as (
    select * from numbered order by ordinal limit 50 offset (v_page-1)*50
  )
  select jsonb_build_object(
    'rows',coalesce((
      select jsonb_agg(jsonb_build_object(
        'reference',r.reference,'block',r.block,'location',r.location,'category',r.category,
        'status',r.status,'staff',r.staff,'priority',r.priority,'submitted_at',r.submitted_at,
        'scheduled_for',r.scheduled_for,'appointment_at',r.appointment_at,'assigned_at',r.assigned_at,
        'started_at',r.started_at,'completed_at',r.completed_at
      ) order by r.ordinal) from ordered_page r
    ),'[]'::jsonb),'total',(select count(*) from activity_rows),'page',v_page
  ) into v_result;
  return v_result;
end;
$$;
revoke all on function public.utmspace_activity(text,integer) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_activity(text,integer) to authenticated;

-- Preserve the existing strict Data API hook and all legacy role behavior.
-- Add only this exact projected read RPC; no raw table or write path changes.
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
       '/rpc/utmspace_activity'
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
   raise exception 'Unexpected Data API request hook; verify before installing UTMSPACE activity';
 end if;
end $$;
notify pgrst,'reload config';
notify pgrst,'reload schema';
