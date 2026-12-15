-- UTMSPACE Defect Form chronological status: reuse the released exact-record
-- authorization gate. Keep the existing detail projection and internal history
-- untouched. No actor, resident, notes, attachments, material records or IDs
-- may be exposed. Every timestamp comes from a corresponding stored record.
create function public.utmspace_defect_timeline(p_kind text,p_reference text,p_context text)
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
  -- The existing RPC validates canonical uniqueness, exact list context,
  -- A/B, room-only jobs, correct status and matching appointment membership.
  -- Its stable snapshot is shared by the following authorized lookup.
  v_detail:=public.utmspace_defect_detail(p_kind,p_reference,p_context);
  if v_detail is null then return null; end if;

  if p_kind='complaint' then
    with target as (
      select c.id,c.block_id,c.status,c.submitted_at,c.reviewed_at,c.assigned_at
      from public.complaints c join public.blocks b on b.id=c.block_id and b.code in ('A','B')
      where c.complaint_no=p_reference and b.code=v_detail->>'block' and c.status::text=v_detail->>'status'
    ), audit as (
      -- complaint_activity.action is free text; map only exact known system
      -- actions to fixed labels. Unknown/free-note/evidence actions are omitted.
      select a.id,a.created_at,
        case a.action
          when 'Status changed to Under Review' then 'complaint_status_changed'
          when 'Status changed to KIV' then 'complaint_status_changed'
          when 'Status changed to New' then 'complaint_status_changed'
          when 'Status changed to Rejected' then 'complaint_status_changed'
          when 'Under Review Note Added' then 'complaint_status_updated'
          when 'KIV Note Added' then 'complaint_status_updated'
          when 'Fire safety inspection defect' then 'fire_safety_defect_recorded'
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
    ), events as (
      select 'complaint_submitted'::text as event,null::text as status,c.submitted_at as timestamp,
        1 as sort_rank,0::bigint as sort_number,''::text as sort_key from target c
      union all select 'complaint_reviewed',null,c.reviewed_at,2,0,'' from target c
        -- Reviewed_at is overwritten on multiple Admin actions, so use the
        -- exact known audit state instead when one is recorded at that instant.
        where not exists(select 1 from audit a where a.event in ('complaint_status_changed','complaint_status_updated')
          and a.created_at=c.reviewed_at)
      union all select 'complaint_assigned','assigned',c.assigned_at,3,0,'' from target c
      union all select a.event,a.status,a.created_at,4,a.id,'' from audit a where a.event is not null
      -- Closed has no dedicated closure timestamp. A separate milestone
      -- may report the latest ACTUAL completion only if every linked job
      -- (not just the filtered subset) is completed, same-block, canonical,
      -- uniquely identified and dated. It is not a complaint closed date.
      union all select 'all_linked_jobs_completed',null,m.completed_at,5,0,''
        from target c cross join lateral (
          select max(j.completed_at) as completed_at
          from public.maintenance_jobs j where j.complaint_id=c.id
          having count(*)>0 and bool_and(coalesce(
            j.block_id=c.block_id and j.status='completed' and j.completed_at is not null
            and public.utmspace_activity_reference(j.job_no,'job')=j.job_no and j.job_no<>'Reference withheld'
            and (select count(*) from public.maintenance_jobs d where d.job_no=j.job_no)=1,
            false))
        ) m where c.status='closed'
    )
    select coalesce(jsonb_agg(jsonb_build_object('event',e.event,'status',e.status,'timestamp',e.timestamp)
      order by e.timestamp,e.sort_rank,e.sort_number,e.sort_key),'[]'::jsonb)
    into v_events from events e where e.timestamp is not null;
  else
    with target as (
      select j.id,j.block_id,j.complaint_id,j.assigned_at,j.started_at,j.monitoring_started_at,j.completed_at
      from public.maintenance_jobs j join public.blocks b on b.id=j.block_id and b.code in ('A','B')
      where j.job_no=p_reference and b.code=v_detail->>'block' and j.status::text=v_detail->>'status'
    ), parent as (
      -- Never use the parent complaint's timestamps on a cross-block link.
      select c.id,c.submitted_at,c.reviewed_at
      from target j join public.complaints c on c.id=j.complaint_id and c.block_id=j.block_id
    ), history as (
      select h.id,h.created_at,h.previous_status::text as previous_status,h.new_status::text as new_status
      from public.job_status_history h join target j on j.id=h.job_id
      where h.previous_status::text in ('assigned','in_progress','pending_material','waiting_checkout','under_monitoring','completed','cancelled')
        and h.new_status::text in ('assigned','in_progress','pending_material','waiting_checkout','under_monitoring','completed','cancelled')
    ), transfers as (
      select t.id,t.created_at from public.job_assignment_history t join target j on j.id=t.job_id
    ), appointments as (
      -- A job/appointment must have exactly the same actual parent complaint,
      -- itself independently verified in the same A/B block.
      select a.id,a.appointment_date,a.appointment_time,a.attended_at,a.status
      from public.appointments a join target j on a.job_id=j.id and a.complaint_id=j.complaint_id
      join parent c on c.id=a.complaint_id
      where a.status in ('pending_confirmation','confirmed','completed','cancelled','rescheduled','no_show')
    ), events as (
      select 'complaint_submitted'::text as event,null::text as status,c.submitted_at as timestamp,
        1 as sort_rank,0::bigint as sort_number,''::text as sort_key from parent c
      union all select 'complaint_reviewed',null,c.reviewed_at,2,0,'' from parent c
      union all select 'job_assigned','assigned',j.assigned_at,3,0,'' from target j
      union all select case when h.previous_status=h.new_status then 'job_status_updated' else 'job_status_changed' end,
        h.new_status,h.created_at,4,h.id,'' from history h
      -- Older imports may have recorded milestone timestamps without an
      -- equivalent history row. Retain only those actual stored timestamps;
      -- no timestamp is inferred from current status, updated_at or now().
      union all select 'job_started','in_progress',j.started_at,5,0,'' from target j
        where not exists(select 1 from history h where h.new_status='in_progress'
          and (h.previous_status='assigned' or h.created_at=j.started_at))
      union all select 'job_monitoring','under_monitoring',j.monitoring_started_at,5,0,'' from target j
        where not exists(select 1 from history h where h.new_status='under_monitoring'
          and h.created_at=j.monitoring_started_at)
      union all select 'job_completed','completed',j.completed_at,5,0,'' from target j
        where not exists(select 1 from history h where h.new_status='completed' and h.created_at>=j.completed_at)
      union all select 'job_transferred',null,t.created_at,6,0,t.id::text from transfers t
      -- A planned date is a schedule, NOT evidence of attendance/completion.
      -- Never attach the current appointment status to its planned timestamp.
      union all select case a.status when 'cancelled' then 'appointment_cancelled_schedule'
        when 'rescheduled' then 'appointment_rescheduled_schedule' else 'appointment_scheduled' end,null,
        (a.appointment_date+a.appointment_time) at time zone 'Asia/Kuala_Lumpur',7,0,a.id::text
        from appointments a
      -- The no-show / attendance event has a separate actual recorded
      -- attended_at timestamp. No-show without a stored attendance timestamp
      -- cannot create an invented history event.
      union all select case when a.status='no_show' then 'appointment_no_show' else 'appointment_attendance_recorded' end,
        case when a.status='no_show' then 'no_show' else null end,a.attended_at,8,0,a.id::text
        from appointments a
    )
    select coalesce(jsonb_agg(jsonb_build_object('event',e.event,'status',e.status,'timestamp',e.timestamp)
      order by e.timestamp,e.sort_rank,e.sort_number,e.sort_key),'[]'::jsonb)
    into v_events from events e where e.timestamp is not null;
  end if;

  return jsonb_build_object('kind',v_detail->>'kind','reference',v_detail->>'reference','block',v_detail->>'block',
    'current_status',v_detail->>'status','events',v_events);
end;
$$;
revoke all on function public.utmspace_defect_timeline(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_defect_timeline(text,text,text) to authenticated;
-- The separate subsequent request-hook migration adds only the exact RPC POST
-- for both new UTMSPACE read projections. Existing hooks/grants remain intact.
notify pgrst,'reload schema';
