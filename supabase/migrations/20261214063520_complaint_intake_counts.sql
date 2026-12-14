-- Compute the five intake cards in one scan under the caller's existing row policies.
create function public.complaint_intake_counts(p_day date)
returns jsonb
language sql stable strict security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'new', count(*) filter (where c.status = 'new'),
    'under_review', count(*) filter (where c.status = 'under_review'),
    'kiv', count(*) filter (where c.status = 'kiv'),
    'assigned_today', count(*) filter (
      where c.status = 'assigned'
        and c.assigned_at >= (p_day::timestamp at time zone 'Asia/Kuala_Lumpur')
        and c.assigned_at < ((p_day + 1)::timestamp at time zone 'Asia/Kuala_Lumpur')
    ),
    'urgent', count(*) filter (where c.priority = 'urgent' and c.status not in ('rejected', 'closed'))
  )
  from public.complaints c
  having (select public.is_management());
$$;

revoke all on function public.complaint_intake_counts(date) from public, anon, authenticated, service_role;
grant execute on function public.complaint_intake_counts(date) to authenticated;
