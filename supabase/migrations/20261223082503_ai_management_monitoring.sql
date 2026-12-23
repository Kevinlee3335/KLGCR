-- Independent, service-only monitoring snapshots and advisory AI analysis.
-- No existing operational or financial records are changed by this migration.
create table public.ai_management_checks (
  slot timestamptz primary key,
  started_at timestamptz not null default now(),
  checked_at timestamptz,
  status text not null default 'running' check (status in ('running','complete','failed')),
  findings jsonb not null default '[]'::jsonb check (jsonb_typeof(findings)='array' and jsonb_array_length(findings)<=40 and octet_length(findings::text)<=48000),
  constraint ai_management_checks_completion check ((status='running' and checked_at is null) or (status<>'running' and checked_at is not null))
);
create index ai_management_checks_latest on public.ai_management_checks (checked_at desc) where checked_at is not null;
alter table public.ai_management_checks enable row level security;
revoke all on public.ai_management_checks from public, anon, authenticated;
grant select, insert, update on public.ai_management_checks to service_role;
-- Only the server-side scheduled worker writes. No user-facing unrestricted data grants.
create table public.ai_management_analyses (
  analysis_key text primary key check (length(analysis_key)<=50),
  check_slot timestamptz not null references public.ai_management_checks(slot),
  requested_at timestamptz not null default now(),
  analysis_at timestamptz,
  status text not null default 'running' check (status in ('running','ready','not-configured','budget-blocked','failed','not-run')),
  it_text text check (length(it_text)<=6000),
  manager_text text check (length(manager_text)<=6000),
  constraint ai_management_analyses_completion check ((status='running' and analysis_at is null) or (status<>'running' and analysis_at is not null))
);
create index ai_management_analyses_latest on public.ai_management_analyses(requested_at desc);
alter table public.ai_management_analyses enable row level security;
revoke all on public.ai_management_analyses from public, anon, authenticated;
grant select, insert, update on public.ai_management_analyses to service_role;
