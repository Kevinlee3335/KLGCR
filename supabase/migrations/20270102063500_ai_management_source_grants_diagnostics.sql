-- AI Management backend only: actual PostgREST 42501 on the first formal run.
-- Grant SELECT on precisely the projected/filter columns; no table-wide grant,
-- no access expansion for anon/authenticated, no RLS or business row changes.
grant select (id,status,priority,work_state,monitoring_review_at,completed_at)
  on public.maintenance_jobs to service_role;
grant select (id,submitted_at,status,priority,block_id,room_no,category)
  on public.complaints to service_role;
grant select (id,value) on public.quotation_registry to service_role;
grant select (id,issued_at) on public.inventory_issue_history to service_role;

-- Existing private service-only analysis rows remain untouched: historical reasons
-- are unknown. New failed analyses retain a bounded code, never provider contents.
alter table public.ai_management_analyses
 add column diagnostic_code text
 check (diagnostic_code is null or diagnostic_code in (
   'PROVIDER_UNVERIFIED','RESPONSE_PARSE_FAILED','USAGE_UNVERIFIED','INVALID_ADVICE',
   'PROVIDER_TIMEOUT','PROVIDER_TRANSPORT_ERROR','SETTLEMENT_UNVERIFIED',
   'HTTP_503_UNAVAILABLE','NO_PROVIDER_DIAGNOSTIC'
 ) or diagnostic_code ~ '^HTTP_[1-5][0-9]{2}$');
