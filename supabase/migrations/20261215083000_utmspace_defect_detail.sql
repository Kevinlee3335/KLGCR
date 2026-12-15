-- Read-only UTMSPACE Defect Form: exact canonical record reference, not a room lookup.
-- Authorize only an active external viewer and the original visible list context.
-- Keep projections deliberately separate from the internal editable review pages.
-- Only the controlled defect picker taxonomy and immutable fire inspection report
-- type may be turned into an issue summary; never emit an arbitrary description,
-- parenthetical note, contact, internal action/remarks, evidence URL or raw UUID.

create function public.utmspace_defect_summary(p_description text,p_fire_report text)
returns text language sql immutable security invoker set search_path='' as $$
  with taxonomy(area,item,issue) as (
    -- Exact non-Other options in the approved maintenance-defect-options catalog.
    values
      ('Room','Door Handle','Loose'),
      ('Room','Door Handle','Broken'),
      ('Room','Door Handle','Missing'),
      ('Room','Door Handle','Rusty'),
      ('Room','Door Closer','Loose'),
      ('Room','Door Closer','Broken'),
      ('Room','Door Closer','Missing'),
      ('Room','Door Lock / Key','Loose'),
      ('Room','Door Lock / Key','Broken'),
      ('Room','Door Lock / Key','Key Missing'),
      ('Room','Door Lock / Key','Rusty'),
      ('Room','Door Lock / Key','Stuck'),
      ('Room','Ceiling Fan','Noisy'),
      ('Room','Ceiling Fan','No Power'),
      ('Room','Ceiling Fan','Shaking'),
      ('Room','Air Conditioning','Not Cool'),
      ('Room','Air Conditioning','No Power'),
      ('Room','Air Conditioning','Leaking'),
      ('Room','Air Conditioning','Remote Malfunction'),
      ('Room','Lighting','Not Working'),
      ('Room','Lighting','Broken'),
      ('Room','Divan','Broken'),
      ('Room','Divan','Missing'),
      ('Room','Headboard','Broken'),
      ('Room','Headboard','Missing'),
      ('Room','Mattress','Broken'),
      ('Room','Mattress','Missing'),
      ('Room','Study Table','Broken'),
      ('Room','Study Table','Missing'),
      ('Room','Study Table','Bloated'),
      ('Room','Utility Table','Broken'),
      ('Room','Utility Table','Missing'),
      ('Room','Utility Table','Bloated'),
      ('Room','Chair','Broken'),
      ('Room','Chair','Missing'),
      ('Room','Bookshelf','Broken'),
      ('Room','Bookshelf','Missing'),
      ('Room','Bookshelf','Bloated'),
      ('Room','Wardrobe','Broken'),
      ('Room','Wardrobe','Missing'),
      ('Room','Wardrobe','Bloated'),
      ('Room','Curtain','Broken'),
      ('Room','Curtain','Missing'),
      ('Room','Curtain','Dirty'),
      ('Room','Curtain Hook / Holder','Broken'),
      ('Room','Curtain Hook / Holder','Missing'),
      ('Room','Floor','Water Mark'),
      ('Room','Floor','Leaking'),
      ('Room','Floor','Vinyl Tiles Broken'),
      ('Room','Wall','Water Seepage'),
      ('Room','Wall','Mouldy'),
      ('Room','Wall','Near Window'),
      ('Room','Wall','Near Door'),
      ('Room','Wall','Near Bathroom'),
      ('Room','Ceiling','Broken'),
      ('Room','Ceiling','Gap'),
      ('Room','Ceiling','Detached'),
      ('Room','Ceiling','Leaking'),
      ('Room','Ceiling','Mouldy'),
      ('Room','Shoe Rack','Broken'),
      ('Room','Shoe Rack','Loose'),
      ('Room','Shoe Rack','Detached'),
      ('Room','Switch / Socket','No Power Supply'),
      ('Room','Switch / Socket','Burnt'),
      ('Room','Switch / Socket','Loose'),
      ('Room','Switch / Socket','Detached'),
      ('Room','Floor Trap','Clogged'),
      ('Room','Toilet Bowl','Clogged'),
      ('Room','Sink','Clogged'),
      ('Room','Flushing System','Faulty'),
      ('Room','Pipe','Leaking'),
      ('Room','Pipe','Loose'),
      ('Bathroom','Door Knob','Loose'),
      ('Bathroom','Door Knob','Broken'),
      ('Bathroom','Door Knob','Cannot Open'),
      ('Bathroom','Door Knob','Stuck'),
      ('Bathroom','Water Tap / Sink Tap','Leaking'),
      ('Bathroom','Water Tap / Sink Tap','Broken'),
      ('Bathroom','Water Tap / Sink Tap','Slow Pressure'),
      ('Bathroom','Shower Valve','Leaking'),
      ('Bathroom','Shower Valve','Broken'),
      ('Bathroom','Shower Valve','Slow Pressure'),
      ('Bathroom','Toilet Seat','Dirty'),
      ('Bathroom','Toilet Seat','Broken'),
      ('Bathroom','Flexible Hose','Leaking'),
      ('Bathroom','Flexible Hose','Broken'),
      ('Bathroom','Ceiling','Broken'),
      ('Bathroom','Ceiling','Gap'),
      ('Bathroom','Ceiling','Detached'),
      ('Bathroom','Ceiling','Leaking'),
      ('Bathroom','Ceiling','Mouldy'),
      ('Bathroom','Shoe Rack','Broken'),
      ('Bathroom','Shoe Rack','Loose'),
      ('Bathroom','Shoe Rack','Detached'),
      ('Bathroom','Switch / Socket','No Power Supply'),
      ('Bathroom','Switch / Socket','Burnt'),
      ('Bathroom','Switch / Socket','Loose'),
      ('Bathroom','Switch / Socket','Detached'),
      ('Bathroom','Floor Trap','Clogged'),
      ('Bathroom','Toilet Bowl','Clogged'),
      ('Bathroom','Sink','Clogged'),
      ('Bathroom','Flushing System','Faulty'),
      ('Bathroom','Pipe','Leaking'),
      ('Bathroom','Pipe','Loose'),
      ('Bathroom','Lighting','Not Working'),
      ('Bathroom','Lighting','Broken'),
      ('Common Area','Fridge','Not Cold'),
      ('Common Area','Fridge','Not Working'),
      ('Common Area','Fridge','Leaking'),
      ('Common Area','Fridge Lock','Broken'),
      ('Common Area','Fridge Lock','Loose'),
      ('Common Area','Fridge Lock','Detached'),
      ('Common Area','Fridge Lock','Cannot Lock'),
      ('Common Area','Ceiling','Broken'),
      ('Common Area','Ceiling','Gap'),
      ('Common Area','Ceiling','Detached'),
      ('Common Area','Ceiling','Leaking'),
      ('Common Area','Ceiling','Mouldy'),
      ('Common Area','Shoe Rack','Broken'),
      ('Common Area','Shoe Rack','Loose'),
      ('Common Area','Shoe Rack','Detached'),
      ('Common Area','Switch / Socket','No Power Supply'),
      ('Common Area','Switch / Socket','Burnt'),
      ('Common Area','Switch / Socket','Loose'),
      ('Common Area','Switch / Socket','Detached'),
      ('Common Area','Floor Trap','Clogged'),
      ('Common Area','Toilet Bowl','Clogged'),
      ('Common Area','Sink','Clogged'),
      ('Common Area','Flushing System','Faulty'),
      ('Common Area','Pipe','Leaking'),
      ('Common Area','Pipe','Loose'),
      ('Common Area','Door Lock / Key','Loose'),
      ('Common Area','Door Lock / Key','Broken'),
      ('Common Area','Door Lock / Key','Key Missing'),
      ('Common Area','Door Lock / Key','Rusty'),
      ('Common Area','Door Lock / Key','Stuck'),
      ('Common Area','Lighting','Not Working'),
      ('Common Area','Lighting','Broken'),
      ('Common Area','Water Leakage','Leaking')
  ), candidates as (
    select area||' — '||item||' — '||issue as summary, area, item, issue from taxonomy
  ), known as (
    -- Confirmed assignments generate the exact triple, optionally followed by
    -- a parenthesized free note. Emit only the canonical fixed triple, not a
    -- character of the note. Short intake phrases must match entirely.
    select c.summary, 1 as precedence from candidates c
    where p_description=c.summary
       or (left(p_description,length(c.summary)+2)=c.summary||' ('
           and right(p_description,1)=')')
    union
    select item||' — '||issue, 2 from candidates
    where lower(trim(p_description)) in (lower(item||' — '||issue),lower(item||' '||issue),lower(issue||' '||item))
    union
    -- A valid generated triple with a known area/item but a different issue
    -- may safely identify the equipment only. The issue/note is never emitted
    -- or represented as known. 'Other' is absent from the approved taxonomy.
    select c.area||' — '||c.item, 3 from candidates c
    cross join lateral (select c.area||' — '||c.item||' — ' as prefix) p
    cross join lateral (select substring(p_description from length(p.prefix)+1) as suffix) d
    where left(p_description,length(p.prefix))=p.prefix
      and length(d.suffix)<=603 and trim(d.suffix)=d.suffix
      and d.suffix ~ '^[^()[:cntrl:]—]{1,100}( [(][^[:cntrl:]]+[)])?$'
  )
  select coalesce(case p_fire_report
    when 'hose-reel' then 'Hose Reel — Inspection defect reported'
    when 'fire-extinguisher' then 'Fire Extinguisher — Inspection defect reported'
    when 'exit-sign' then 'Exit Sign — Inspection defect reported'
    when 'emergency-light' then 'Emergency Light — Inspection defect reported'
    end,(select summary from known order by precedence,summary limit 1))
$$;
revoke all on function public.utmspace_defect_summary(text,text) from public,anon,authenticated,service_role;

create function public.utmspace_defect_detail(p_kind text,p_reference text,p_context text)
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
      'defect_summary',public.utmspace_defect_summary(c.description,f.report),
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
        from public.maintenance_jobs j left join public.profiles js on js.id=j.assigned_to
        where j.complaint_id=c.id and j.block_id=c.block_id
          and public.utmspace_activity_reference(j.job_no,'job')=j.job_no
          and j.job_no<>'Reference withheld'
          and (select count(*) from public.maintenance_jobs duplicate where duplicate.job_no=j.job_no)=1
      ),'[]'::jsonb),
      'appointments','[]'::jsonb
    ) into v_result
    from public.complaints c
    join public.blocks b on b.id=c.block_id and b.code in ('A','B')
    left join public.profiles s on s.id=c.assigned_to
    left join public.fire_safety_inspection_defects f on f.complaint_id=c.id and f.scope='ab' and f.block_code=b.code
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
    from public.maintenance_jobs j join public.blocks b on b.id=j.block_id and b.code in ('A','B')
    where j.job_no=p_reference
  ), visits as (
    select a.id,a.appointment_date,a.appointment_time,a.status,sa.full_name as staff
    from target j join public.appointments a on a.job_id=j.id and a.complaint_id=j.complaint_id
    join public.complaints c on c.id=j.complaint_id and c.block_id=j.block_id
    left join public.profiles sa on sa.id=a.assigned_staff
    where (p_context='tenant_not_available' and a.status='no_show' and j.status not in ('completed','cancelled')
      and not exists(select 1 from public.appointments future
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
        'defect_summary',public.utmspace_defect_summary(c.description,f.report)
      )
      from public.complaints c left join public.profiles cs on cs.id=c.assigned_to
      left join public.fire_safety_inspection_defects f on f.complaint_id=c.id and f.scope='ab' and f.block_code=j.viewer_block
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
       '/rpc/utmspace_activity',
       '/rpc/utmspace_defect_detail'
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
   raise exception 'Unexpected Data API request hook; verify before installing UTMSPACE defect detail';
 end if;
end $$;
notify pgrst,'reload config';
notify pgrst,'reload schema';
