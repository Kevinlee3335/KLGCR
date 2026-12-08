-- Scheduled work overrides the reminder date, never the saved due date or completion.
-- A scheduled visit is overdue on its Malaysia calendar day if the cycle remains open.
create or replace function public.compliance_follow_up_items(p_today date) returns table (
  cycle_id uuid,record_id uuid,title text,record_type text,location text,
  due_date date,days_remaining integer,stage text
)
language sql stable security invoker set search_path='' as $$
  select c.id,r.id,
    r.title || case when s.scope is not null then ' — '||upper(s.scope) else '' end,
    r.record_type::text,case s.scope when 'ab' then 'Block A & B' when 'cd' then 'Block C & D' else r.location end,
    coalesce(c.scheduled_on,c.due_date),coalesce(c.scheduled_on,c.due_date)-p_today,
    case when c.scheduled_on is not null then
      case when c.scheduled_on<=p_today then 'scheduled_overdue' else 'scheduled' end
      else public.compliance_expiry_stage(c.due_date,p_today) end
  from public.compliance_cycles c
  join public.compliance_records r on r.id=c.record_id
  left join public.fire_safety_compliance_links l on l.record_id=r.id and l.enabled
    and r.record_type='servicing' and lower(btrim(r.frequency))='monthly'
    and r.required_evidence='{}'::text[] and not c.requires_invoice
  left join lateral unnest(l.required_scopes) s(scope) on true
  where (current_user='service_role' or exists (select 1 from public.profiles a where a.id=(select auth.uid()) and a.role='admin' and a.is_active and a.deleted_at is null))
    and c.status='open' and coalesce(c.scheduled_on,c.due_date)<=p_today+31
    and public.compliance_expiry_stage(coalesce(c.scheduled_on,c.due_date),p_today) is not null
    -- Completed groups stay clear for the rest of the month, even when the
    -- next month's due date is inside the ordinary early-reminder window.
    and (s.scope is null or date_trunc('month',c.due_date)<=date_trunc('month',p_today))
    and (s.scope is null or not exists (
      select 1 from public.fire_safety_compliance_checks k
      where k.record_id=r.id and k.scope=s.scope
        and k.period=to_char(greatest(c.due_date,p_today),'YYYY-MM')
        and (s.scope<>'cd' or k.catalog_version>=l.required_cd_catalog_version)
    ));
$$;
revoke all on function public.compliance_follow_up_items(date) from public,anon,authenticated,service_role;
grant execute on function public.compliance_follow_up_items(date) to authenticated,service_role;

create or replace function public.compliance_expiry_summary(p_today date) returns table (body text)
language sql stable security invoker set search_path = '' as $$
  with due as (
    select i.stage,i.days_remaining from public.compliance_follow_up_items(p_today) i
  ), counts as (
    select count(*) as total,
      count(*) filter (where days_remaining < 0 or stage = 'scheduled_overdue') as overdue,
      count(*) filter (where days_remaining = 0 and stage <> 'scheduled_overdue') as due_today,
      count(*) filter (where days_remaining between 1 and 3 and stage <> 'scheduled') as due_soon,
      count(*) filter (where stage = 'scheduled') as scheduled,
      count(*) filter (where stage = 'fifteen_days') as fifteen_days,
      count(*) filter (where stage = 'month_before') as month_before
    from due
    where stage is not null
  )
  select format('%s %s follow-up. %s.', total, case when total = 1 then 'record needs' else 'records need' end,
    concat_ws(', ',
      case when overdue > 0 then overdue || ' overdue' end,
      case when due_today > 0 then due_today || ' due today' end,
      case when due_soon > 0 then due_soon || ' due within 3 days' end,
      case when scheduled > 0 then scheduled || ' scheduled' end,
      case when fifteen_days > 0 then fifteen_days || ' at 15 days' end,
      case when month_before > 0 then month_before || ' at one month' end
    ))
  from counts
  where total > 0;
$$;

revoke all on function public.compliance_expiry_summary(date) from public, anon, authenticated, service_role;
grant execute on function public.compliance_expiry_summary(date) to service_role;


