-- Add KIV status and history for authorized AB Google Form jobs only. Keep all prior projection and request-hook security constraints.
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
    select count(*) filter (where j.scheduled_for = d.today and j.status not in ('completed','cancelled','kiv')) as today_jobs,
      count(*) filter (where j.status = 'in_progress') as in_progress,
      count(*) filter (where j.status = 'pending_material') as pending_material,
      count(*) filter (where j.status = 'under_monitoring') as under_monitoring,
      count(*) filter (where j.status = 'completed' and j.completed_at >= d.starts_at and j.completed_at < d.ends_at) as completed_today
    from scoped_jobs j cross join day_bounds d
  ), appointment_counts as (
    select count(distinct a.job_id) filter (
      where a.status = 'no_show' and j.status not in ('completed','cancelled','kiv')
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
    or (v_status is not null and v_status not in ('assigned','in_progress','pending_material','waiting_checkout','under_monitoring','kiv','completed','cancelled'))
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
    where (p_metric='today_jobs' and j.scheduled_for=d.today and j.status not in ('completed','cancelled','kiv'))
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
    where (p_metric='tenant_not_available' and a.status='no_show' and j.status not in ('completed','cancelled','kiv')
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
    where (p_context='tenant_not_available' and a.status='no_show' and j.status not in ('completed','cancelled','kiv')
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
    or (p_context='today_jobs' and j.scheduled_for=v_today and j.status not in ('completed','cancelled','kiv'))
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

-- Actual recorded operational actors and assignment targets in the existing
-- read-only Google Form Defect Form chronology. The prior scoped detail guard,
-- canonical exact room/reference/context rules, names-only projection and
-- immutable source/audit rows are retained. No administrative action is exposed.
create or replace function public.utmspace_defect_timeline(p_kind text,p_reference text,p_context text)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
  v_detail jsonb;
  v_events jsonb;
begin
  if public.is_utmspace_viewer() is not true then
    raise exception 'UTMSPACE viewer access required' using errcode='42501';
  end if;

  -- Existing exact-reference, exact-context and Google Form AB gate.
  v_detail:=public.utmspace_defect_detail(p_kind,p_reference,p_context);
  if v_detail is null then return null; end if;

  if p_kind='complaint' then
    with target as (
      select c.id,c.block_id,c.status,c.submitted_at,c.reviewed_at,c.reviewed_by,c.assigned_at
      from public.utmspace_google_form_complaints_private c join public.blocks b on b.id=c.block_id and b.code in ('A','B')
      where c.complaint_no=p_reference and b.code=v_detail->>'block' and c.status::text=v_detail->>'status'
    ), audit as (
      -- Only the already-supported structured workflow actions cross the boundary.
      select a.id,a.created_at,a.actor_id,
        case a.action
          when 'Status changed to Under Review' then 'complaint_status_changed'
          when 'Status changed to KIV' then 'complaint_status_changed'
          when 'Status changed to New' then 'complaint_status_changed'
          when 'Status changed to Rejected' then 'complaint_status_changed'
          when 'Under Review Note Added' then 'complaint_status_updated'
          when 'KIV Note Added' then 'complaint_status_updated'
        end as event,
        case a.action
          when 'Status changed to Under Review' then 'under_review'
          when 'Under Review Note Added' then 'under_review'
          when 'Status changed to KIV' then 'kiv'
          when 'KIV Note Added' then 'kiv'
          when 'Status changed to New' then 'new'
          when 'Status changed to Rejected' then 'rejected'
        end as status
      from public.complaint_activity a join target c on c.id=a.complaint_id
    ), initial_job_assignees as (
      -- Complaint assigned_to can be overwritten by an additional approved
      -- defect. Use only jobs recorded at this exact first assigned_at and the
      -- original staff in the first transfer history (otherwise stored staff).
      select j.id,case when t.id is not null then t.previous_staff else j.assigned_to end as initial_staff
      from target c join public.utmspace_google_form_jobs_private j
        on j.complaint_id=c.id and j.block_id=c.block_id and j.assigned_at=c.assigned_at
      left join lateral (
        select h.id,h.previous_staff from public.job_assignment_history h
        where h.job_id=j.id order by h.created_at,h.id limit 1
      ) t on true
    ), assignment_staff as (
      -- Multiple simultaneous jobs may have different staff. Do not guess one.
      select min(safe.name) as name from initial_job_assignees i
      left join public.profiles p on p.id=i.initial_staff
      cross join lateral (select public.utmspace_timeline_staff_name(p.full_name,p.role::text) as name) safe
      having count(*)>0 and count(i.initial_staff)=count(*) and count(distinct i.initial_staff)=1
        and count(safe.name)=count(*)
    ), events as (
      select 'complaint_submitted'::text as event,null::text as status,c.submitted_at as timestamp,
        1 as sort_rank,0::bigint as sort_number,''::text as sort_key,
        null::text as actor_name,null::text as assigned_to_name,null::text as previous_assignee_name
        from target c
      union all select 'complaint_reviewed',null,c.reviewed_at,2,0,'',
        public.utmspace_timeline_staff_name(p.full_name,p.role::text),null,null
        from target c left join public.profiles p on p.id=c.reviewed_by
        -- Reviewed_at is overwritten on Admin actions. Prefer the explicit
        -- audit row where the same timestamp is recorded by that action.
        where not exists(select 1 from audit a where a.event in ('complaint_status_changed','complaint_status_updated')
          and a.created_at=c.reviewed_at)
      union all select 'complaint_assigned','assigned',c.assigned_at,3,0,'',
        -- assign_complaint_defects updates reviewed_at/reviewed_by in the same
        -- transaction as the initial assignment. Never reuse a later reviewer.
        case when c.reviewed_at=c.assigned_at then public.utmspace_timeline_staff_name(p.full_name,p.role::text) end,
        (select name from assignment_staff),null
        from target c left join public.profiles p on p.id=c.reviewed_by
      union all select a.event,a.status,a.created_at,4,a.id,'',
        public.utmspace_timeline_staff_name(p.full_name,p.role::text),null,null
        from audit a left join public.profiles p on p.id=a.actor_id where a.event is not null
      -- Closed has no dedicated closure timestamp or actor. The existing
      -- aggregate milestone is allowed only when all linked records qualify.
      union all select 'all_linked_jobs_completed',null,m.completed_at,5,0,'',null,null,null
        from target c cross join lateral (
          select max(j.completed_at) as completed_at
          from public.maintenance_jobs j where j.complaint_id=c.id
          having count(*)>0 and bool_and(coalesce(
            j.block_id=c.block_id and j.status='completed' and j.completed_at is not null
            and exists(select 1 from public.utmspace_google_form_jobs_private allowed where allowed.id=j.id)
            and public.utmspace_activity_reference(j.job_no,'job')=j.job_no and j.job_no<>'Reference withheld'
            and (select count(*) from public.maintenance_jobs d where d.job_no=j.job_no)=1,
            false))
        ) m where c.status='closed'
    )
    select coalesce(jsonb_agg(jsonb_build_object('event',e.event,'status',e.status,'timestamp',e.timestamp,
      'actor_name',e.actor_name,'assigned_to_name',e.assigned_to_name,'previous_assignee_name',e.previous_assignee_name)
      order by e.timestamp,e.sort_rank,e.sort_number,e.sort_key),'[]'::jsonb)
    into v_events from events e where e.timestamp is not null;
  else
    with target as (
      select j.id,j.block_id,j.complaint_id,j.assigned_to,j.assigned_at,j.started_at,j.monitoring_started_at,j.completed_at
      from public.utmspace_google_form_jobs_private j join public.blocks b on b.id=j.block_id and b.code in ('A','B')
      where j.job_no=p_reference and b.code=v_detail->>'block' and j.status::text=v_detail->>'status'
    ), parent as (
      select c.id,c.submitted_at,c.reviewed_at,c.reviewed_by
      from target j join public.utmspace_google_form_complaints_private c on c.id=j.complaint_id and c.block_id=j.block_id
    ), history as (
      select h.id,h.created_at,h.changed_by,h.previous_status::text as previous_status,h.new_status::text as new_status
      from public.job_status_history h join target j on j.id=h.job_id
      where h.previous_status::text in ('assigned','in_progress','pending_material','waiting_checkout','under_monitoring','kiv','completed','cancelled')
        and h.new_status::text in ('assigned','in_progress','pending_material','waiting_checkout','under_monitoring','kiv','completed','cancelled')
    ), transfers as (
      select t.id,t.created_at,t.previous_staff,t.assigned_staff,t.changed_by
      from public.job_assignment_history t join target j on j.id=t.job_id
    ), first_transfer as (
      select id,previous_staff from transfers order by created_at,id limit 1
    ), appointments as (
      select a.id,a.appointment_date,a.appointment_time,a.attended_at,a.attended_by,a.status,a.created_at,a.created_by
      from public.utmspace_google_form_appointments_private a
      join target j on a.job_id=j.id and a.complaint_id=j.complaint_id
      join parent c on c.id=a.complaint_id
      where a.status in ('pending_confirmation','confirmed','completed','cancelled','rescheduled','no_show')
    ), events as (
      select 'complaint_submitted'::text as event,null::text as status,c.submitted_at as timestamp,
        1 as sort_rank,0::bigint as sort_number,''::text as sort_key,
        null::text as actor_name,null::text as assigned_to_name,null::text as previous_assignee_name
        from parent c
      union all select 'complaint_reviewed',null,c.reviewed_at,2,0,'',
        public.utmspace_timeline_staff_name(p.full_name,p.role::text),null,null
        from parent c left join public.profiles p on p.id=c.reviewed_by
      union all select 'job_assigned','assigned',j.assigned_at,3,0,'',
        -- The confirmed assignment transaction stores the same timestamp for
        -- the approval and job creation. A later reviewer is not the assigner.
        case when c.reviewed_at=j.assigned_at then public.utmspace_timeline_staff_name(reviewer.full_name,reviewer.role::text) end,
        public.utmspace_timeline_staff_name(staff.full_name,staff.role::text),null
        from target j left join parent c on c.id=j.complaint_id
        left join public.profiles reviewer on reviewer.id=c.reviewed_by
        left join first_transfer t on true
        left join public.profiles staff on staff.id=case when t.id is not null then t.previous_staff else j.assigned_to end
      union all select case when h.previous_status=h.new_status then 'job_status_updated' else 'job_status_changed' end,
        h.new_status,h.created_at,4,h.id,'',
        public.utmspace_timeline_staff_name(p.full_name,p.role::text),null,null
        from history h left join public.profiles p on p.id=h.changed_by
      -- Legacy milestones retain actual stored timestamps but no actor can
      -- be inferred from today's assignee, especially after transfer/reopen.
      union all select 'job_started','in_progress',j.started_at,5,0,'',null,null,null from target j
        where not exists(select 1 from history h where h.new_status='in_progress'
          and (h.previous_status='assigned' or h.created_at=j.started_at))
      union all select 'job_monitoring','under_monitoring',j.monitoring_started_at,5,0,'',null,null,null from target j
        where not exists(select 1 from history h where h.new_status='under_monitoring'
          and h.created_at=j.monitoring_started_at)
      union all select 'job_completed','completed',j.completed_at,5,0,'',null,null,null from target j
        where not exists(select 1 from history h where h.new_status='completed' and h.created_at>=j.completed_at)
      union all select 'job_transferred',null,t.created_at,6,0,t.id::text,
        public.utmspace_timeline_staff_name(actor.full_name,actor.role::text),
        public.utmspace_timeline_staff_name(next_staff.full_name,next_staff.role::text),
        public.utmspace_timeline_staff_name(previous_staff.full_name,previous_staff.role::text)
        from transfers t left join public.profiles actor on actor.id=t.changed_by
        left join public.profiles next_staff on next_staff.id=t.assigned_staff
        left join public.profiles previous_staff on previous_staff.id=t.previous_staff
      -- Creation has an actual recorded author/time. Planned schedules can
      -- be updated later; don't attach creation actor or current assignee to
      -- their historical time. Attendance uses its own stored actor.
      union all select 'appointment_created',null,a.created_at,7,0,a.id::text,
        public.utmspace_timeline_staff_name(p.full_name,p.role::text),null,null
        from appointments a left join public.profiles p on p.id=a.created_by
      union all select case a.status when 'cancelled' then 'appointment_cancelled_schedule'
        when 'rescheduled' then 'appointment_rescheduled_schedule' else 'appointment_scheduled' end,null,
        (a.appointment_date+a.appointment_time) at time zone 'Asia/Kuala_Lumpur',8,0,a.id::text,null,null,null
        from appointments a
      union all select case when a.status='no_show' then 'appointment_no_show' else 'appointment_attendance_recorded' end,
        case when a.status='no_show' then 'no_show' else null end,a.attended_at,9,0,a.id::text,
        public.utmspace_timeline_staff_name(p.full_name,p.role::text),null,null
        from appointments a left join public.profiles p on p.id=a.attended_by
    )
    select coalesce(jsonb_agg(jsonb_build_object('event',e.event,'status',e.status,'timestamp',e.timestamp,
      'actor_name',e.actor_name,'assigned_to_name',e.assigned_to_name,'previous_assignee_name',e.previous_assignee_name)
      order by e.timestamp,e.sort_rank,e.sort_number,e.sort_key),'[]'::jsonb)
    into v_events from events e where e.timestamp is not null;
  end if;

  return jsonb_build_object('kind',v_detail->>'kind','reference',v_detail->>'reference','block',v_detail->>'block',
    'current_status',v_detail->>'status','events',v_events);
end;
$$;
revoke all on function public.utmspace_defect_timeline(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_defect_timeline(text,text,text) to authenticated;
-- No new request-hook endpoint or permission is introduced.
notify pgrst,'reload schema';

notify pgrst, 'reload schema';
