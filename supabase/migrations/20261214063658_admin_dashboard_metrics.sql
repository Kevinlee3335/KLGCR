-- Use one request and one MVCC snapshot for the management dashboard cards.
-- p_date is the Malaysia day displayed by the page, including over a midnight render.
create function public.admin_dashboard_metrics(p_date date)
returns table (
  new_complaints bigint, kiv_complaints bigint, intake_today bigint,
  today_tasks bigint, completed_today bigint, completion_photos bigint,
  assigned bigint, in_progress bigint, pending_material bigint,
  under_monitoring bigint, completed bigint, waiting_checkout bigint,
  out_of_stock bigint, near_reorder bigint, today_appointments bigint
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
    select count(*) filter (where j.scheduled_for = p_date and j.status not in ('completed', 'cancelled')) as today_tasks,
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
            and a.status not in ('cancelled', 'no_show')) as today_appointments
  from complaint_counts cross join job_counts cross join stock_counts
  where (select public.is_management());
$$;

revoke all on function public.admin_dashboard_metrics(date) from public, anon, authenticated, service_role;
grant execute on function public.admin_dashboard_metrics(date) to authenticated;
