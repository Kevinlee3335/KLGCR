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
      where h.previous_status::text in ('assigned','in_progress','pending_material','waiting_checkout','under_monitoring','completed','cancelled')
        and h.new_status::text in ('assigned','in_progress','pending_material','waiting_checkout','under_monitoring','completed','cancelled')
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
