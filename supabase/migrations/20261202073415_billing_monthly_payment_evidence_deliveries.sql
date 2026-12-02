-- One previous-month collection report per billing type, authorized by Kevin on 2 December 2026.
-- Preparation and delivery have independent durable records; existing receipts and approvals are untouched.
create table public.billing_payment_evidence_deliveries (
 id uuid primary key default gen_random_uuid(),
 kind text not null check (kind in ('rental','utility')),
 month date not null check (month>=date '2026-11-01' and extract(day from month)=1),
 requested_by uuid references public.profiles(id),
 requested_at timestamptz not null default now(),
 sender text not null default 'klgcr.noreply@gmail.com' check (sender='klgcr.noreply@gmail.com'),
 recipient text not null default 'account1@keanlenggroup.com' check (recipient='account1@keanlenggroup.com'),
 status text not null default 'pending' check (status in ('pending','sending','sent','uncertain')),
 attempts integer not null default 0 check (attempts>=0),
 lease_token uuid,
 lease_until timestamptz,
 next_attempt_at timestamptz not null default now(),
 attachments jsonb check (attachments is null or jsonb_typeof(attachments)='object'),
 sent_at timestamptz,
 last_error text,
 unique(kind,month),
 check ((status='sent' and sent_at is not null) or (status<>'sent' and sent_at is null)),
 check ((lease_token is null)=(lease_until is null)),
 check (status<>'sending' or lease_token is not null)
);
alter table public.billing_payment_evidence_deliveries enable row level security;
revoke all on public.billing_payment_evidence_deliveries from public,anon,authenticated;
grant select,insert,update on public.billing_payment_evidence_deliveries to service_role;
create index billing_payment_evidence_deliveries_due
 on public.billing_payment_evidence_deliveries(next_attempt_at,requested_at)
 where status in ('pending','sending','uncertain');

create function public.preserve_billing_payment_evidence_delivery() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.id is distinct from old.id or new.kind is distinct from old.kind or new.month is distinct from old.month or
    new.requested_by is distinct from old.requested_by or new.requested_at is distinct from old.requested_at or
    new.sender is distinct from old.sender or new.recipient is distinct from old.recipient then
  raise exception 'The original monthly payment delivery identity is immutable';
 end if;
 if old.attachments is not null and new.attachments is distinct from old.attachments then
  raise exception 'Prepared monthly payment attachments are immutable';
 end if;
 if old.status='sent' and new is distinct from old then raise exception 'Sent monthly payment history is immutable'; end if;
 return new;
end $$;
revoke all on function public.preserve_billing_payment_evidence_delivery() from public,anon,authenticated;
create trigger preserve_billing_payment_evidence_delivery before update on public.billing_payment_evidence_deliveries
 for each row execute function public.preserve_billing_payment_evidence_delivery();

create function public.queue_billing_payment_evidence_delivery(p_kind text,p_month date,p_actor uuid default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare delivery public.billing_payment_evidence_deliveries;
begin
 if p_kind is null or p_kind not in ('rental','utility') or p_month is null or
    p_month<date '2026-11-01' or extract(day from p_month)<>1 or
    p_month>=date_trunc('month',now() at time zone 'Asia/Kuala_Lumpur')::date then
  raise exception 'A completed billing payment month from November 2026 is required';
 end if;
 if p_actor is not null and not exists(select 1 from public.profiles
  where id=p_actor and role='admin' and is_active and deleted_at is null) then
  raise exception 'Active administrator permission required';
 end if;
 insert into public.billing_payment_evidence_deliveries(kind,month,requested_by)
 values(p_kind,p_month,p_actor) on conflict(kind,month) do nothing;
 select * into delivery from public.billing_payment_evidence_deliveries where kind=p_kind and month=p_month;
 return jsonb_build_object('id',delivery.id,'kind',delivery.kind,'month',delivery.month,'status',delivery.status,'sent_at',delivery.sent_at);
end $$;
revoke all on function public.queue_billing_payment_evidence_delivery(text,date,uuid) from public,anon,authenticated;
grant execute on function public.queue_billing_payment_evidence_delivery(text,date,uuid) to service_role;

create function public.claim_billing_payment_evidence_delivery(p_id uuid,p_lease uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare delivery public.billing_payment_evidence_deliveries;
begin
 if p_lease is null then raise exception 'Lease required'; end if;
 -- Uncertain deliveries use the same immutable gateway key and archived bytes.
 -- The gateway checks its saved acknowledgement and never blindly repeats a started send.
 update public.billing_payment_evidence_deliveries set status='sending',attempts=attempts+1,
  lease_token=p_lease,lease_until=now()+interval '10 minutes',last_error=null
 where id=p_id and next_attempt_at<=now() and
  (status in ('pending','uncertain') or (status='sending' and lease_until<now()))
 returning * into delivery;
 if delivery.id is null then return null; end if;
 return to_jsonb(delivery);
end $$;
revoke all on function public.claim_billing_payment_evidence_delivery(uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_billing_payment_evidence_delivery(uuid,uuid) to service_role;
