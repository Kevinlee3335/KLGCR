-- Explicit reviewed links only. Checklist completion is evidence of checking,
-- never evidence that an X has been repaired or an external certificate renewed.
create table public.fire_safety_compliance_links (
  record_id uuid primary key references public.compliance_records(id),
  report_types text[] not null,
  required_scopes text[] not null default array['ab','cd'],
  enabled boolean not null default false,
  required_cd_catalog_version integer not null default 1 check (required_cd_catalog_version > 0),
  review_note text,
  check (cardinality(required_scopes) > 0 and required_scopes <@ array['ab','cd']::text[]),
  check (array_position(required_scopes, null) is null),
  check (cardinality(report_types) > 0 and report_types <@ array['hose-reel','fire-extinguisher','exit-sign','emergency-light']::text[]),
  check (array_position(report_types, null) is null)
);

create table public.fire_safety_compliance_checks (
  record_id uuid not null references public.fire_safety_compliance_links(record_id),
  period text not null check (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  scope text not null check (scope in ('ab','cd')),
  inspection_date date not null,
  catalog_version integer not null default 1 check (catalog_version > 0),
  completed_at timestamptz not null,
  inspected_by uuid not null references public.profiles(id),
  inspected_by_name text not null,
  primary key (record_id,period,scope)
);

create table public.fire_safety_compliance_completions (
  record_id uuid not null references public.fire_safety_compliance_links(record_id),
  period text not null,
  cycle_id uuid not null unique references public.compliance_cycles(id),
  performed_on date not null,
  next_due_date date not null,
  completed_at timestamptz not null default now(),
  completed_by uuid not null references public.profiles(id),
  primary key (record_id,period)
);

alter table public.fire_safety_compliance_links enable row level security;
alter table public.fire_safety_compliance_checks enable row level security;
alter table public.fire_safety_compliance_completions enable row level security;
revoke all on public.fire_safety_compliance_links, public.fire_safety_compliance_checks,
  public.fire_safety_compliance_completions from public,anon,authenticated,service_role;
grant select on public.fire_safety_compliance_links, public.fire_safety_compliance_checks,
  public.fire_safety_compliance_completions to authenticated,service_role;
grant insert on public.fire_safety_compliance_checks, public.fire_safety_compliance_completions to service_role;

create policy fire_safety_compliance_links_admin_read on public.fire_safety_compliance_links for select to authenticated
  using (exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.deleted_at is null));
create policy fire_safety_compliance_checks_admin_read on public.fire_safety_compliance_checks for select to authenticated
  using (exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.deleted_at is null));
create policy fire_safety_compliance_completions_admin_read on public.fire_safety_compliance_completions for select to authenticated
  using (exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.deleted_at is null));

-- Resolve the exact reviewed internal record at migration time. Generated IDs
-- are environment-specific; zero or ambiguous matches are left for review.
with target as (
  select id from public.compliance_records where title='Emergency Exit Signage (KELUAR)' and record_type='servicing'
    and lower(btrim(frequency))='monthly' and required_evidence='{}'::text[]
)
insert into public.fire_safety_compliance_links(record_id,report_types,enabled,review_note)
select id,array['exit-sign'],true,'Monthly internal A-D checking. Both AB and CD must complete the same report month.'
from target where (select count(*) from target)=1;

-- Confirmed 30 Nov 2026: add the CD hose-reel checklist before settling this combined internal record.
with target as (
  select id from public.compliance_records where title='Fire Extinguisher & Hose Reel Room' and record_type='servicing'
    and lower(btrim(frequency))='monthly' and required_evidence='{}'::text[]
)
insert into public.fire_safety_compliance_links(record_id,report_types,enabled,required_cd_catalog_version,review_note)
select id,array['fire-extinguisher','hose-reel'],true,2,'Requires completed AB and expanded CD (including Hose Reel) checklists for the same report month.'
from target where (select count(*) from target)=1;

-- Existing CD records retain version 1. The expanded reader writes version 2 explicitly.
alter table public.flex_inspections add column catalog_version integer not null default 1 check (catalog_version > 0);

create function public.link_completed_fire_safety_checking() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  v_scope text := tg_argv[0];
  v_link public.fire_safety_compliance_links%rowtype;
  v_record public.compliance_records%rowtype;
  v_cycle public.compliance_cycles%rowtype;
  v_performed_on date;
  v_period_start date;
  v_period_end date;
  v_next_start date;
  v_next_due date;
  v_notes text;
  v_catalog_version integer;
begin
  if new.completed_at is null then return new; end if;
  if tg_op='UPDATE' and old.completed_at is not null then return new; end if;
  if not exists (select 1 from public.profiles p where p.id=new.inspected_by
      and p.role in ('admin','maintenance_staff') and p.is_active and p.deleted_at is null)
    or new.updated_by is distinct from new.inspected_by then
    raise exception 'Active inspection staff account required';
  end if;
  if new.inspection_date > (now() at time zone 'Asia/Kuala_Lumpur')::date
    or new.period > to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM') then
    raise exception 'The inspection date or month is in the future';
  end if;
  if to_char(new.inspection_date,'YYYY-MM')<>new.period then
    raise exception 'Choose an inspection date within the report month';
  end if;
  -- Serializes simultaneous AB/CD completions, including their dependent cycle writes.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fire-safety-compliance:'||new.period,0));
  v_catalog_version := coalesce((to_jsonb(new)->>'catalog_version')::integer,1);
  v_period_start := (new.period||'-01')::date;
  v_period_end := (v_period_start+interval '1 month - 1 day')::date;
  for v_link in select * from public.fire_safety_compliance_links
    where v_scope=any(required_scopes) order by record_id
  loop
    select * into v_record from public.compliance_records where id=v_link.record_id for update;
    insert into public.fire_safety_compliance_checks(record_id,period,scope,inspection_date,catalog_version,completed_at,inspected_by,inspected_by_name)
      values(v_link.record_id,new.period,v_scope,new.inspection_date,v_catalog_version,new.completed_at,new.inspected_by,new.inspected_by_name)
      on conflict(record_id,period,scope) do nothing;
    if not v_link.enabled then continue; end if;
    if exists (select 1 from unnest(v_link.required_scopes) s(scope) where not exists (
      select 1 from public.fire_safety_compliance_checks c where c.record_id=v_link.record_id and c.period=new.period and c.scope=s.scope
        and (c.scope<>'cd' or c.catalog_version>=v_link.required_cd_catalog_version)
    )) then continue; end if;
    -- Historical backfills cannot settle a later cycle or replace newer checking.
    if exists (select 1 from public.fire_safety_compliance_checks c where c.record_id=v_link.record_id and c.period>new.period)
      or exists (select 1 from public.fire_safety_compliance_completions d where d.record_id=v_link.record_id and d.period>=new.period)
      then continue; end if;
    select max(c.inspection_date) into v_performed_on from public.fire_safety_compliance_checks c
      where c.record_id=v_link.record_id and c.period=new.period and c.scope=any(v_link.required_scopes);
    select * into v_cycle from public.compliance_cycles where record_id=v_link.record_id and status='open' for update;
    if not found or v_cycle.due_date is null or v_cycle.due_date>v_period_end then continue; end if;
    -- Preserve supplier evidence, invoices, changed schedules and later recorded progress.
    if v_record.record_type is distinct from 'servicing' or lower(btrim(v_record.frequency)) is distinct from 'monthly'
      or v_record.required_evidence is distinct from '{}'::text[] or v_cycle.requires_invoice
      or v_record.last_completed_date>v_performed_on or v_cycle.performed_on>v_performed_on then continue; end if;
    v_next_start := (greatest(v_period_start,date_trunc('month',v_performed_on)::date)+interval '1 month')::date;
    v_next_due := least(v_next_start+(extract(day from v_cycle.due_date)::integer-1),
      (v_next_start+interval '1 month - 1 day')::date);
    v_notes := concat_ws(E'\n',nullif(v_cycle.notes,''),
      'Checking completed from the linked '||new.period||' fire safety checklists (Block A & B and Block C & D). Findings marked X remain separate repair work.');
    update public.compliance_cycles set status='completed',performed_on=v_performed_on,completed_at=now(),completed_by=new.inspected_by,
      next_due_date=v_next_due,next_effective_date=null,required_evidence='{}',notes=v_notes where id=v_cycle.id;
    insert into public.compliance_cycles(record_id,original_due_date,due_date)
      values(v_link.record_id,v_next_due,v_next_due);
    update public.compliance_records set status='active',last_completed_date=v_performed_on,next_due_date=v_next_due,updated_at=now()
      where id=v_link.record_id;
    insert into public.fire_safety_compliance_completions(record_id,period,cycle_id,performed_on,next_due_date,completed_by)
      values(v_link.record_id,new.period,v_cycle.id,v_performed_on,v_next_due,new.inspected_by);
  end loop;
  return new;
end;
$$;
revoke all on function public.link_completed_fire_safety_checking() from public,anon,authenticated,service_role;

create trigger sync_ab_fire_safety_compliance after insert or update on public.ab_fire_safety_inspections
  for each row execute function public.link_completed_fire_safety_checking('ab');
create trigger sync_cd_fire_safety_compliance after insert or update on public.flex_inspections
  for each row execute function public.link_completed_fire_safety_checking('cd');

-- Read-only projection of post-release source completions. No historical completion is invented.
create function public.compliance_fire_safety_checking_status() returns table (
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
  cross join lateral (select max(c.period) period from public.fire_safety_compliance_checks c where c.record_id=r.id) p
  left join public.fire_safety_compliance_completions d on d.record_id=r.id and d.period=p.period
  where p.period is not null and exists (select 1 from public.profiles a where a.id=(select auth.uid())
    and a.role='admin' and a.is_active and a.deleted_at is null)
  order by r.title;
$$;
revoke all on function public.compliance_fire_safety_checking_status() from public,anon,authenticated,service_role;
grant execute on function public.compliance_fire_safety_checking_status() to authenticated;
