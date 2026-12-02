-- Confirmed 2 December 2026: each block group stops being a follow-up independently.
-- Extend only the exact internal monthly routine record covered by all four checklists.
with target as (
  select id from public.compliance_records
  where title='Routine Fire Fighting Inspection for 4 Blocks' and record_type='servicing'
    and lower(btrim(frequency))='monthly' and required_evidence='{}'::text[]
)
insert into public.fire_safety_compliance_links(record_id,report_types,enabled,required_cd_catalog_version,review_note)
select id,array['fire-extinguisher','hose-reel','exit-sign','emergency-light'],true,2,
  'Confirmed 2 Dec 2026: AB and CD monthly checking tracked independently; external servicing is separate.'
from target where (select count(*) from target)=1
on conflict(record_id) do nothing;

-- Use persisted, immutable source completions for existing inspections too. Drafts
-- and the obsolete CD catalogue cannot satisfy equipment coverage. No cycles,
-- source records, repair work, or historic completion dates are changed here.
insert into public.fire_safety_compliance_checks
  (record_id,period,scope,inspection_date,catalog_version,completed_at,inspected_by,inspected_by_name)
select l.record_id,s.period,s.scope,s.inspection_date,s.catalog_version,s.completed_at,s.inspected_by,s.inspected_by_name
from public.fire_safety_compliance_links l
cross join lateral (
  select 'ab'::text scope,a.period,a.inspection_date,1 catalog_version,a.completed_at,a.inspected_by,a.inspected_by_name
  from public.ab_fire_safety_inspections a where a.completed_at is not null
  union all
  select 'cd',c.period,c.inspection_date,c.catalog_version,c.completed_at,c.inspected_by,c.inspected_by_name
  from public.flex_inspections c where c.completed_at is not null
) s
where s.scope=any(l.required_scopes) and to_char(s.inspection_date,'YYYY-MM')=s.period
  and s.inspected_by is not null and s.inspected_by_name is not null
on conflict(record_id,period,scope) do nothing;

-- One shared projection for dashboard counts and notification summaries.
create or replace function public.compliance_follow_up_items(p_today date) returns table (
  cycle_id uuid,record_id uuid,title text,record_type text,location text,
  due_date date,days_remaining integer,stage text
)
language sql stable security invoker set search_path='' as $$
  select c.id,r.id,
    r.title || case when s.scope is not null then ' — '||upper(s.scope) else '' end,
    r.record_type::text,case s.scope when 'ab' then 'Block A & B' when 'cd' then 'Block C & D' else r.location end,
    c.due_date,c.due_date-p_today,public.compliance_expiry_stage(c.due_date,p_today)
  from public.compliance_cycles c
  join public.compliance_records r on r.id=c.record_id
  left join public.fire_safety_compliance_links l on l.record_id=r.id and l.enabled
    and r.record_type='servicing' and lower(btrim(r.frequency))='monthly'
    and r.required_evidence='{}'::text[] and not c.requires_invoice
  left join lateral unnest(l.required_scopes) s(scope) on true
  where (current_user='service_role' or exists (select 1 from public.profiles a where a.id=(select auth.uid()) and a.role='admin' and a.is_active and a.deleted_at is null))
    and c.status='open' and c.due_date<=p_today+31
    and public.compliance_expiry_stage(c.due_date,p_today) is not null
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

create or replace function public.compliance_expiry_follow_ups() returns table (
  cycle_id uuid,record_id uuid,title text,record_type text,location text,
  due_date date,days_remaining integer,stage text
)
language sql stable security invoker set search_path='' as $$
  select i.* from public.compliance_follow_up_items((now() at time zone 'Asia/Kuala_Lumpur')::date) i
  where exists (select 1 from public.profiles p where p.id=(select auth.uid())
    and p.role='admin' and p.is_active and p.deleted_at is null)
  order by i.due_date,i.title,i.cycle_id;
$$;

create or replace function public.compliance_expiry_summary(p_today date) returns table (body text)
language sql stable security invoker set search_path = '' as $$
  with due as (
    select i.stage,i.days_remaining from public.compliance_follow_up_items(p_today) i
  ), counts as (
    select count(*) as total,
      count(*) filter (where days_remaining < 0) as overdue,
      count(*) filter (where days_remaining = 0) as due_today,
      count(*) filter (where days_remaining between 1 and 3) as due_soon,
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
      case when fifteen_days > 0 then fifteen_days || ' at 15 days' end,
      case when month_before > 0 then month_before || ' at one month' end
    ))
  from counts
  where total > 0;
$$;

revoke all on function public.compliance_expiry_summary(date) from public, anon, authenticated, service_role;
grant execute on function public.compliance_expiry_summary(date) to service_role;


create or replace function public.compliance_fire_safety_checking_status() returns table (
  record_id uuid,title text,period text,ab_checked_on date,cd_checked_on date,
  checked_on date,next_due_date date,link_enabled boolean,review_note text,completed_cycle_id uuid
)
language sql stable security invoker set search_path='' as $$
  select r.id,r.title,p.period,
    (select c.inspection_date from public.fire_safety_compliance_checks c where c.record_id=r.id and c.period=p.period and c.scope='ab'),
    (select c.inspection_date from public.fire_safety_compliance_checks c where c.record_id=r.id and c.period=p.period and c.scope='cd' and c.catalog_version>=l.required_cd_catalog_version),
    d.performed_on,r.next_due_date,l.enabled,l.review_note,d.cycle_id
  from public.fire_safety_compliance_links l
  join public.compliance_records r on r.id=l.record_id
  cross join lateral (select to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM') period) p
  left join public.fire_safety_compliance_completions d on d.record_id=r.id and d.period=p.period
  where p.period is not null and exists (select 1 from public.profiles a where a.id=(select auth.uid())
    and a.role='admin' and a.is_active and a.deleted_at is null)
  order by r.title;
$$;
revoke all on function public.compliance_fire_safety_checking_status() from public,anon,authenticated,service_role;
grant execute on function public.compliance_fire_safety_checking_status() to authenticated;
