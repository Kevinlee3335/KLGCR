-- External supplier PDFs, separate from linked Cert & Servicing and internal invoice packs.
-- No existing reviews are backfilled, modified, signed or queued.
alter table public.compliance_cycle_documents
  add column supplier_review_folder text,
  drop constraint compliance_cycle_documents_kind_check,
  drop constraint compliance_document_cycle_scope,
  drop constraint compliance_document_review_stage_check,
  drop constraint compliance_document_fikri_signature_check,
  drop constraint compliance_document_kevin_signature_check,
  add constraint compliance_cycle_documents_kind_check check (kind in ('quotation','invoice','service_report','certificate','agreement','supplier_document')),
  add constraint compliance_document_cycle_scope check (cycle_id is not null or (kind in ('quotation','supplier_document') and source='supplier_email')),
  add constraint compliance_document_review_stage_check check (
    (kind in ('quotation','invoice') and review_stage in ('verification','fikri','kevin','james','approved'))
    or (kind='service_report' and review_stage in ('verification','fikri','kevin','verified'))
    or (kind in ('certificate','agreement') and review_stage='filed')
    or (kind='supplier_document' and review_stage in ('verification','james','approved'))
  ),
  add constraint compliance_document_fikri_signature_check check (
    (fikri_verified_at is null)=(fikri_verified_by is null)
    and ((kind in ('quotation','supplier_document') and source='supplier_email') or (fikri_verified_at is not null)=(review_stage in ('kevin','james','verified','approved')))
  ),
  add constraint compliance_document_kevin_signature_check check (
    (kevin_verified_at is null)=(kevin_verified_by is null)
    and ((kind in ('quotation','supplier_document') and source='supplier_email') or (kevin_verified_at is not null)=(review_stage in ('fikri','james','verified','approved')))
  ),
  add constraint supplier_document_standalone_scope check (
    (kind<>'supplier_document' and supplier_review_folder is null)
    or (kind='supplier_document' and cycle_id is null and source='supplier_email'
      and supplier_review_folder is not null and supplier_review_folder in ('Invoice','Service Report','Agreement','Other Documents')
      and ((review_stage='verification' and fikri_verified_at is null and kevin_verified_at is null)
        or (review_stage in ('james','approved') and (fikri_verified_at is not null)<>(kevin_verified_at is not null))))
  );
-- Retain the existing single standalone review unique index and immutable original.
create or replace function public.guard_supplier_quotation_signatures()
returns trigger language plpgsql security invoker set search_path='' as $$
declare slot text;
begin
  if (old.kind='supplier_document' or new.kind='supplier_document') and (new.kind is distinct from old.kind or new.source is distinct from old.source or new.supplier_review_folder is distinct from old.supplier_review_folder or new.supplier_document_id is distinct from old.supplier_document_id or new.source_message_id is distinct from old.source_message_id or new.sha256 is distinct from old.sha256 or new.storage_path is distinct from old.storage_path or new.file_name is distinct from old.file_name) then raise exception 'The original supplier document review cannot be replaced'; end if;
  if new.kind not in ('quotation','supplier_document') or new.source<>'supplier_email' then return new; end if;
  if (old.fikri_verified_at is not null and (new.fikri_verified_at is distinct from old.fikri_verified_at or new.fikri_verified_by is distinct from old.fikri_verified_by))
    or (old.kevin_verified_at is not null and (new.kevin_verified_at is distinct from old.kevin_verified_at or new.kevin_verified_by is distinct from old.kevin_verified_by))
    or (old.james_approved_at is not null and (new.james_approved_at is distinct from old.james_approved_at or new.james_approved_by is distinct from old.james_approved_by))
  then raise exception 'Quotation review identities and times cannot be replaced'; end if;
  if new.fikri_verified_at is not null and new.kevin_verified_at is not null
    and (old.fikri_verified_at is null or old.kevin_verified_at is null)
  then raise exception 'The quotation already has a verifier'; end if;
  for slot in select jsonb_object_keys(new.review_signatures) loop
    if slot not in ('fikri','kevin','james') then raise exception 'Unknown quotation signature'; end if;
  end loop;
  foreach slot in array array['fikri','kevin','james'] loop
    if old.review_signatures ? slot and new.review_signatures->slot is distinct from old.review_signatures->slot then
      raise exception 'Saved quotation review signatures cannot be replaced';
    end if;
    if not(old.review_signatures ? slot) and new.review_signatures ? slot then
      if not public.compliance_review_signature_valid(new.review_signatures->slot) then raise exception 'Save your personal E-signature before reviewing'; end if;
      if (slot='fikri' and (new.fikri_verified_at is not distinct from old.fikri_verified_at or new.fikri_verified_by is distinct from public.compliance_review_recipient('fikri')))
        or (slot='kevin' and (new.kevin_verified_at is not distinct from old.kevin_verified_at or new.kevin_verified_by is distinct from public.compliance_review_recipient('kevin')))
        or (slot='james' and (new.james_approved_at is not distinct from old.james_approved_at or new.james_approved_by is distinct from public.compliance_review_recipient('james')))
      then raise exception 'A signature must match its actual quotation review'; end if;
    end if;
  end loop;
  if (new.fikri_verified_at is distinct from old.fikri_verified_at or new.fikri_verified_by is distinct from old.fikri_verified_by)
    and (new.fikri_verified_by is distinct from public.compliance_review_recipient('fikri')
      or not public.compliance_review_signature_valid(new.review_signatures->'fikri'))
  then raise exception 'Save your personal E-signature before reviewing'; end if;
  if (new.kevin_verified_at is distinct from old.kevin_verified_at or new.kevin_verified_by is distinct from old.kevin_verified_by)
    and (new.kevin_verified_by is distinct from public.compliance_review_recipient('kevin')
      or not public.compliance_review_signature_valid(new.review_signatures->'kevin'))
  then raise exception 'Save your personal E-signature before reviewing'; end if;
  if (new.james_approved_at is distinct from old.james_approved_at or new.james_approved_by is distinct from old.james_approved_by)
    and (new.james_approved_by is distinct from public.compliance_review_recipient('james')
      or not public.compliance_review_signature_valid(new.review_signatures->'james'))
  then raise exception 'Save your personal E-signature before reviewing'; end if;
  if new.review_stage in ('james','approved') and new.review_stage is distinct from old.review_stage
    and not ((new.fikri_verified_by=public.compliance_review_recipient('fikri') and new.fikri_verified_at is not null and public.compliance_review_signature_valid(new.review_signatures->'fikri'))
      or (new.kevin_verified_by=public.compliance_review_recipient('kevin') and new.kevin_verified_at is not null and public.compliance_review_signature_valid(new.review_signatures->'kevin')))
  then raise exception 'The quotation verification signature is missing'; end if;
  if new.review_stage='approved' and new.review_stage is distinct from old.review_stage
    and (new.james_approved_by is distinct from public.compliance_review_recipient('james') or new.james_approved_at is null
      or not public.compliance_review_signature_valid(new.review_signatures->'james'))
  then raise exception 'The quotation approval signature is missing'; end if;
  return new;
end;
$$;
create or replace function public.advance_signed_supplier_quotation_review(p_actor_id uuid,p_document_id uuid,p_expected_stage text,p_signature jsonb)
returns text language plpgsql security invoker set search_path='' as $$
declare doc public.compliance_cycle_documents%rowtype; next_stage text; reviewed_at timestamptz;
begin
  if p_expected_stage is null or p_expected_stage not in ('fikri','kevin','james')
    or public.compliance_admin_username(p_actor_id) is null
    or public.compliance_review_recipient(p_expected_stage) is distinct from p_actor_id
  then raise exception 'This quotation is awaiting its assigned reviewer'; end if;
  select * into doc from public.compliance_cycle_documents where id=p_document_id for update;
  if not found or doc.kind not in ('quotation','supplier_document') or doc.source<>'supplier_email' then raise exception 'Supplier quotation not found'; end if;
  if (p_expected_stage in ('fikri','kevin') and doc.review_stage in ('james','approved'))
    or (p_expected_stage='james' and doc.review_stage='approved') then return doc.review_stage; end if;
  if p_expected_stage in ('fikri','kevin') and doc.review_stage in ('verification','fikri','kevin') then
    if doc.fikri_verified_at is not null or doc.kevin_verified_at is not null then raise exception 'The quotation already has a verifier'; end if;
    next_stage:='james';
  elsif p_expected_stage='james' and doc.review_stage='james' then
    if not ((doc.fikri_verified_by=public.compliance_review_recipient('fikri') and doc.fikri_verified_at is not null and public.compliance_review_signature_valid(doc.review_signatures->'fikri'))
      or (doc.kevin_verified_by=public.compliance_review_recipient('kevin') and doc.kevin_verified_at is not null and public.compliance_review_signature_valid(doc.review_signatures->'kevin')))
    then raise exception 'The quotation verification signature is missing'; end if;
    next_stage:='approved';
  else raise exception 'The quotation review stage has changed'; end if;
  if not public.compliance_review_signature_valid(p_signature) then raise exception 'Save your personal E-signature before reviewing'; end if;
  -- Sample the real action time after acquiring its row lock, so simultaneous
  -- requests cannot produce an approval timestamp earlier than verification.
  reviewed_at:=clock_timestamp();
  update public.compliance_cycle_documents set
    review_stage=next_stage, review_signatures=review_signatures||jsonb_build_object(p_expected_stage,p_signature),
    fikri_verified_at=case when p_expected_stage='fikri' then reviewed_at else fikri_verified_at end,
    fikri_verified_by=case when p_expected_stage='fikri' then p_actor_id else fikri_verified_by end,
    kevin_verified_at=case when p_expected_stage='kevin' then reviewed_at else kevin_verified_at end,
    kevin_verified_by=case when p_expected_stage='kevin' then p_actor_id else kevin_verified_by end,
    james_approved_at=case when p_expected_stage='james' then reviewed_at else james_approved_at end,
    james_approved_by=case when p_expected_stage='james' then p_actor_id else james_approved_by end
  where id=p_document_id;
  return next_stage;
end;
$$;
CREATE OR REPLACE FUNCTION public.queue_compliance_document_delivery()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.review_stage = 'approved' and new.kind in ('quotation','invoice','supplier_document') then
    insert into public.compliance_document_delivery(document_id) values (new.id)
    on conflict (document_id) do nothing;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.queue_compliance_review_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare record_id uuid; record_title text; company text;
begin
  if cardinality(public.document_review_pending_recipients(new.review_stage)) = 0 then return new; end if;
  if new.cycle_id is null then
    if new.review_stage = 'verification' then return new; end if;
    select d.company into company from public.supplier_mail_documents d where d.id = new.supplier_document_id;
    perform public.queue_pending_document_review('compliance', new.id, new.review_stage,
      case when new.kind='supplier_document' then 'Supplier document requires your ' else 'Supplier quotation requires your ' end, new.file_name,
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
$function$
;
-- Prevent two independent outgoing approvals of the same PDF through a later
-- Cert & Servicing attachment. Non-mail service/evidence links still work.
CREATE OR REPLACE FUNCTION public.attach_compliance_document(p_actor_id uuid, p_cycle_id uuid, p_kind text, p_supplier_document_id uuid, p_storage_path text, p_file_name text, p_sha256 text, p_size_bytes bigint, p_source_message_id text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_cycle public.compliance_cycles%rowtype;
  v_supplier text;
  v_archived public.supplier_mail_documents%rowtype;
  v_message_id text;
  v_folder text;
  v_source text;
  v_stage text;
  v_id uuid;
begin
  if public.compliance_admin_username(p_actor_id) is null then raise exception 'Admin account required'; end if;
  if p_kind is null or p_kind not in ('quotation', 'invoice', 'service_report', 'certificate', 'agreement') then
    raise exception 'Choose a valid document type';
  end if;

  select * into v_cycle from public.compliance_cycles where id = p_cycle_id for update;
  if not found or v_cycle.status <> 'open' then raise exception 'The compliance cycle is closed or unavailable'; end if;

  if p_supplier_document_id is not null then
    select * into v_archived from public.supplier_mail_documents where id = p_supplier_document_id for update;
    if not found then raise exception 'Supplier document not found'; end if;
    if p_kind in ('quotation','invoice') and exists(select 1 from public.compliance_cycle_documents d where d.supplier_document_id=p_supplier_document_id and d.kind='supplier_document' and d.source='supplier_email') then
      raise exception 'This PDF already has a supplier approval review; do not create a second delivery';
    end if;
    select supplier_key into v_supplier from public.compliance_records where id = v_cycle.record_id;
    if v_supplier is not null and v_supplier <> v_archived.company then raise exception 'This document belongs to another supplier'; end if;
    v_folder := case p_kind when 'quotation' then 'Quotation' when 'invoice' then 'Invoice'
      when 'service_report' then 'Service Report' when 'agreement' then 'Agreement' else 'Other Documents' end;
    if v_archived.folder not in (v_folder, 'Other Documents') then raise exception 'The supplier document has a different type'; end if;

    select a.message_id into v_message_id
    from public.supplier_mail_attachments a join public.supplier_emails e on e.id = a.message_id
    where a.document_id = p_supplier_document_id and a.issue is null and e.company = v_archived.company
      and (p_source_message_id is null or a.message_id = p_source_message_id)
    order by e.received_at desc, e.id desc limit 1;
    if v_message_id is null then raise exception 'Original supplier email not found for this PDF'; end if;

    v_source := 'supplier_email';
    p_file_name := v_archived.file_name;
    p_storage_path := v_archived.storage_path;
    p_sha256 := v_archived.content_hash;
    p_size_bytes := v_archived.size_bytes;
  else
    v_source := 'upload';
    p_file_name := nullif(btrim(p_file_name), '');
    if p_source_message_id is not null or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' or p_file_name is null or p_file_name !~* '\.pdf$'
      or p_size_bytes is null or p_size_bytes not between 1 and 52428800
      or p_storage_path is distinct from (p_cycle_id::text || '/' || p_sha256 || '.pdf')
      or not exists (select 1 from storage.objects where bucket_id = 'compliance-documents' and name = p_storage_path) then
      raise exception 'Upload a valid PDF before attaching it';
    end if;
  end if;

  v_stage := case when p_kind in ('quotation', 'invoice', 'service_report') then 'verification' else 'filed' end;
  insert into public.compliance_cycle_documents(cycle_id, kind, source, supplier_document_id, source_message_id, storage_path,
    file_name, sha256, size_bytes, review_stage, created_by)
  values (p_cycle_id, p_kind, v_source, p_supplier_document_id, v_message_id, p_storage_path,
    p_file_name, p_sha256, p_size_bytes, v_stage, p_actor_id)
  on conflict (cycle_id, kind, sha256) do nothing returning id into v_id;
  if v_id is null then
    select id into v_id from public.compliance_cycle_documents where cycle_id = p_cycle_id and kind = p_kind and sha256 = p_sha256;
  end if;
  return v_id;
end;
$function$
;

create function public.review_signed_supplier_document(p_actor_id uuid,p_supplier_document_id uuid,p_source_message_id text,p_action text,p_signature jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare archived public.supplier_mail_documents%rowtype; review public.compliance_cycle_documents%rowtype; reviewer text; review_kind text;
begin
  if public.compliance_admin_username(p_actor_id) is null then raise exception 'Admin account required'; end if;
  reviewer:=case when p_actor_id=public.compliance_review_recipient('fikri') then 'fikri'
    when p_actor_id=public.compliance_review_recipient('kevin') then 'kevin'
    when p_actor_id=public.compliance_review_recipient('james') then 'james' end;
  if reviewer is null or p_action is null or p_action not in ('verify','approve')
    or (p_action='verify' and reviewer='james') or (p_action='approve' and reviewer<>'james')
  then raise exception 'Not the assigned reviewer'; end if;
  select * into archived from public.supplier_mail_documents where id=p_supplier_document_id for update;
  if not found then raise exception 'Select an archived supplier PDF'; end if;
  if not exists(select 1 from public.supplier_mail_attachments a join public.supplier_emails e on e.id=a.message_id
    where a.document_id=archived.id and a.message_id=p_source_message_id and a.issue is null and e.company=archived.company)
  then raise exception 'Original supplier email does not match this PDF'; end if;
  select * into review from public.compliance_cycle_documents where supplier_document_id=archived.id
    and kind in ('quotation','supplier_document') and source='supplier_email'
    order by case review_stage when 'approved' then 0 when 'james' then 1 else 2 end,created_at,id limit 1 for update;
  if not found then
    if p_action<>'verify' then raise exception 'Verification is required before James approval'; end if;
    review_kind:=case when archived.folder='Quotation' then 'quotation' else 'supplier_document' end;
    -- Existing linked invoice approvals retain their previous route and are not duplicated.
    if exists(select 1 from public.compliance_cycle_documents d where d.supplier_document_id=archived.id
      and d.source='supplier_email' and d.kind='invoice') then
      raise exception 'This PDF is already in a linked invoice review; use its existing workflow';
    end if;
    insert into public.compliance_cycle_documents(cycle_id,kind,source,supplier_document_id,source_message_id,
      storage_path,file_name,sha256,size_bytes,review_stage,created_by,supplier_review_folder)
    values(null,review_kind,'supplier_email',archived.id,p_source_message_id,archived.storage_path,
      archived.file_name,archived.content_hash,archived.size_bytes,'verification',p_actor_id,
      case when review_kind='supplier_document' then archived.folder else null end) returning * into review;
  end if;
  if review.source_message_id is distinct from p_source_message_id
    or review.sha256 is distinct from archived.content_hash then raise exception 'Review this PDF through its original selected supplier email'; end if;
  perform public.advance_signed_supplier_quotation_review(p_actor_id,review.id,reviewer,p_signature);
  return review.id;
end;
$$;
revoke all on function public.review_signed_supplier_document(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.review_signed_supplier_document(uuid,uuid,text,text,jsonb) to service_role;
