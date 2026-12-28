-- Supplier arrival alerts are shared operational follow-up. Complete them
-- only when every archived PDF in this exact original email has a genuinely
-- approved and sent signed delivery, plus the automatic acknowledgement for
-- invoices. Ordinary manual acknowledgement remains per recipient.
create function public.resolve_completed_supplier_mail_notices(p_message_id text)
returns void language plpgsql security invoker set search_path='' as $$
declare v_at timestamptz;
begin
  if p_message_id is null then return; end if;
  -- Serialize the finance and acknowledgement callbacks for the same message;
  -- the later callback sees the earlier committed delivery.
  perform pg_advisory_xact_lock(hashtextextended('supplier-arrival-complete:'||p_message_id,0));
  if not exists (
    select 1 from public.supplier_mail_attachments a
    where a.message_id=p_message_id
  ) then return; end if;
  -- Do not dismiss a mixed message with an unprocessed, failed, or unapproved
  -- PDF. The review must belong to the exact attachment AND original message.
  if exists (
    select 1 from public.supplier_mail_attachments a
    where a.message_id=p_message_id
      and (a.issue is not null or a.document_id is null or not exists (
        select 1
        from public.compliance_cycle_documents c
        join public.compliance_document_delivery d on d.document_id=c.id
        join public.compliance_document_delivery_history h on h.document_id=c.id
          and h.delivery_kind='signed' and h.attachment_sha256=d.attachment_sha256
          and h.recipient=d.recipient and h.sent_at=d.sent_at
        where c.source='supplier_email' and c.source_message_id=p_message_id
          and c.supplier_document_id=a.document_id
          and c.kind in ('quotation','invoice','supplier_document')
          and c.review_stage='approved' and c.james_approved_by=public.compliance_review_recipient('james')
          and c.james_approved_at is not null and d.status='sent' and d.sent_at is not null
          and (
            not (c.kind='invoice' or (c.kind='supplier_document' and c.supplier_review_folder='Invoice'))
            or (d.recipient='account1@keanlenggroup.com' and exists (
              select 1 from public.supplier_acknowledgement_outbox r
              where r.message_id=p_message_id and r.status='sent' and r.sent_at is not null
                and r.gmail_message_id is not null
            ))
          )
      ))
  ) or exists (
    select 1 from public.compliance_cycle_documents c
    where c.source='supplier_email' and c.source_message_id=p_message_id
      and c.review_stage not in ('approved','verified','filed')
  ) then return; end if;

  v_at:=clock_timestamp();
  -- Preserve earlier read timestamps, historical push acceptance, recipient
  -- audit, original email/file/read records, business reviews and all deliveries.
  update public.app_notifications n set read_at=v_at
  from public.incoming_mail_push_outbox o
  where n.id=o.id and n.recipient_id=o.recipient_id and n.type='incoming_email'
    and n.read_at is null and o.source_kind='supplier' and o.source_id=p_message_id;
  update public.incoming_mail_push_outbox o
  set cancelled_at=v_at,locked_until=null,claim_token=null,
    last_error='Supplier document review and required email delivery completed'
  where o.source_kind='supplier' and o.source_id=p_message_id
    and o.push_accepted_at is null and o.cancelled_at is null;
end;
$$;
revoke all on function public.resolve_completed_supplier_mail_notices(text) from public,anon,authenticated;
grant execute on function public.resolve_completed_supplier_mail_notices(text) to service_role;

create function public.resolve_supplier_notice_after_delivery()
returns trigger language plpgsql security invoker set search_path='' as $$
declare v_source text;
begin
  if new.status='sent' then
    select c.source_message_id into v_source
    from public.compliance_cycle_documents c
    where c.id=new.document_id and c.source='supplier_email';
    perform public.resolve_completed_supplier_mail_notices(v_source);
  end if;
  return new;
end;
$$;
revoke all on function public.resolve_supplier_notice_after_delivery() from public,anon,authenticated;
grant execute on function public.resolve_supplier_notice_after_delivery() to service_role;
create trigger supplier_notice_after_signed_delivery
after insert or update of status on public.compliance_document_delivery
for each row execute function public.resolve_supplier_notice_after_delivery();

create function public.resolve_supplier_notice_after_acknowledgement()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.status='sent' then
    perform public.resolve_completed_supplier_mail_notices(new.message_id);
  end if;
  return new;
end;
$$;
revoke all on function public.resolve_supplier_notice_after_acknowledgement() from public,anon,authenticated;
grant execute on function public.resolve_supplier_notice_after_acknowledgement() to service_role;
create trigger supplier_notice_after_acknowledgement_delivery
after insert or update of status on public.supplier_acknowledgement_outbox
for each row execute function public.resolve_supplier_notice_after_acknowledgement();

-- Repair only already-completed arrival reminders. No replay of any approval,
-- acknowledgement, or delivery, and no change to supplier_email_reads.
do $$
declare v_source text;
begin
  for v_source in
    select distinct o.source_id
    from public.incoming_mail_push_outbox o
    join public.app_notifications n on n.id=o.id and n.recipient_id=o.recipient_id
    where o.source_kind='supplier' and n.type='incoming_email'
      and (n.read_at is null or (o.push_accepted_at is null and o.cancelled_at is null))
    order by o.source_id
  loop
    perform public.resolve_completed_supplier_mail_notices(v_source);
  end loop;
end;
$$;
