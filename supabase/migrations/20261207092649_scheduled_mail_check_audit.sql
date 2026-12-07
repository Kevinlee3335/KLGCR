-- Only the authenticated cron path writes these records; manual sync is separate.
create table public.unifi_scheduled_mail_checks (
 id uuid primary key,
 started_at timestamptz not null default clock_timestamp(),
 finished_at timestamptz,
 state text not null default 'running' check(state in ('running','completed','needs_review','not_connected','failed')),
 imported integer not null default 0 check(imported>=0),
 needs_review integer not null default 0 check(needs_review>=0),
 receipts_imported integer not null default 0 check(receipts_imported>=0),
 receipt_errors integer not null default 0 check(receipt_errors>=0),
 receipt_remaining integer not null default 0 check(receipt_remaining>=0),
 provider_code text,
 last_error text,
 check((state='running')=(finished_at is null))
);
alter table public.unifi_scheduled_mail_checks enable row level security;
revoke all on public.unifi_scheduled_mail_checks from public,anon,authenticated;
grant select,insert,update on public.unifi_scheduled_mail_checks to service_role;
create unique index unifi_one_scheduled_mail_check on public.unifi_scheduled_mail_checks((true)) where state='running';
create index unifi_scheduled_mail_check_history on public.unifi_scheduled_mail_checks(started_at desc);

create function public.claim_unifi_scheduled_mail_check(p_id uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 if p_id is null then raise exception 'Run ID required'; end if;
 perform pg_catalog.pg_advisory_xact_lock(2612070926);
 update public.unifi_scheduled_mail_checks set state='failed',finished_at=clock_timestamp(),last_error='Previous scheduled mailbox check did not finish'
 where state='running' and started_at < clock_timestamp()-interval '4 minutes';
 if exists(select 1 from public.unifi_scheduled_mail_checks where state='running' or id=p_id) then return false; end if;
 insert into public.unifi_scheduled_mail_checks(id) values(p_id);
 return true;
end;
$$;
revoke all on function public.claim_unifi_scheduled_mail_check(uuid) from public,anon,authenticated;
grant execute on function public.claim_unifi_scheduled_mail_check(uuid) to service_role;
