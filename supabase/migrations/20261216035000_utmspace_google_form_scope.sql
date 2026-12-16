-- UTMSPACE ordinary complaints and work are restricted to actual recorded Google
-- Form intake. Do not infer provenance from description, room, category, or status.
-- All existing projected RPC grants and checkout access remain unchanged.
-- Use the linked complaint ID and exact same block to exclude orphan/cross-block
-- jobs; an appointment must have the exact corresponding complaint AND job.
-- The Fire inspection relation is an explicit exclusion even for misclassified rows.
-- These are private intermediate views, never themselves exposed via the API.
create view public.utmspace_google_form_complaints_private with (security_invoker=true) as
select c.*
from public.complaints c
join public.blocks b on b.id=c.block_id and b.code in ('A','B')
where c.source='google_form'
  and not exists (select 1 from public.fire_safety_inspection_defects f where f.complaint_id=c.id);
revoke all on public.utmspace_google_form_complaints_private from public,anon,authenticated,service_role;

create view public.utmspace_google_form_jobs_private with (security_invoker=true) as
select j.*
from public.maintenance_jobs j
join public.utmspace_google_form_complaints_private c on c.id=j.complaint_id and c.block_id=j.block_id;
revoke all on public.utmspace_google_form_jobs_private from public,anon,authenticated,service_role;

create view public.utmspace_google_form_appointments_private with (security_invoker=true) as
select a.*
from public.appointments a
join public.utmspace_google_form_jobs_private j on j.id=a.job_id and j.complaint_id=a.complaint_id;
revoke all on public.utmspace_google_form_appointments_private from public,anon,authenticated,service_role;

create or replace function public.utmspace_operational_metrics()
returns table (
  new_complaints bigint, intake_today bigint, kiv_complaints bigint,
  tenant_not_available bigint, today_jobs bigint, in_progress bigint,
  pending_material bigint, under_monitoring bigint, completed_today bigint,
  today_appointments bigint
)
language plpgsql stable security definer set search_path=''
as $$
begin
  if public.is_utmspace_viewer() is not true then
    raise exception 'UTMSPACE viewer access required' using errcode = '42501';
  end if;

  return query
  with malaysia_day as (
    select (now() at time zone 'Asia/Kuala_Lumpur')::date as today
  ), day_bounds as (
    select m.today, m.today::timestamp at time zone 'Asia/Kuala_Lumpur' as starts_at,
      (m.today + 1)::timestamp at time zone 'Asia/Kuala_Lumpur' as ends_at
    from malaysia_day m
  ), complaint_counts as (
    select count(*) filter (where c.status = 'new') as new_complaints,
      count(*) filter (where c.submitted_at >= d.starts_at and c.submitted_at < d.ends_at) as intake_today,
      count(*) filter (where c.status = 'kiv') as kiv_complaints
    from public.utmspace_google_form_complaints_private c join public.blocks b on b.id = c.block_id
    cross join day_bounds d
    where b.code in ('A','B')
  ), scoped_jobs as (
    select j.id, j.scheduled_for, j.completed_at, j.status
    from public.utmspace_google_form_jobs_private j join public.blocks b on b.id = j.block_id
    where b.code in ('A','B')
  ), job_counts as (
    select count(*) filter (where j.scheduled_for = d.today and j.status not in ('completed','cancelled')) as today_jobs,
      count(*) filter (where j.status = 'in_progress') as in_progress,
      count(*) filter (where j.status = 'pending_material') as pending_material,
      count(*) filter (where j.status = 'under_monitoring') as under_monitoring,
      count(*) filter (where j.status = 'completed' and j.completed_at >= d.starts_at and j.completed_at < d.ends_at) as completed_today
    from scoped_jobs j cross join day_bounds d
  ), appointment_counts as (
    select count(distinct a.job_id) filter (
      where a.status = 'no_show' and j.status not in ('completed','cancelled')
      and not exists (
        select 1 from public.utmspace_google_form_appointments_private future
        where future.job_id = a.job_id and future.status in ('pending_confirmation','confirmed')
      )
    ) as tenant_not_available,
    count(*) filter (where a.appointment_date = d.today and a.status not in ('cancelled','no_show')) as today_appointments
    from public.utmspace_google_form_appointments_private a join scoped_jobs j on j.id = a.job_id
    cross join day_bounds d
  )
  select c.new_complaints, c.intake_today, c.kiv_complaints, a.tenant_not_available,
    j.today_jobs, j.in_progress, j.pending_material, j.under_monitoring,
    j.completed_today, a.today_appointments
  from complaint_counts c cross join job_counts j cross join appointment_counts a;
end;
$$;
revoke all on function public.utmspace_operational_metrics() from public,anon,authenticated,service_role;
grant execute on function public.utmspace_operational_metrics() to authenticated;

create or replace function public.utmspace_maintenance_jobs(
  p_block text default null, p_status text default null, p_search text default null,
  p_staff text default null, p_priority text default null, p_date date default null,
  p_sort text default 'newest', p_page integer default 1
)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
  v_block text := nullif(upper(trim(p_block)), '');
  v_status text := nullif(trim(p_status), '');
  v_search text := lower(left(trim(coalesce(p_search,'')),120));
  v_staff text := nullif(trim(p_staff),'');
  v_priority text := nullif(trim(p_priority),'');
  v_sort text := coalesce(p_sort,'newest');
  v_page integer := greatest(1,least(coalesce(p_page,1),100000));
  v_result jsonb;
begin
  if public.is_utmspace_viewer() is not true then
    raise exception 'UTMSPACE viewer access required' using errcode = '42501';
  end if;
  if (v_block is not null and v_block not in ('A','B'))
    or (v_status is not null and v_status not in ('assigned','in_progress','pending_material','waiting_checkout','under_monitoring','completed','cancelled'))
    or (v_priority is not null and v_priority not in ('low','normal','high','urgent'))
    or v_sort not in ('newest','room') then
    raise exception 'Invalid UTMSPACE filter' using errcode = '22023';
  end if;

  with scoped as (
    select j.job_no, b.code as block, public.utmspace_room_number(b.code,j.room_no) as room,
      case lower(trim(j.category))
        when 'room maintenance' then 'Room Maintenance'
        when 'bathroom' then 'Bathroom'
        when 'air conditioning' then 'Air Conditioning'
        when 'air-condition' then 'Air Conditioning'
        when 'plumbing' then 'Plumbing'
        when 'electrical' then 'Electrical'
        when 'eletrical' then 'Electrical'
        when 'door' then 'Door'
        when 'furniture' then 'Furniture'
        else 'Room Maintenance'
      end as category,
      p.full_name as staff, j.priority::text as priority, j.status::text as status,
      j.assigned_at, j.started_at, j.completed_at, j.checkout_date, j.scheduled_for,
      j.created_at, j.id
    from public.utmspace_google_form_jobs_private j
    join public.blocks b on b.id = j.block_id and b.code in ('A','B')
    left join public.profiles p on p.id = j.assigned_to
    where lower(trim(coalesce(j.category,''))) <> 'common area'
  ), rooms as (
    select * from scoped s where s.room is not null
  ), filtered as (
    select * from rooms r
    where (v_block is null or r.block = v_block)
      and (v_status is null or r.status = v_status)
      and (v_priority is null or r.priority = v_priority)
      and (v_staff is null or r.staff = v_staff)
      and (p_date is null or r.scheduled_for = p_date)
      and (
        v_search = ''
        or strpos(lower(r.job_no),v_search) > 0
        or strpos(lower(r.room),v_search) > 0
        or strpos(lower(r.category),v_search) > 0
      )
  ), ordered_page as (
    select f.*,
      row_number() over (
        order by case when v_sort = 'room' then f.block end,
          case when v_sort = 'room' then substring(f.room from '[0-9]+')::integer end,
          case when v_sort = 'room' then f.room end,
          f.created_at desc, f.id desc
      ) as ordinal
    from filtered f
    order by ordinal
    limit 50 offset (v_page - 1) * 50
  )
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'job_no',r.job_no,'block',r.block,'room',r.room,'category',r.category,
        'staff',r.staff,'priority',r.priority,'status',r.status,
        'assigned_at',r.assigned_at,'started_at',r.started_at,'completed_at',r.completed_at,
        'checkout_date',r.checkout_date
      ) order by r.ordinal) from ordered_page r
    ),'[]'::jsonb),
    'staff', coalesce((
      select jsonb_agg(s.staff order by s.staff) from (
        select distinct r.staff from rooms r where r.staff is not null and r.staff <> ''
      ) s
    ),'[]'::jsonb),
    'total',(select count(*) from filtered),
    'page',v_page
  ) into v_result;

  return v_result;
end;
$$;
revoke all on function public.utmspace_maintenance_jobs(text,text,text,text,text,date,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_maintenance_jobs(text,text,text,text,text,date,text,integer) to authenticated;

create or replace function public.utmspace_activity(p_metric text,p_page integer default 1)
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
    from public.utmspace_google_form_complaints_private c join public.blocks b on b.id=c.block_id and b.code in ('A','B')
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
    from public.utmspace_google_form_jobs_private j join public.blocks b on b.id=j.block_id and b.code in ('A','B')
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
    from public.utmspace_google_form_appointments_private a join public.utmspace_google_form_jobs_private j on j.id=a.job_id
    join public.blocks b on b.id=j.block_id and b.code in ('A','B')
    left join public.profiles s on s.id=a.assigned_staff
    cross join day_bounds d
    where (p_metric='tenant_not_available' and a.status='no_show' and j.status not in ('completed','cancelled')
      and not exists(select 1 from public.utmspace_google_form_appointments_private future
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

create or replace function public.utmspace_defect_detail(p_kind text,p_reference text,p_context text)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_start timestamptz := v_today::timestamp at time zone 'Asia/Kuala_Lumpur';
  v_end timestamptz := (v_today+1)::timestamp at time zone 'Asia/Kuala_Lumpur';
  v_result jsonb;
begin
  if public.is_utmspace_viewer() is not true then
    raise exception 'UTMSPACE viewer access required' using errcode='42501';
  end if;
  if p_kind is null or p_kind not in ('complaint','job') or p_context is null
    or p_reference is null or public.utmspace_activity_reference(p_reference,p_kind)<>p_reference
    or (p_kind='complaint' and p_context not in ('new_complaints','intake_today','kiv_complaints'))
    or (p_kind='job' and p_context not in ('maintenance_jobs','tenant_not_available','today_jobs',
      'in_progress','pending_material','under_monitoring','completed_today','today_appointments'))
  then
    raise exception 'Invalid UTMSPACE defect reference or context' using errcode='22023';
  end if;
  if p_reference='Reference withheld' then
    raise exception 'Invalid UTMSPACE defect reference or context' using errcode='22023';
  end if;

  if p_kind='complaint' then
    -- References are UNIQUE in production; also fail closed on anomalous data.
    if (select count(*) from public.complaints where complaint_no=p_reference)<>1 then return null; end if;
    select jsonb_build_object(
      'kind','complaint','reference',c.complaint_no,'block',b.code,
      'location',public.utmspace_activity_location(b.code,c.room_no,c.category),
      'category',public.utmspace_activity_category(c.category),'status',c.status,
      'priority',c.priority,'staff',s.full_name,
      'submitted_at',c.submitted_at,'assigned_at',c.assigned_at,
      'scheduled_for',null,'started_at',null,'completed_at',null,
      'defect_summary',public.utmspace_defect_summary(c.description,null),
      'linked_complaint',null,
      'linked_jobs',coalesce((
        select jsonb_agg(jsonb_build_object(
          'reference',j.job_no,'block',b.code,
          'location',public.utmspace_activity_location(b.code,j.room_no,j.category),
          'category',public.utmspace_activity_category(j.category),'status',j.status,
          'priority',j.priority,'staff',js.full_name,
          'assigned_at',j.assigned_at,'scheduled_for',j.scheduled_for,
          'started_at',j.started_at,'completed_at',j.completed_at,
          'defect_summary',public.utmspace_defect_summary(j.description,null)
        ) order by j.assigned_at,j.job_no)
        from public.utmspace_google_form_jobs_private j left join public.profiles js on js.id=j.assigned_to
        where j.complaint_id=c.id and j.block_id=c.block_id
          and public.utmspace_activity_reference(j.job_no,'job')=j.job_no
          and j.job_no<>'Reference withheld'
          and (select count(*) from public.maintenance_jobs duplicate where duplicate.job_no=j.job_no)=1
      ),'[]'::jsonb),
      'appointments','[]'::jsonb
    ) into v_result
    from public.utmspace_google_form_complaints_private c
    join public.blocks b on b.id=c.block_id and b.code in ('A','B')
    left join public.profiles s on s.id=c.assigned_to
    where c.complaint_no=p_reference
      and ((p_context='new_complaints' and c.status='new')
        or (p_context='intake_today' and c.submitted_at>=v_start and c.submitted_at<v_end)
        or (p_context='kiv_complaints' and c.status='kiv'));
    return v_result;
  end if;

  if (select count(*) from public.maintenance_jobs where job_no=p_reference)<>1 then return null; end if;
  -- Appointment eligibility uses the original exact job relation; add a
  -- same-parent, same-block check before displaying appointment metadata.
  with target as (
    select j.id,j.job_no,j.block_id,j.complaint_id,j.room_no,j.category,j.description,
      j.status,j.priority,j.assigned_to,j.assigned_at,j.scheduled_for,j.started_at,j.completed_at,
      b.code as viewer_block
    from public.utmspace_google_form_jobs_private j join public.blocks b on b.id=j.block_id and b.code in ('A','B')
    where j.job_no=p_reference
  ), visits as (
    select a.id,a.appointment_date,a.appointment_time,a.status,sa.full_name as staff
    from target j join public.utmspace_google_form_appointments_private a on a.job_id=j.id and a.complaint_id=j.complaint_id
    join public.utmspace_google_form_complaints_private c on c.id=j.complaint_id and c.block_id=j.block_id
    left join public.profiles sa on sa.id=a.assigned_staff
    where (p_context='tenant_not_available' and a.status='no_show' and j.status not in ('completed','cancelled')
      and not exists(select 1 from public.utmspace_google_form_appointments_private future
        where future.job_id=j.id and future.status in ('pending_confirmation','confirmed')))
      or (p_context='today_appointments' and a.appointment_date=v_today and a.status not in ('cancelled','no_show'))
  ), selected_visits as (
    select * from visits order by appointment_date desc,appointment_time desc,id desc
    limit case when p_context='tenant_not_available' then 1 else null end
  )
  select jsonb_build_object(
    'kind','job','reference',j.job_no,'block',j.viewer_block,
    'location',case when p_context='maintenance_jobs' then public.utmspace_room_number(j.viewer_block,j.room_no)
      else public.utmspace_activity_location(j.viewer_block,j.room_no,j.category) end,
    'category',public.utmspace_activity_category(j.category),'status',j.status,
    'priority',j.priority,'staff',s.full_name,
    'submitted_at',null,'assigned_at',j.assigned_at,'scheduled_for',j.scheduled_for,
    'started_at',j.started_at,'completed_at',j.completed_at,
    'defect_summary',public.utmspace_defect_summary(j.description,null),
    'linked_complaint',(
      select jsonb_build_object(
        'reference',c.complaint_no,'block',j.viewer_block,
        'location',public.utmspace_activity_location(j.viewer_block,c.room_no,c.category),
        'category',public.utmspace_activity_category(c.category),'status',c.status,
        'priority',c.priority,'staff',cs.full_name,
        'submitted_at',c.submitted_at,'assigned_at',c.assigned_at,
        'defect_summary',public.utmspace_defect_summary(c.description,null)
      )
      from public.utmspace_google_form_complaints_private c left join public.profiles cs on cs.id=c.assigned_to
      where c.id=j.complaint_id and c.block_id=j.block_id
        and public.utmspace_activity_reference(c.complaint_no,'complaint')=c.complaint_no
        and c.complaint_no<>'Reference withheld'
        and (select count(*) from public.complaints duplicate where duplicate.complaint_no=c.complaint_no)=1
    ),
    'linked_jobs','[]'::jsonb,
    'appointments',coalesce((
      select jsonb_agg(jsonb_build_object(
        'appointment_at',(a.appointment_date+a.appointment_time) at time zone 'Asia/Kuala_Lumpur',
        'status',a.status,'staff',a.staff
      ) order by a.appointment_date,a.appointment_time,a.id) from selected_visits a
    ),'[]'::jsonb)
  ) into v_result
  from target j left join public.profiles s on s.id=j.assigned_to
  where (p_context='maintenance_jobs'
      and lower(trim(coalesce(j.category,'')))<>'common area'
      and public.utmspace_room_number(j.viewer_block,j.room_no) is not null)
    or (p_context='today_jobs' and j.scheduled_for=v_today and j.status not in ('completed','cancelled'))
    or (p_context='in_progress' and j.status='in_progress')
    or (p_context='pending_material' and j.status='pending_material')
    or (p_context='under_monitoring' and j.status='under_monitoring')
    or (p_context='completed_today' and j.status='completed' and j.completed_at>=v_start and j.completed_at<v_end)
    or (p_context in ('tenant_not_available','today_appointments') and exists(select 1 from selected_visits));
  return v_result;
end;
$$;
revoke all on function public.utmspace_defect_detail(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_defect_detail(text,text,text) to authenticated;
