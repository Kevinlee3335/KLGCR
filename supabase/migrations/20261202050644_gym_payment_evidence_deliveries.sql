-- Supplemental delivery is queued only by an explicit named-reviewer action.
-- The original approval, original sent_at, receipts and existing mail history stay intact.
create table public.gym_payment_evidence_deliveries (
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null unique references public.gym_monthly_approvals(id),
 requested_by uuid not null references public.profiles(id), requested_at timestamptz not null default now(),
 original_sent_at timestamptz not null, report_snapshot jsonb not null,
 status text not null default 'pending' check(status in ('pending','sending','sent','uncertain')),
 attempts integer not null default 0 check(attempts>=0), lease_token uuid, lease_until timestamptz,
 attachments jsonb, sent_at timestamptz, last_error text,
 check ((status='sent' and sent_at is not null) or (status<>'sent' and sent_at is null)),
 check (attachments is null or (jsonb_typeof(attachments)='array' and jsonb_array_length(attachments)=2))
);
alter table public.gym_payment_evidence_deliveries enable row level security;
revoke all on public.gym_payment_evidence_deliveries from public,anon,authenticated;
grant select,insert,update on public.gym_payment_evidence_deliveries to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('gym-payment-evidence','gym-payment-evidence',false,12582912,array['application/pdf'])
on conflict(id) do nothing;

create function public.preserve_gym_payment_evidence_delivery() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.report_id is distinct from old.report_id or new.requested_by is distinct from old.requested_by or
    new.requested_at is distinct from old.requested_at or new.original_sent_at is distinct from old.original_sent_at or
    new.report_snapshot is distinct from old.report_snapshot or new.id is distinct from old.id then
  raise exception 'The original supplemental delivery snapshot is immutable';
 end if;
 if old.attachments is not null and new.attachments is distinct from old.attachments then
  raise exception 'Prepared delivery attachments are immutable';
 end if;
 if old.status='sent' and new is distinct from old then raise exception 'Sent delivery history is immutable'; end if;
 return new;
end $$;
revoke all on function public.preserve_gym_payment_evidence_delivery() from public,anon,authenticated;
create trigger preserve_gym_payment_evidence_delivery before update on public.gym_payment_evidence_deliveries
for each row execute function public.preserve_gym_payment_evidence_delivery();

create function public.queue_gym_payment_evidence_delivery(p_report uuid,p_actor uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare report public.gym_monthly_approvals; delivery public.gym_payment_evidence_deliveries;
begin
 if p_actor not in ('a21286a7-56fd-48e4-9571-ffeacf825692'::uuid,'7a40e00f-2e95-4c27-83d9-0f7dba788b77'::uuid,'eeab5f04-30c3-42bd-a095-58e56c814358'::uuid)
  or not exists(select 1 from public.profiles where id=p_actor and role='admin' and is_active and deleted_at is null) then
  raise exception 'Named active reviewer permission required';
 end if;
 select * into report from public.gym_monthly_approvals where id=p_report for share;
 if report.id is null or report.kind<>'payments' or report.approved_at is null or
  report.approver is distinct from 'eeab5f04-30c3-42bd-a095-58e56c814358'::uuid or report.signature is null or
  report.sent_at is null or jsonb_typeof(report.snapshot)<>'array' then
  raise exception 'An originally sent James-approved payment report is required';
 end if;
 insert into public.gym_payment_evidence_deliveries(report_id,requested_by,original_sent_at,report_snapshot)
 values(report.id,p_actor,report.sent_at,jsonb_build_object('kind',report.kind,'month',report.month,'snapshot',report.snapshot,
  'approved_at',report.approved_at,'approver',report.approver,'signature',report.signature,'verifications',coalesce(to_jsonb(report)->'verifications','[]'::jsonb)))
 on conflict(report_id) do nothing;
 select * into delivery from public.gym_payment_evidence_deliveries where report_id=p_report;
 return jsonb_build_object('id',delivery.id,'status',delivery.status,'sent_at',delivery.sent_at);
end $$;
revoke all on function public.queue_gym_payment_evidence_delivery(uuid,uuid) from public,anon,authenticated;
grant execute on function public.queue_gym_payment_evidence_delivery(uuid,uuid) to service_role;

create function public.claim_gym_payment_evidence_delivery(p_id uuid,p_lease uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare delivery public.gym_payment_evidence_deliveries;
begin
 if p_lease is null then raise exception 'Lease required'; end if;
 update public.gym_payment_evidence_deliveries set status='sending',attempts=attempts+1,
  lease_token=p_lease,lease_until=now()+interval '10 minutes',last_error=null
 where id=p_id and (status='pending' or (status='sending' and lease_until<now())) returning * into delivery;
 if delivery.id is null then return null; end if;
 return to_jsonb(delivery);
end $$;
revoke all on function public.claim_gym_payment_evidence_delivery(uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_gym_payment_evidence_delivery(uuid,uuid) to service_role;
