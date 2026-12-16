-- Viewer-visible photo metadata and server-only lookup of the exact authorized
-- evidence object. Keep existing raw table/storage policies and bucket sharing.
-- Google Form originals are links to the actual stored Drive file; no fetch of
-- user-defined URLs and no changes to Google Drive permissions.
-- The service-role locator has no end-user JWT. Keep the exact deployed
-- defect-detail source/reference/context predicates in this owner-only,
-- SECURITY INVOKER helper (identical to 20261216035000 except for the role
-- guard), rather than changing the request identity or weakening auth.uid().
-- Both server and viewer paths already verify an active UTMSPACE profile.
-- Keep the scope helper and the source detail predicates in sync whenever
-- the ordinary Defect Form scope changes. The viewer metadata always also
-- invokes the current public utmspace_defect_detail gate.
create function public.utmspace_defect_photo_scope_private(p_kind text,p_reference text,p_context text)
returns jsonb
language plpgsql stable security invoker set search_path=''
as $$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_start timestamptz := v_today::timestamp at time zone 'Asia/Kuala_Lumpur';
  v_end timestamptz := (v_today+1)::timestamp at time zone 'Asia/Kuala_Lumpur';
  v_result jsonb;
begin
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
revoke all on function public.utmspace_defect_photo_scope_private(text,text,text) from public,anon,authenticated,service_role;

create function public.utmspace_defect_photo_rows_private(
  p_kind text,p_reference text,v_detail jsonb
)
returns jsonb
language plpgsql stable security invoker set search_path=''
as $$
declare
  v_rows jsonb;
begin
  -- Both callers supply the detail resolved by the exact scoped predicates.
  if v_detail is null then return null; end if;

  with selected_complaint as (
    select c.id,c.block_id,c.complaint_no,c.submitted_at,c.photo_url
    from public.utmspace_google_form_complaints_private c
    join public.blocks b on b.id=c.block_id and b.code=v_detail->>'block'
    where (p_kind='complaint' and c.complaint_no=p_reference)
       or (p_kind='job' and c.complaint_no=v_detail->'linked_complaint'->>'reference'
           and exists (select 1 from public.utmspace_google_form_jobs_private j
             where j.job_no=p_reference and j.complaint_id=c.id and j.block_id=c.block_id))
  ), selected_jobs as (
    select j.id,j.job_no
    from public.utmspace_google_form_jobs_private j
    join public.blocks b on b.id=j.block_id and b.code=v_detail->>'block'
    where (p_kind='job' and j.job_no=p_reference)
       or (p_kind='complaint'
         and exists (select 1 from selected_complaint c where c.id=j.complaint_id and c.block_id=j.block_id)
         and exists (select 1 from jsonb_array_elements(v_detail->'linked_jobs') linked
            where linked->>'reference'=j.job_no))
  ), originals as (
    select c.complaint_no,c.submitted_at,
      -- Only exact recognized Google Drive single-file URL forms. No query
      -- injection, credentials, alternate hosts, redirect parameters or URLs
      -- from arbitrary attachment/description fields can cross this boundary.
      coalesce(
        substring(c.photo_url from '^https://drive[.]google[.]com/open[?]id=([A-Za-z0-9_-]{20,80})$'),
        substring(c.photo_url from '^https://drive[.]google[.]com/file/d/([A-Za-z0-9_-]{20,80})/view$'),
        substring(c.photo_url from '^https://drive[.]google[.]com/file/d/([A-Za-z0-9_-]{20,80})/view[?]usp=sharing$')
      ) as drive_id
    from selected_complaint c
  ), photos as (
    select 'original-'||o.complaint_no as id,'original'::text as kind,o.complaint_no as reference,
      o.submitted_at as created_at,null::text as bucket,null::text as storage_path,
      'https://drive.google.com/open?id='||o.drive_id as external_url,0 as kind_order
    from originals o where o.drive_id is not null
    union all
    select p.id::text,'completion',j.job_no,p.created_at,'maintenance-evidence',p.storage_path,null,1
    from selected_jobs j
    join public.maintenance_job_photos p on p.job_id=j.id
    join storage.objects o on o.bucket_id='maintenance-evidence' and o.name=p.storage_path
    where (o.metadata->>'mimetype')=case
        when p.storage_path ~ '[.](jpg|jpeg)$' then 'image/jpeg'
        when p.storage_path ~ '[.]png$' then 'image/png'
        when p.storage_path ~ '[.]webp$' then 'image/webp' end
      and case when o.metadata->>'size' ~ '^[0-9]{1,8}$'
        then (o.metadata->>'size')::bigint between 12 and 10485760 else false end
      -- Only the exact job's dedicated completion file. Preserve the original
      -- timestamp-UUID filename used before the completion subdirectory.
      and (p.storage_path ~ ('^'||j.id::text||'/completion/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$')
        or p.storage_path ~ ('^'||j.id::text||'/[0-9]{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'kind',p.kind,'reference',p.reference,'created_at',p.created_at,
    'bucket',p.bucket,'storage_path',p.storage_path,'external_url',p.external_url
  ) order by p.kind_order,p.created_at,p.id),'[]'::jsonb)
  into v_rows from photos p;
  return v_rows;
end;
$$;
revoke all on function public.utmspace_defect_photo_rows_private(text,text,jsonb) from public,anon,authenticated,service_role;

create function public.utmspace_defect_photos(
  p_kind text,p_reference text,p_context text
)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
  v_rows jsonb;
begin
  if public.is_utmspace_viewer() is not true then
    raise exception 'UTMSPACE viewer access required' using errcode='42501';
  end if;
  v_rows:=public.utmspace_defect_photo_rows_private(p_kind,p_reference,public.utmspace_defect_detail(p_kind,p_reference,p_context));
  if v_rows is null then return null; end if;
  return (select coalesce(jsonb_agg(item-'bucket'-'storage_path'-'external_url' order by ordinal),'[]'::jsonb)
    from jsonb_array_elements(v_rows) with ordinality as rows(item,ordinal));
end;
$$;
revoke all on function public.utmspace_defect_photos(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_defect_photos(text,text,text) to authenticated;

-- The server obtains p_viewer_id from its authenticated UTMSPACE session, not
-- from request parameters. Only service_role may call this locator. Revalidate
-- profile and the exact same scoped detail gate inside this separate request.
-- The role-free owner-only helper verifies the same scoped predicates, and no
-- JWT claim, role setting, or other request identity is modified.
create function public.utmspace_defect_photo_locator(
  p_kind text,p_reference text,p_context text,p_photo_id text,p_viewer_id uuid
)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
  v_rows jsonb;
  v_row jsonb;
begin
  if p_viewer_id is null or not exists(
    select 1 from public.profiles p where p.id=p_viewer_id
      and p.role::text='utmspace_viewer' and p.is_active and p.deleted_at is null
  ) then
    raise exception 'UTMSPACE viewer access required' using errcode='42501';
  end if;
  v_rows:=public.utmspace_defect_photo_rows_private(p_kind,p_reference,public.utmspace_defect_photo_scope_private(p_kind,p_reference,p_context));
  if v_rows is null then return null; end if;
  select case when count(*)=1 then jsonb_agg(item)->0 else null end into v_row
    from jsonb_array_elements(v_rows) item where item->>'id'=p_photo_id;
  return v_row;
end;
$$;
revoke all on function public.utmspace_defect_photo_locator(text,text,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_defect_photo_locator(text,text,text,text,uuid) to service_role;
notify pgrst,'reload schema';
