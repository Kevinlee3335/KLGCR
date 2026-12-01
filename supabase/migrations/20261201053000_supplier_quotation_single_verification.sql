-- Supplier quotation review is independent of a certificate/service cycle.
-- All other document policies, roles and signature requirements are retained.
alter table public.compliance_cycle_documents
  alter column cycle_id drop not null,
  drop constraint compliance_document_fikri_signature_check,
  drop constraint compliance_document_kevin_signature_check,
  add constraint compliance_document_cycle_scope check (
    cycle_id is not null or (kind = 'quotation' and source = 'supplier_email')
  ),
  add constraint compliance_document_fikri_signature_check check (
    (fikri_verified_at is null) = (fikri_verified_by is null)
    and ((kind = 'quotation' and source = 'supplier_email')
      or (fikri_verified_at is not null) = (review_stage in ('kevin','james','verified','approved')))
  ),
  add constraint compliance_document_kevin_signature_check check (
    (kevin_verified_at is null) = (kevin_verified_by is null)
    and ((kind = 'quotation' and source = 'supplier_email')
      or (kevin_verified_at is not null) = (review_stage in ('fikri','james','verified','approved')))
  ),
  add constraint supplier_quotation_one_verifier check (
    kind <> 'quotation' or source <> 'supplier_email'
    or ((review_stage = 'verification' and fikri_verified_at is null and kevin_verified_at is null)
      or (review_stage in ('fikri','kevin','james','approved')
        and (fikri_verified_at is not null or kevin_verified_at is not null)))
  );
create unique index supplier_quotation_standalone_once
  on public.compliance_cycle_documents(supplier_document_id)
  where cycle_id is null;

-- The existing bell/phone outbox also carries standalone quotation approvals.
create or replace function public.queue_compliance_review_push()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare record_id uuid; record_title text; company text;
begin
  if cardinality(public.document_review_pending_recipients(new.review_stage)) = 0 then return new; end if;
  if new.cycle_id is null then
    if new.review_stage = 'verification' then return new; end if;
    select d.company into company from public.supplier_mail_documents d where d.id = new.supplier_document_id;
    perform public.queue_pending_document_review('compliance', new.id, new.review_stage,
      'Supplier quotation requires your ', new.file_name,
      '/documents/suppliers/' || company || '/emails/' || new.source_message_id || '#quotation-' || new.supplier_document_id::text);
  else
    select r.id, concat_ws(' · ', r.title, nullif(r.location, '')) into record_id, record_title
    from public.compliance_cycles c join public.compliance_records r on r.id = c.record_id where c.id = new.cycle_id;
    perform public.queue_pending_document_review('compliance', new.id, new.review_stage, 'Supplier document requires your ',
      record_title || ' · ' || new.file_name,
      '/admin/cert-servicing/records/' || record_id::text || '?focusCycle=' || new.cycle_id::text || '#document-' || new.id::text);
  end if;
  return new;
end;
$$;
create or replace function public.advance_compliance_document_review(p_actor_id uuid, p_document_id uuid, p_expected_stage text)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  doc public.compliance_cycle_documents%rowtype;
  next_stage text;
begin
  if public.compliance_admin_username(p_actor_id) is null
    or public.compliance_review_recipient(p_expected_stage) is distinct from p_actor_id
  then raise exception 'This document is awaiting another reviewer'; end if;

  select * into doc from public.compliance_cycle_documents where id = p_document_id for update;
  if not found then raise exception 'Compliance document not found'; end if;
  if p_expected_stage = 'james' and doc.review_stage = 'james' then
    next_stage := 'approved';
  elsif p_expected_stage in ('fikri', 'kevin') and doc.review_stage in ('verification', 'fikri', 'kevin') then
    if doc.review_stage not in ('verification', p_expected_stage) then return doc.review_stage; end if;
    next_stage := case
      when doc.kind = 'quotation' and doc.source = 'supplier_email' then 'james'
      when doc.review_stage <> 'verification' then case when doc.kind = 'service_report' then 'verified' else 'james' end
      when p_expected_stage = 'fikri' then 'kevin'
      else 'fikri'
    end;
  else
    raise exception 'Review stage has changed';
  end if;

  update public.compliance_cycle_documents set
    review_stage = next_stage,
    fikri_verified_at = case when p_expected_stage = 'fikri' then clock_timestamp() else fikri_verified_at end,
    fikri_verified_by = case when p_expected_stage = 'fikri' then p_actor_id else fikri_verified_by end,
    kevin_verified_at = case when p_expected_stage = 'kevin' then clock_timestamp() else kevin_verified_at end,
    kevin_verified_by = case when p_expected_stage = 'kevin' then p_actor_id else kevin_verified_by end,
    james_approved_at = case when p_expected_stage = 'james' then clock_timestamp() else james_approved_at end,
    james_approved_by = case when p_expected_stage = 'james' then p_actor_id else james_approved_by end
  where id = p_document_id;
  return next_stage;
end;
$$;


-- Created only on an explicit Verify, never on mail receipt or page load.
-- Lock the original PDF to serialize first verification and bind the original sender.
create function public.review_supplier_quotation(p_actor_id uuid, p_supplier_document_id uuid,
  p_source_message_id text, p_action text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  archived public.supplier_mail_documents%rowtype;
  review public.compliance_cycle_documents%rowtype;
  reviewer text;
begin
  if public.compliance_admin_username(p_actor_id) is null then raise exception 'Admin account required'; end if;
  reviewer := case
    when p_actor_id = public.compliance_review_recipient('fikri') then 'fikri'
    when p_actor_id = public.compliance_review_recipient('kevin') then 'kevin'
    when p_actor_id = public.compliance_review_recipient('james') then 'james' end;
  if reviewer is null or p_action is null or p_action not in ('verify','approve')
    or (p_action = 'verify' and reviewer = 'james')
    or (p_action = 'approve' and reviewer <> 'james') then raise exception 'Not the assigned reviewer'; end if;
  select * into archived from public.supplier_mail_documents where id = p_supplier_document_id for update;
  if not found or archived.folder <> 'Quotation' then raise exception 'Select an archived supplier quotation'; end if;
  if not exists (
    select 1 from public.supplier_mail_attachments a join public.supplier_emails e on e.id=a.message_id
    where a.document_id=archived.id and a.message_id=p_source_message_id and a.issue is null and e.company=archived.company
  ) then raise exception 'Original supplier email does not match this quotation'; end if;

  select * into review from public.compliance_cycle_documents
    where supplier_document_id=archived.id and kind='quotation' and source='supplier_email'
    order by case review_stage when 'approved' then 0 when 'james' then 1 else 2 end, created_at, id limit 1 for update;
  if not found then
    if p_action <> 'verify' then raise exception 'Verification is required before James approval'; end if;
    insert into public.compliance_cycle_documents(cycle_id,kind,source,supplier_document_id,source_message_id,
      storage_path,file_name,sha256,size_bytes,review_stage,created_by)
    values(null,'quotation','supplier_email',archived.id,p_source_message_id,archived.storage_path,
      archived.file_name,archived.content_hash,archived.size_bytes,'verification',p_actor_id)
    returning * into review;
  end if;
  if review.source_message_id is distinct from p_source_message_id then
    raise exception 'Review this quotation through its original selected supplier email';
  end if;
  if (p_action='verify' and review.review_stage in ('james','approved'))
    or (p_action='approve' and review.review_stage='approved') then return review.id; end if;
  perform public.advance_compliance_document_review(p_actor_id,review.id,reviewer);
  return review.id;
end;
$$;
revoke all on function public.review_supplier_quotation(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.review_supplier_quotation(uuid,uuid,text,text) to service_role;

-- Preserve genuine signatures; never fabricate the other person's verification.
update public.compliance_cycle_documents set review_stage='james'
where kind='quotation' and source='supplier_email' and review_stage in ('fikri','kevin')
  and (fikri_verified_at is not null or kevin_verified_at is not null);
