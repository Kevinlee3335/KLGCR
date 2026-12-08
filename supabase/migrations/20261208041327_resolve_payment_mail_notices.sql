-- Completing payment review also handles its arrival alert for every recipient.
-- Preserve notification history and all finance/source records.
create function public.resolve_payment_mail_notices() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.status not in ('verified','rejected','ignored') then return new; end if;
  update public.app_notifications set read_at=clock_timestamp()
    where type='incoming_email' and entity_id=new.id and read_at is null
      and href='/admin/payment-verification?id='||new.id::text;
  update public.incoming_mail_push_outbox
    set cancelled_at=clock_timestamp(),locked_until=null,claim_token=null,
      last_error='Payment email review completed'
    where source_kind='payment' and source_id=new.id::text
      and push_accepted_at is null and cancelled_at is null;
  return new;
end;
$$;
revoke all on function public.resolve_payment_mail_notices() from public,anon,authenticated;
grant execute on function public.resolve_payment_mail_notices() to service_role;
create trigger payment_mail_review_resolves_notice after update of status on public.payment_mail_messages
  for each row execute function public.resolve_payment_mail_notices();

-- Repair already-handled arrivals without replaying Verify or issuing Receipts.
update public.app_notifications n set read_at=clock_timestamp()
from public.payment_mail_messages m
where m.status in ('verified','rejected','ignored') and n.type='incoming_email'
  and n.entity_id=m.id and n.href='/admin/payment-verification?id='||m.id::text
  and n.read_at is null;
update public.incoming_mail_push_outbox o
set cancelled_at=clock_timestamp(),locked_until=null,claim_token=null,
  last_error='Payment email review completed'
from public.payment_mail_messages m
where m.status in ('verified','rejected','ignored') and o.source_kind='payment'
  and o.source_id=m.id::text and o.push_accepted_at is null and o.cancelled_at is null;
