-- Capture actual historical upload review signatures without changing reviewer identity,
-- action times, source document, approval stage or delivery state. Only ink that
-- existed before the real action can be restored. No mail is triggered here.
create table public.compliance_upload_signature_recovery (
 document_id uuid not null references public.compliance_cycle_documents(id),
 reviewer_slot text not null check (reviewer_slot in ('fikri','kevin','james')),
 reviewer_id uuid not null,
 reviewed_at timestamptz not null,
 signature_saved_at timestamptz not null check(signature_saved_at<=reviewed_at),
 recovered_at timestamptz not null default clock_timestamp(),
 primary key(document_id,reviewer_slot)
);
alter table public.compliance_upload_signature_recovery enable row level security;
revoke all on public.compliance_upload_signature_recovery from public,anon,authenticated,service_role;
with locked as materialized (
 select * from public.compliance_cycle_documents where source='upload' and kind in ('invoice','quotation') and review_stage in ('james','approved') for update
), candidates as materialized (
 select d.id, slot.role, slot.actor, slot.reviewed_at, s.updated_at, s.signature
 from locked d cross join lateral (values ('fikri',d.fikri_verified_by,d.fikri_verified_at),('kevin',d.kevin_verified_by,d.kevin_verified_at),('james',d.james_approved_by,d.james_approved_at)) slot(role,actor,reviewed_at)
 join public.user_e_signatures s on s.user_id=slot.actor
 where not (d.review_signatures ? slot.role) and slot.actor=public.compliance_review_recipient(slot.role)
 and slot.reviewed_at is not null and s.updated_at<=slot.reviewed_at and public.compliance_review_signature_valid(s.signature)
), audit as (
 insert into public.compliance_upload_signature_recovery(document_id,reviewer_slot,reviewer_id,reviewed_at,signature_saved_at)
 select id,role,actor,reviewed_at,updated_at from candidates returning document_id,reviewer_slot
), snapshots as (
 select c.id,jsonb_object_agg(c.role,c.signature) signature from candidates c join audit a on a.document_id=c.id and a.reviewer_slot=c.role group by c.id
)
update public.compliance_cycle_documents d set review_signatures=d.review_signatures||s.signature from snapshots s where d.id=s.id;

CREATE OR REPLACE FUNCTION public.advance_signed_supplier_quotation_review(p_actor_id uuid, p_document_id uuid, p_expected_stage text, p_signature jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare doc public.compliance_cycle_documents%rowtype; next_stage text; reviewed_at timestamptz;
begin
  if p_expected_stage is null or p_expected_stage not in ('fikri','kevin','james')
    or public.compliance_admin_username(p_actor_id) is null
    or public.compliance_review_recipient(p_expected_stage) is distinct from p_actor_id
  then raise exception 'This quotation is awaiting its assigned reviewer'; end if;
  select * into doc from public.compliance_cycle_documents where id=p_document_id for update;
  if not found or not ((doc.kind in ('invoice','quotation') and doc.source in ('upload','supplier_email')) or (doc.kind='supplier_document' and doc.source='supplier_email')) then raise exception 'Supplier quotation not found'; end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.guard_supplier_quotation_signatures()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare slot text;
begin
  if ((old.kind in ('supplier_document','invoice','quotation') and old.source in ('upload','supplier_email')) or (new.kind in ('supplier_document','invoice','quotation') and new.source in ('upload','supplier_email'))) and (new.kind is distinct from old.kind or new.source is distinct from old.source or new.supplier_review_folder is distinct from old.supplier_review_folder or new.supplier_document_id is distinct from old.supplier_document_id or new.source_message_id is distinct from old.source_message_id or new.sha256 is distinct from old.sha256 or new.storage_path is distinct from old.storage_path or new.file_name is distinct from old.file_name) then raise exception 'The original supplier document review cannot be replaced'; end if;
  if not ((new.kind in ('invoice','quotation') and new.source in ('upload','supplier_email')) or (new.kind='supplier_document' and new.source='supplier_email')) then return new; end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.advance_compliance_document_review(p_actor_id uuid, p_document_id uuid, p_expected_stage text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  doc public.compliance_cycle_documents%rowtype;
  next_stage text;
begin
  if public.compliance_admin_username(p_actor_id) is null
    or public.compliance_review_recipient(p_expected_stage) is distinct from p_actor_id
  then raise exception 'This document is awaiting another reviewer'; end if;

  select * into doc from public.compliance_cycle_documents where id = p_document_id for update;
  if not found then raise exception 'Compliance document not found'; end if;
  if doc.kind in ('invoice','quotation') and doc.source in ('upload','supplier_email') then raise exception 'Use the signed review action for this document'; end if;
  if p_expected_stage = 'james' and doc.review_stage = 'james' and (doc.fikri_verified_at is not null or doc.kevin_verified_at is not null) then
    next_stage := 'approved';
  elsif p_expected_stage in ('fikri', 'kevin') and doc.review_stage in ('verification', 'fikri', 'kevin') then
    if doc.review_stage not in ('verification', p_expected_stage) then return doc.review_stage; end if;
    next_stage := case when doc.kind='service_report' then 'verified' else 'james' end;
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
$function$;

CREATE OR REPLACE FUNCTION public.guard_supplier_invoice_delivery_destination()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if exists (
    select 1 from public.compliance_cycle_documents d
    where d.id=new.document_id and ((d.kind='invoice' and d.source in ('upload','supplier_email')) or (d.source='supplier_email' and d.kind='supplier_document' and d.supplier_review_folder='Invoice'))
  ) then
    if tg_op='INSERT' and new.recipient is null then
      new.recipient:='account1@keanlenggroup.com';
    end if;
    if tg_op='UPDATE' and old.recipient is null and new.recipient is null and old.status='blocked' and new.status='blocked' then return new; end if;
    if new.recipient is distinct from 'account1@keanlenggroup.com' then
      raise exception 'Supplier invoice delivery must be addressed only to Joey';
    end if;
  end if;
  return new;
end;
$function$;

