-- Supersedes arrival alerts for historical supplier backfill only.
-- Keep the same received-time cutoff as the supplier review policy.
-- SIGMA U1-26010471 is the explicitly retained pre-cutoff email.
-- No scope change for payment, Unifi, business reviews or original archive.
drop trigger supplier_mail_arrival_notice on public.supplier_emails;
create trigger supplier_mail_arrival_notice
after insert on public.supplier_emails
for each row when (
  new.received_at >= '2026-12-28T04:24:38.725413Z'::timestamptz
  or (new.company='sigma' and new.id='1a2baad1031b9435')
) execute function public.queue_incoming_mail_notice();

-- Dismiss historical arrival notices for all recipients, without changing
-- their original message read/acknowledgement audit or any document review.
update public.app_notifications n set read_at=clock_timestamp()
from public.incoming_mail_push_outbox o join public.supplier_emails e on e.id=o.source_id
where n.id=o.id and n.recipient_id=o.recipient_id
  and n.type='incoming_email' and n.read_at is null and o.source_kind='supplier'
  and e.received_at < '2026-12-28T04:24:38.725413Z'::timestamptz
  and not (e.company='sigma' and e.id='1a2baad1031b9435');

-- Stop only undelivered historical supplier retry events. Accepted pushes
-- cannot be recalled; retain their provider acceptance timestamps.
update public.incoming_mail_push_outbox o
set cancelled_at=clock_timestamp(),locked_until=null,claim_token=null,
    last_error='Historical supplier import: archive-only arrival reminder dismissed'
from public.supplier_emails e
where o.source_kind='supplier' and e.id=o.source_id
  and e.received_at < '2026-12-28T04:24:38.725413Z'::timestamptz
  and not (e.company='sigma' and e.id='1a2baad1031b9435')
  and o.push_accepted_at is null and o.cancelled_at is null;

-- Owner requested the one active SIGMA invoice be visible again to the two
-- permitted verifiers. Reopen the existing dashboard alert only, not a
-- push, not the original message acknowledgement, and not an approval.
-- Leave it closed if a genuine document review has already been initiated.
update public.app_notifications n
set read_at=null,title='SIGMA — Invoice U1-26010471',
    body='December elevator maintenance invoice. Awaiting Kevin or Fikri Verify, then James Approve.'
from public.incoming_mail_push_outbox o
join public.supplier_emails e on e.id=o.source_id
join public.profiles p on p.id=o.recipient_id
where n.id=o.id and n.recipient_id=o.recipient_id and n.type='incoming_email'
  and o.source_kind='supplier' and e.company='sigma' and e.id='1a2baad1031b9435'
  and p.username in ('kevinlee3335','fikri') and p.role::text='admin'
  and p.is_active and p.deleted_at is null
  and not exists (
    select 1 from public.compliance_cycle_documents c
    where c.source_message_id=e.id
  );
