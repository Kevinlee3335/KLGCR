-- UTMSPACE external portal: derive read-only A/B projections directly from the
-- same operational records as management. No raw rows, documents, photos,
-- resident names/contacts, free-text remarks, or business write access.
-- The separately applied UTMSPACE viewer role/access migration owns authorization.

-- Canonicalize only proven room-number forms; strip known legacy labels. Never
-- interpret an embedded room number in a corridor/common-area description.
create function public.utmspace_room_number(p_block text, p_room text)
returns text
language sql immutable security invoker set search_path = ''
as $$
  with source as (select upper(trim(p_room)) as room),
  cleaned as (
    select case
      when room ~ '^FLO{1,2}R[[:space:]]+[0-9]{1,2}[[:space:]]*[|][[:space:]]*[0-9]{3,4}$'
        then regexp_replace(room, '^FLO{1,2}R[[:space:]]+[0-9]{1,2}[[:space:]]*[|][[:space:]]*', '')
      when room ~ '^ROOM[[:space:]]+[0-9]{3,4}$'
        then regexp_replace(room, '^ROOM[[:space:]]+', '')
      when room ~ '^BATHROOM[[:space:]]*·[[:space:]]*[0-9]{3,4}$'
        then regexp_replace(room, '^BATHROOM[[:space:]]*·[[:space:]]*', '')
      else regexp_replace(room, '[[:space:]]+KLG$', '')
    end as room from source
  )
  select case when p_block in ('A','B')
    and room ~ ('^(' || p_block || '[[:space:]]*-?[[:space:]]*)?[0-9]{3,4}(-[A-Z0-9]{1,3})?$')
    then p_block || regexp_replace(room, '^' || p_block || '[[:space:]]*-?[[:space:]]*', '')
  end from cleaned
$$;
revoke all on function public.utmspace_room_number(text,text) from public,anon,authenticated,service_role;

create function public.utmspace_operational_metrics()
returns table (
  new_complaints bigint, intake_today bigint, kiv_complaints bigint,
  tenant_not_available bigint, today_jobs bigint, in_progress bigint,
  pending_material bigint, under_monitoring bigint, completed_today bigint,
  today_appointments bigint
)
language plpgsql stable security definer set search_path = ''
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
    from public.complaints c join public.blocks b on b.id = c.block_id
    cross join day_bounds d
    where b.code in ('A','B')
  ), scoped_jobs as (
    select j.id, j.scheduled_for, j.completed_at, j.status
    from public.maintenance_jobs j join public.blocks b on b.id = j.block_id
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
        select 1 from public.appointments future
        where future.job_id = a.job_id and future.status in ('pending_confirmation','confirmed')
      )
    ) as tenant_not_available,
    count(*) filter (where a.appointment_date = d.today and a.status not in ('cancelled','no_show')) as today_appointments
    from public.appointments a join scoped_jobs j on j.id = a.job_id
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

create function public.utmspace_maintenance_jobs(
  p_block text default null, p_status text default null, p_search text default null,
  p_staff text default null, p_priority text default null, p_date date default null,
  p_sort text default 'newest', p_page integer default 1
)
returns jsonb
language plpgsql stable security definer set search_path = ''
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
    from public.maintenance_jobs j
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
