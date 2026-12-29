-- DRAFT: single-verifier approval policy confirmed by Kevin, 29 Dec 2026.
-- Existing approved documents, verifier evidence, signature validation and delivery keys are retained.
-- Do not apply before coordinated application and regression acceptance.
alter table public.compliance_cycle_documents
 drop constraint compliance_document_fikri_signature_check,
 drop constraint compliance_document_kevin_signature_check,
 add constraint compliance_document_fikri_signature_check check (
 ((fikri_verified_at is null) = (fikri_verified_by is null)) and (
 (kind in ('quotation','supplier_document') and source='supplier_email') or
 case when review_stage='kevin' then fikri_verified_at is not null
 when review_stage in ('james','approved','verified') then true
 else fikri_verified_at is null end )),
 add constraint compliance_document_kevin_signature_check check (
 ((kevin_verified_at is null) = (kevin_verified_by is null)) and (
 (kind in ('quotation','supplier_document') and source='supplier_email') or
 case when review_stage='fikri' then kevin_verified_at is not null
 when review_stage in ('james','approved','verified') then true
 else kevin_verified_at is null end )),
 add constraint compliance_document_one_verifier_required check (
 review_stage not in ('james','approved','verified') or fikri_verified_at is not null or kevin_verified_at is not null
 );

alter table public.flex_inspection_reviews drop constraint flex_inspection_reviews_check1,
 add constraint flex_inspection_reviews_check1 check (recipient is null or kevin_verified_at is not null or fikri_verified_at is not null);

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
$function$
;

CREATE OR REPLACE FUNCTION public.signed_document_review_stage(p_type text, p_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case
    when e @> jsonb_build_array(f) or e @> jsonb_build_array(k) then 'james'
    else 'verification'
  end
  from (
    select (select entries from public.document_verifications where document_type = p_type and document_id = p_id) e,
      jsonb_build_object('user_id', public.compliance_review_recipient('fikri')) f,
      jsonb_build_object('user_id', public.compliance_review_recipient('kevin')) k
  ) audit;
$function$
;

CREATE OR REPLACE FUNCTION public.require_document_verifications()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare audit jsonb; dtype text; did uuid;
begin
  if tg_table_name = 'gym_monthly_approvals' then
    if new.approved_at is null or (tg_op = 'UPDATE' and old.approved_at is not null) then return new; end if;
    dtype := 'gym';
    did := new.id;
  else
    dtype := 'billing';
    did := new.run_id;
  end if;
  select entries into audit from public.document_verifications where document_type = dtype and document_id = did;
  if audit is null or not (
    audit @> jsonb_build_array(jsonb_build_object('user_id',public.compliance_review_recipient('fikri')))
    or audit @> jsonb_build_array(jsonb_build_object('user_id',public.compliance_review_recipient('kevin')))
  ) then raise exception 'Fikri or Kevin must verify this document before James can approve'; end if;
  new.verifications := audit;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.verify_document(p_type text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  audit jsonb;
  actor uuid := auth.uid();
  stamp jsonb;
  actor_name text;
begin
  if p_type is null or p_type not in ('billing', 'gym') or p_id is null then raise exception 'Invalid document'; end if;
  if actor is null or actor not in (public.compliance_review_recipient('fikri'), public.compliance_review_recipient('kevin'))
    or not exists (select 1 from public.profiles where id = actor and is_active and deleted_at is null and role::text = 'admin')
  then raise exception 'Only Fikri or Kevin can verify this document'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_type || p_id::text, 0));
  if p_type = 'billing' then
    if not exists (select 1 from public.billing_preview_runs where id = p_id)
      or exists (select 1 from public.billing_run_approvals where run_id = p_id)
    then raise exception 'Document unavailable or already approved'; end if;
  elsif not exists (select 1 from public.gym_monthly_approvals where id = p_id and approved_at is null) then
    raise exception 'Document unavailable or already approved';
  end if;

  select entries into audit from public.document_verifications where document_type = p_type and document_id = p_id;
  audit := coalesce(audit, '[]'::jsonb);
  if audit @> jsonb_build_array(jsonb_build_object('user_id',public.compliance_review_recipient('fikri')))
    or audit @> jsonb_build_array(jsonb_build_object('user_id',public.compliance_review_recipient('kevin'))) then return audit; end if;
  select s.signature, p.full_name into stamp, actor_name
  from public.user_e_signatures s join public.profiles p on p.id = s.user_id where s.user_id = actor;
  if stamp is null then raise exception 'Save your personal E-signature before verifying'; end if;

  audit := audit || jsonb_build_array(jsonb_build_object('user_id', actor, 'name', actor_name, 'verified_at', clock_timestamp(), 'signature', stamp));
  insert into public.document_verifications(document_type, document_id, entries) values (p_type, p_id, audit)
  on conflict (document_type, document_id) do update set entries = excluded.entries;
  return audit;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.record_flex_inspection_verification(p_period text, p_actor_id uuid)
 RETURNS flex_inspection_reviews
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  reviewer text := public.flex_inspection_reviewer(p_actor_id);
  review public.flex_inspection_reviews%rowtype;
begin
  if reviewer is null then
    raise exception 'Only Kevin or Fikri may verify a Flex inspection';
  end if;

  if not exists (
    select 1 from public.flex_inspections
    where period = p_period and completed_at is not null
  ) then
    raise exception 'Complete the Flex inspection before verification';
  end if;

  insert into public.flex_inspection_reviews as current_review (period, kevin_verified_at, fikri_verified_at)
  values (p_period,
    case when reviewer = 'kevin' then clock_timestamp() end,
    case when reviewer = 'fikri' then clock_timestamp() end)
  on conflict (period) do update set
    kevin_verified_at = coalesce(current_review.kevin_verified_at, excluded.kevin_verified_at),
    fikri_verified_at = coalesce(current_review.fikri_verified_at, excluded.fikri_verified_at)
  where current_review.kevin_verified_at is null and current_review.fikri_verified_at is null
  returning current_review.* into review;

  if not found then
    select * into review from public.flex_inspection_reviews where period = p_period;
  end if;
  return review;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.list_flex_inspections_awaiting_verification(p_actor_id uuid)
 RETURNS TABLE(period text, inspection_date date)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select inspection.period, inspection.inspection_date
  from public.flex_inspections inspection
  left join public.flex_inspection_reviews review on review.period = inspection.period
  where inspection.completed_at is not null
    and public.flex_inspection_reviewer(p_actor_id) is not null
    and review.kevin_verified_at is null and review.fikri_verified_at is null
  order by inspection.period desc;
$function$
;

CREATE OR REPLACE FUNCTION public.claim_flex_inspection_mail(p_period text, p_claim_token uuid, p_recipient text)
 RETURNS flex_inspection_reviews
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  with eligible as (
    select review.period
    from public.flex_inspection_reviews review
    join public.flex_inspections inspection on inspection.period = review.period
    where review.period = p_period
      and inspection.completed_at is not null
      and (review.kevin_verified_at is not null or review.fikri_verified_at is not null)
      and p_claim_token is not null
      and length(btrim(p_recipient)) <= 254
      and btrim(p_recipient) ~ '^[^@[:space:],;<>]+@[^@[:space:],;<>]+\.[^@[:space:],;<>]+$'
      and (review.recipient is null or review.recipient = btrim(p_recipient))
      and (review.status in ('pending', 'failed', 'uncertain')
        or (review.status = 'sending' and review.locked_until <= now()))
    for update of review skip locked
  )
  update public.flex_inspection_reviews review
  set status = 'sending', recipient = coalesce(review.recipient, btrim(p_recipient)),
      attempted_at = now(), claim_token = p_claim_token, locked_until = now() + interval '2 minutes'
  from eligible
  where review.period = eligible.period
  returning review.*;
$function$
;

-- Existing pending reviews with actual verification advance without inventing a second Verify.
update public.compliance_cycle_documents
 set review_stage=case when kind='service_report' then 'verified' else 'james' end
 where review_stage in ('fikri','kevin') and kind in ('quotation','invoice','service_report')
 and (fikri_verified_at is not null or kevin_verified_at is not null)
 and not (kind='quotation' and source='supplier_email');

-- No explicit send, approval, or signature is created here. Existing signed verification
-- notification queue claims consult the new current stage so old second-verifier events expire.
do $$ declare item record; begin
 for item in
 select v.document_type,v.document_id from public.document_verifications v
 where public.signed_document_review_stage(v.document_type,v.document_id)='james'
 and ((v.document_type='billing' and not exists(select 1 from public.billing_run_approvals a where a.run_id=v.document_id))
 or (v.document_type='gym' and exists(select 1 from public.gym_monthly_approvals a where a.id=v.document_id and a.approved_at is null)))
 loop perform public.queue_document_review_push(item.document_type,item.document_id); end loop;
end $$;
