-- Independent audited hold state. Existing work_state labels remain intact.
alter table public.maintenance_jobs
  add column kiv_previous_status public.job_status,
  add column kiv_started_at timestamptz,
  add column kiv_note text,
  add constraint maintenance_job_kiv_metadata_required check (
    (status='kiv' and kiv_previous_status is not null
      and kiv_previous_status in ('assigned','in_progress','pending_material','under_monitoring','waiting_checkout')
      and kiv_started_at is not null and kiv_note is not null and length(trim(kiv_note)) between 3 and 2000)
    or (status<>'kiv' and kiv_previous_status is null and kiv_started_at is null and kiv_note is null)
  );

-- The ordinary admin table privilege is intentionally preserved for scheduling,
-- transfer, etc. But entering/leaving KIV or changing its audit metadata via a
-- direct authenticated table write would skip the dedicated Super Admin RPC.
-- This invoker trigger restricts ONLY those changes; the SECURITY DEFINER RPC
-- runs with its database owner as current_user after its explicit role check.
create function public.guard_maintenance_job_kiv() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if current_user in ('authenticated','anon','service_role') then
    if tg_op='INSERT' then
      if new.status='kiv' or new.kiv_previous_status is not null or new.kiv_started_at is not null or new.kiv_note is not null then
        raise exception 'Use the Super Admin KIV workflow.';
      end if;
    elsif (old.status is distinct from new.status and (old.status='kiv' or new.status='kiv'))
        or old.kiv_previous_status is distinct from new.kiv_previous_status
        or old.kiv_started_at is distinct from new.kiv_started_at
        or old.kiv_note is distinct from new.kiv_note then
      raise exception 'Use the Super Admin KIV workflow.';
    end if;
  end if;
  -- Do not schedule or reassign a held job, even via legacy admin RPCs.
  if tg_op='UPDATE' and old.status='kiv' and new.status='kiv' then
    if old.assigned_to is distinct from new.assigned_to
        or old.scheduled_for is distinct from new.scheduled_for
        or old.work_state is distinct from new.work_state then
      raise exception 'Resume KIV before updating this job assignment or schedule.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_maintenance_job_kiv() from public,anon,authenticated;
create trigger guard_maintenance_job_kiv before insert or update of status,kiv_previous_status,kiv_started_at,kiv_note,assigned_to,scheduled_for,work_state
  on public.maintenance_jobs for each row execute function public.guard_maintenance_job_kiv();

create or replace function public.super_admin_update_maintenance_job(
 p_job uuid,p_status text,p_reason text,p_review_at timestamptz default null
)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare j public.maintenance_jobs%rowtype; updated public.maintenance_jobs%rowtype; note text;
begin
 if auth.uid() is null or not public.is_super_admin() then raise exception 'Super Admin access required.'; end if;
 note := trim(coalesce(p_reason,''));
 if length(note)<3 or length(note)>2000 then raise exception 'Reason must be 3–2000 characters.'; end if;
 if p_status is null or p_status not in ('assigned','in_progress','pending_material','under_monitoring','completed','cancelled','kiv','resume_kiv') then
   raise exception 'Invalid maintenance job status.';
 end if;
 if p_status='under_monitoring' and (p_review_at is null or (p_review_at at time zone 'Asia/Kuala_Lumpur')::date <= (now() at time zone 'Asia/Kuala_Lumpur')::date) then
   raise exception 'Choose a future monitoring review date.';
 end if;

 select * into j from public.maintenance_jobs where id=p_job for update;
 if not found then raise exception 'Maintenance job not found.'; end if;
 if j.status::text=p_status then raise exception 'This job already has the selected status.'; end if;

 -- A hold/resume does not alter the assignment, work, evidence, dates or notes.
 if p_status='kiv' then
   if j.status not in ('assigned','in_progress','pending_material','under_monitoring','waiting_checkout') then
     raise exception 'Only open maintenance jobs can be put on KIV.';
   end if;
   update public.maintenance_jobs set status='kiv', kiv_previous_status=j.status,
     kiv_started_at=now(), kiv_note=note where id=p_job returning * into updated;
 elsif p_status='resume_kiv' then
   if j.status<>'kiv' or j.kiv_previous_status is null then
     raise exception 'Only a held maintenance job can be resumed.';
   end if;
   update public.maintenance_jobs set status=j.kiv_previous_status,
     kiv_previous_status=null, kiv_started_at=null, kiv_note=null
     where id=p_job returning * into updated;
 else
   if j.status='kiv' then raise exception 'Resume KIV before changing this job status.'; end if;

 update public.maintenance_jobs
 set status=p_status::public.job_status,
     completed_at=case when p_status='completed' then now() else null end,
     started_at=case when p_status='in_progress' then coalesce(started_at,now()) else started_at end,
     monitoring_review_at=case when p_status='under_monitoring' then p_review_at else null end,
     monitoring_started_at=case when p_status='under_monitoring' then coalesce(monitoring_started_at,now()) else monitoring_started_at end,
     monitoring_note=case when p_status='under_monitoring' then note else monitoring_note end,
     pending_material_note=case when p_status='pending_material' then note else pending_material_note end,
     action_taken=case when p_status='completed' then concat_ws(E'\n',nullif(action_taken,''),'Super Admin completion: '||note) else action_taken end
 where id=p_job returning * into updated;

 if j.status='completed' and p_status<>'completed' and j.complaint_id is not null then
   update public.complaints set status='assigned',updated_at=now()
     where id=j.complaint_id and status='closed';
 end if;
 end if;

 insert into public.job_status_history(job_id,previous_status,new_status,note,changed_by)
 values(p_job,j.status,updated.status,'Super Admin: '||note,auth.uid());

 insert into public.super_admin_audit(actor_id,operation,entity_type,entity_id,previous_data,new_data,reason)
 values(auth.uid(),'update_status','maintenance_job',p_job,to_jsonb(j),to_jsonb(updated),note);

 return jsonb_build_object('job_no',j.job_no,'old_status',j.status,'new_status',updated.status);
end;
$$;
revoke all on function public.super_admin_update_maintenance_job(uuid,text,text,timestamptz) from public,anon;
grant execute on function public.super_admin_update_maintenance_job(uuid,text,text,timestamptz) to authenticated;

create or replace function public.super_admin_wait_for_checkout(p_job uuid, p_checkout_date date, p_reason text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare j public.maintenance_jobs%rowtype; updated public.maintenance_jobs%rowtype; note text;
begin
  if auth.uid() is null or not public.is_super_admin() then raise exception 'Super Admin access required.'; end if;
  note := trim(coalesce(p_reason,''));
  if length(note)<3 or length(note)>2000 then raise exception 'Reason must be 3–2000 characters.'; end if;
  if p_checkout_date is null then raise exception 'Choose the check-out date.'; end if;
  select * into j from public.maintenance_jobs where id=p_job for update;
  if not found then raise exception 'Maintenance job not found.'; end if;
  if j.status='kiv' then raise exception 'Resume KIV before changing this job status.'; end if;
  if j.status='cancelled' then raise exception 'Restore this cancelled job before scheduling check-out repairs.'; end if;

  update public.maintenance_jobs set status='waiting_checkout', checkout_date=p_checkout_date, checkout_note=note,
    completed_at=null, monitoring_review_at=null, scheduled_for=p_checkout_date
    where id=p_job returning * into updated;
  if j.status='completed' and j.complaint_id is not null then
    update public.complaints set status='assigned', updated_at=now() where id=j.complaint_id and status='closed';
  end if;
  insert into public.job_status_history(job_id,previous_status,new_status,note,changed_by)
    values(p_job,j.status,'waiting_checkout','Repair after check-out on '||to_char(p_checkout_date,'DD Mon YYYY')||'. Super Admin: '||note,auth.uid());
  insert into public.super_admin_audit(actor_id,operation,entity_type,entity_id,previous_data,new_data,reason)
    values(auth.uid(),'update_status','maintenance_job',p_job,to_jsonb(j),to_jsonb(updated),note);
  return jsonb_build_object('job_no',j.job_no,'old_status',j.status,'new_status','waiting_checkout','checkout_date',p_checkout_date);
end;
$$;
revoke all on function public.super_admin_wait_for_checkout(uuid,date,text) from public,anon;
grant execute on function public.super_admin_wait_for_checkout(uuid,date,text) to authenticated;

create or replace function public.mark_tenant_not_available(p_job_id uuid, p_remarks text default null)
returns table(appointment_id uuid, complaint_id uuid, appointment_date date, appointment_time time, attended_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appointment public.appointments%rowtype;
  v_now timestamptz := now();
begin
  perform 1 from public.profiles p
    join public.maintenance_jobs j on j.assigned_to = p.id
    where p.id = auth.uid() and p.role = 'maintenance_staff' and p.is_active
      and p.deleted_at is null
      and j.id = p_job_id and j.status not in ('completed', 'cancelled', 'kiv')
    for update of j;
  if not found then
    raise exception 'Job not found or not assigned to you';
  end if;

  select a.* into v_appointment
  from public.appointments a
  where a.job_id = p_job_id
    and a.status in ('pending_confirmation', 'confirmed')
  order by a.created_at desc
  limit 1 for update;

  if v_appointment.id is null then raise exception 'No actionable appointment found'; end if;

  update public.appointments a set
    status = 'no_show', attended_at = v_now, attended_by = auth.uid(),
    no_show_remarks = nullif(trim(p_remarks), '')
  where a.id = v_appointment.id;

  return query select v_appointment.id, v_appointment.complaint_id,
    v_appointment.appointment_date, v_appointment.appointment_time, v_now;
end;
$$;

revoke all on function public.mark_tenant_not_available(uuid,text) from public;
grant execute on function public.mark_tenant_not_available(uuid,text) to authenticated;

-- Keep the existing appointment and attendance record unchanged while its job
-- is held. Lock the same job row so a concurrent hold cannot race the change.
-- This applies only to held jobs; resume restores the ordinary appointment flow.
create function public.guard_appointment_job_kiv() returns trigger
language plpgsql security definer set search_path='' as $$
declare old_job uuid; new_job uuid; job_state public.job_status;
begin
  if tg_op<>'INSERT' then old_job := old.job_id; end if;
  if tg_op<>'DELETE' then new_job := new.job_id; end if;
  for job_state in select status from public.maintenance_jobs
      where id=old_job or id=new_job order by id for update loop
    if job_state='kiv' then raise exception 'Resume KIV before changing the appointment.'; end if;
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_appointment_job_kiv() from public,anon,authenticated;
create trigger guard_appointment_job_kiv before insert or update or delete
  on public.appointments for each row execute function public.guard_appointment_job_kiv();

notify pgrst, 'reload schema';
