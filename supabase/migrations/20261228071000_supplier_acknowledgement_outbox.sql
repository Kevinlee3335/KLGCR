-- One acknowledgement per original supplier message, whether an Admin clicks
-- Acknowledge or James approves its invoice. No historical backfill or send.
create table public.supplier_acknowledgement_outbox (
 message_id text primary key references public.supplier_emails(id),
 requested_by uuid not null references public.profiles(id),
 requested_at timestamptz not null default clock_timestamp(),
 reason text not null check(reason in ('acknowledge','invoice_approved')),
 status text not null default 'pending' check(status in ('pending','sending','sent','blocked','uncertain')),
 claim_token uuid,
 attempted_at timestamptz,
 gmail_message_id text,
 sent_at timestamptz,
 error text,
 check(status <> 'sent' or (gmail_message_id is not null and sent_at is not null))
);
alter table public.supplier_acknowledgement_outbox enable row level security;
revoke all on public.supplier_acknowledgement_outbox from public,anon,authenticated;
grant select on public.supplier_acknowledgement_outbox to authenticated;
grant all on public.supplier_acknowledgement_outbox to service_role;
create policy "active admin reads supplier reply status" on public.supplier_acknowledgement_outbox for select to authenticated
 using(exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role::text='admin' and p.is_active and p.deleted_at is null));
create index supplier_acknowledgement_pending_idx on public.supplier_acknowledgement_outbox(requested_at,message_id) where status='pending';

create function incoming_mail_private.queue_supplier_ack(p_id text,p_actor uuid,p_reason text)
returns void language sql security definer set search_path='' as $$
 insert into public.supplier_acknowledgement_outbox(message_id,requested_by,reason)
 select e.id,p_actor,p_reason
 from public.supplier_emails e where e.id=p_id
 and (e.received_at >= '2026-12-28T04:24:38.725413Z'::timestamptz or (e.company='sigma' and e.id='1a2baad1031b9435'))
 and exists(select 1 from public.profiles p where p.id=p_actor and p.role::text='admin' and p.is_active and p.deleted_at is null)
 on conflict(message_id) do nothing;
$$;
revoke all on function incoming_mail_private.queue_supplier_ack(text,uuid,text) from public,anon,authenticated;

-- Keep existing per-user arrival acknowledgement and audit handling as-is.
create function incoming_mail_private.acknowledge_and_queue_supplier_reply(p_source_kind text,p_source_id text)
returns uuid[] language plpgsql security definer set search_path='' as $$
declare v_ids uuid[];
begin
 v_ids:=incoming_mail_private.acknowledge_incoming_email(p_source_kind,p_source_id);
 if p_source_kind='supplier' then
  perform incoming_mail_private.queue_supplier_ack(p_source_id,auth.uid(),'acknowledge');
 end if;
 return v_ids;
end;
$$;
revoke all on function incoming_mail_private.acknowledge_and_queue_supplier_reply(text,text) from public,anon;
grant execute on function incoming_mail_private.acknowledge_and_queue_supplier_reply(text,text) to authenticated;
create or replace function public.acknowledge_incoming_email(p_source_kind text,p_source_id text)
returns uuid[] language sql security invoker set search_path='' as $$
 select incoming_mail_private.acknowledge_and_queue_supplier_reply(p_source_kind,p_source_id);
$$;
revoke all on function public.acknowledge_incoming_email(text,text) from public,anon;
grant execute on function public.acknowledge_incoming_email(text,text) to authenticated;

-- Queue on the transition itself, independent of the application process or
-- Joey's mail delivery. The same primary key deduplicates both paths.
create function public.queue_supplier_invoice_acknowledgement()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.review_stage='james' and new.review_stage='approved'
    and new.source='supplier_email' and new.source_message_id is not null
    and (new.kind='invoice' or (new.kind='supplier_document' and new.supplier_review_folder='Invoice'))
    and new.james_approved_by is not null and new.james_approved_at is not null
    and new.james_approved_by=public.compliance_review_recipient('james')
 then
  perform incoming_mail_private.queue_supplier_ack(new.source_message_id,new.james_approved_by,'invoice_approved');
 end if;
 return new;
end;
$$;
revoke all on function public.queue_supplier_invoice_acknowledgement() from public,anon,authenticated;
grant execute on function public.queue_supplier_invoice_acknowledgement() to service_role;
create trigger supplier_invoice_acknowledgement_after_approval
after update of review_stage on public.compliance_cycle_documents for each row execute function public.queue_supplier_invoice_acknowledgement();
