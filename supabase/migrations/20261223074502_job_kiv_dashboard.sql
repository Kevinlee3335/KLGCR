-- KIV job counts are separate from the existing complaint intake hold state.
-- Recreate only the aggregate signature to append its new field; existing columns and RLS/grants are preserved.
-- Use one request and one MVCC snapshot for the management dashboard cards.
-- p_date is the Malaysia day displayed by the page, including over a midnight render.
drop function public.admin_dashboard_metrics(date);
create function public.admin_dashboard_metrics(p_date date)
returns table (
  new_complaints bigint, kiv_complaints bigint, intake_today bigint,
  today_tasks bigint, completed_today bigint, completion_photos bigint,
  assigned bigint, in_progress bigint, pending_material bigint,
  under_monitoring bigint, completed bigint, waiting_checkout bigint,
  out_of_stock bigint, near_reorder bigint, today_appointments bigint, kiv_jobs bigint
)
language sql stable security invoker set search_path = ''
as $$
  with day_bounds as (
    select p_date::timestamp at time zone 'Asia/Kuala_Lumpur' as starts_at,
           (p_date + 1)::timestamp at time zone 'Asia/Kuala_Lumpur' as ends_at
  ), complaint_counts as (
    select count(*) filter (where c.status = 'new') as new_complaints,
           count(*) filter (where c.status = 'kiv') as kiv_complaints,
           -- Match complaint_intake_summary('ALL') even for completed or rejected reports.
           count(*) filter (where b.id is not null and c.submitted_at >= d.starts_at
                            and c.submitted_at < d.ends_at) as intake_today
    from public.complaints c
    left join public.blocks b on b.id = c.block_id
    cross join day_bounds d
  ), job_counts as (
    select count(*) filter (where j.scheduled_for = p_date and j.status not in ('completed', 'cancelled', 'kiv')) as today_tasks,
           count(*) filter (where j.status = 'completed' and j.completed_at >= d.starts_at
                            and j.completed_at < d.ends_at) as completed_today,
           count(*) filter (where j.status = 'completed' and j.completed_at >= timestamptz '2026-09-27 00:00:00+08') as completion_photos,
           count(*) filter (where j.status = 'assigned') as assigned,
           count(*) filter (where j.status = 'in_progress') as in_progress,
           count(*) filter (where j.status = 'pending_material') as pending_material,
           count(*) filter (where j.status = 'under_monitoring') as under_monitoring,
           count(*) filter (where j.status = 'completed') as completed,
           count(*) filter (where j.status = 'waiting_checkout') as waiting_checkout
    from public.maintenance_jobs j cross join day_bounds d
  ), stock_counts as (
    select count(*) filter (where i.balance_qty <= 0) as out_of_stock,
           count(*) filter (where i.balance_qty > 0 and i.balance_qty <= i.reorder_level) as near_reorder
    from public.inventory_items i
    where i.is_active
  )
  select complaint_counts.*, job_counts.*, stock_counts.*,
         (select count(*) from public.appointments a where a.appointment_date = p_date
            and a.status not in ('cancelled', 'no_show')) as today_appointments,
         (select count(*) from public.maintenance_jobs where status = 'kiv') as kiv_jobs
  from complaint_counts cross join job_counts cross join stock_counts
  where (select public.is_management());
$$;

revoke all on function public.admin_dashboard_metrics(date) from public, anon, authenticated, service_role;
grant execute on function public.admin_dashboard_metrics(date) to authenticated;

create or replace function public.admin_dashboard_counts()
returns table(new_complaints bigint,today_tasks bigint,completed_today bigint,outstanding bigint)
language sql stable set search_path='public'
as $$
  select
    (select count(*) from public.complaints where status='new')::bigint,
    (select count(*) from public.maintenance_jobs where scheduled_for=(now() at time zone 'Asia/Kuala_Lumpur')::date and status not in ('completed','cancelled','kiv'))::bigint,
    (select count(*) from public.maintenance_jobs where status='completed' and (completed_at at time zone 'Asia/Kuala_Lumpur')::date=(now() at time zone 'Asia/Kuala_Lumpur')::date)::bigint,
    (select count(*) from public.maintenance_jobs where status in ('assigned','in_progress','pending_material','under_monitoring','waiting_checkout','kiv'))::bigint;
$$;

create or replace function public.complaint_intake_summary(p_date date, p_group text default 'ALL')
returns jsonb language sql stable security invoker set search_path = ''
as $summary$
with intake as (
  select c.id,c.status::text as complaint_status,c.assigned_at,
    exists(select 1 from public.maintenance_jobs j where j.complaint_id=c.id) as dispatched,
    exists(select 1 from public.maintenance_jobs j where j.complaint_id=c.id and j.status='kiv') as has_kiv_job,
    (select j.status::text from public.maintenance_jobs j where j.complaint_id=c.id and j.status not in ('kiv','completed','cancelled')
     order by j.assigned_at desc,j.id desc limit 1) as other_active_job,
    (select j.status::text from public.maintenance_jobs j where j.complaint_id=c.id
     order by j.assigned_at desc,j.id desc limit 1) as job_status
  from public.complaints c join public.blocks b on b.id=c.block_id
  where c.submitted_at >= (p_date::timestamp at time zone 'Asia/Kuala_Lumpur')
    and c.submitted_at < ((p_date+1)::timestamp at time zone 'Asia/Kuala_Lumpur')
    and (p_group='ALL' or (p_group='AB' and b.code in ('A','B')) or (p_group='CD' and b.code in ('C','D')))
), classified as (
 select *,case
   when complaint_status='rejected' then 'rejected'
   when complaint_status='kiv' then 'kiv'
   when has_kiv_job and other_active_job is null then 'kiv'
   when has_kiv_job then case when other_active_job='waiting_checkout' then 'assigned' else other_active_job end
   when job_status='completed' or (job_status is null and complaint_status='closed') then 'completed'
   when job_status in ('assigned','in_progress','pending_material','under_monitoring','cancelled') then job_status
   else 'unassigned' end as bucket
 from intake
)
select jsonb_build_object('date',p_date,'total',count(*),
 'dispatched',count(*) filter(where dispatched or assigned_at is not null),
 'unassigned',count(*) filter(where bucket='unassigned'),
 'assigned',count(*) filter(where bucket='assigned'),
 'in_progress',count(*) filter(where bucket='in_progress'),
 'completed',count(*) filter(where bucket='completed'),
 'under_monitoring',count(*) filter(where bucket='under_monitoring'),
 'pending_material',count(*) filter(where bucket='pending_material'),
 'kiv',count(*) filter(where bucket='kiv'),
 'rejected',count(*) filter(where bucket='rejected'),
 'cancelled',count(*) filter(where bucket='cancelled')) from classified
$summary$;
revoke all on function public.complaint_intake_summary(date,text) from public,anon;
grant execute on function public.complaint_intake_summary(date,text) to authenticated;


notify pgrst, 'reload schema';
