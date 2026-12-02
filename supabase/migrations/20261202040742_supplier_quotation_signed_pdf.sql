-- Supplier quotation reviews keep their actual saved ink separately from the
-- supplier's immutable original PDF. Other document approval policies are unchanged.
alter table public.compliance_cycle_documents
  add column review_signatures jsonb not null default '{}'::jsonb
    check (jsonb_typeof(review_signatures) = 'object');

create function public.compliance_review_signature_valid(p_signature jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare stroke jsonb; point jsonb; total integer:=0; image text; bytes bytea; w bigint; h bigint;
begin
  if p_signature is null or jsonb_typeof(p_signature) is distinct from 'object'
    or jsonb_typeof(p_signature->'strokes') is distinct from 'array' then return false; end if;
  if p_signature ? 'imageDataUrl' then
    image:=p_signature->>'imageDataUrl';
    if image is null or length(image)>180000 or image !~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$'
      or p_signature->'strokes' is distinct from '[]'::jsonb then return false; end if;
    bytes:=decode(substring(image from 23),'base64');
    if octet_length(bytes)<33 or encode(substring(bytes from 1 for 8),'hex')<>'89504e470d0a1a0a'
      or encode(substring(bytes from 9 for 8),'hex')<>'0000000d49484452' then return false; end if;
    w:=get_byte(bytes,16)::bigint*16777216+get_byte(bytes,17)::bigint*65536+get_byte(bytes,18)::bigint*256+get_byte(bytes,19);
    h:=get_byte(bytes,20)::bigint*16777216+get_byte(bytes,21)::bigint*65536+get_byte(bytes,22)::bigint*256+get_byte(bytes,23);
    return w between 1 and 1200 and h between 1 and 400;
  end if;
  if jsonb_array_length(p_signature->'strokes') not between 1 and 80 then return false; end if;
  for stroke in select value from jsonb_array_elements(p_signature->'strokes') loop
    if jsonb_typeof(stroke) is distinct from 'array' or jsonb_array_length(stroke) not between 2 and 600 then return false; end if;
    total:=total+jsonb_array_length(stroke);
    for point in select value from jsonb_array_elements(stroke) loop
      if jsonb_typeof(point) is distinct from 'array' or jsonb_array_length(point)<>2
        or jsonb_typeof(point->0) is distinct from 'number' or jsonb_typeof(point->1) is distinct from 'number' then return false; end if;
      if (point->>0)::numeric not between 0 and 1 or (point->>1)::numeric not between 0 and 1 then return false; end if;
    end loop;
  end loop;
  return total<=5000;
exception when others then return false;
end;
$$;
revoke all on function public.compliance_review_signature_valid(jsonb) from public,anon,authenticated;
grant execute on function public.compliance_review_signature_valid(jsonb) to service_role;

-- Historical restoration only uses ink that existed before the genuine action.
-- A later replacement signature must never be attributed to an older approval.
update public.compliance_cycle_documents d set review_signatures = d.review_signatures || jsonb_build_object('fikri',s.signature)
from public.user_e_signatures s
where d.kind='quotation' and d.source='supplier_email' and s.user_id=d.fikri_verified_by
  and d.fikri_verified_by=public.compliance_review_recipient('fikri')
  and d.fikri_verified_at is not null and s.updated_at<=d.fikri_verified_at
  and public.compliance_review_signature_valid(s.signature);
update public.compliance_cycle_documents d set review_signatures = d.review_signatures || jsonb_build_object('kevin',s.signature)
from public.user_e_signatures s
where d.kind='quotation' and d.source='supplier_email' and s.user_id=d.kevin_verified_by
  and d.kevin_verified_by=public.compliance_review_recipient('kevin')
  and d.kevin_verified_at is not null and s.updated_at<=d.kevin_verified_at
  and public.compliance_review_signature_valid(s.signature);
update public.compliance_cycle_documents d set review_signatures = d.review_signatures || jsonb_build_object('james',s.signature)
from public.user_e_signatures s
where d.kind='quotation' and d.source='supplier_email' and s.user_id=d.james_approved_by
  and d.james_approved_by=public.compliance_review_recipient('james')
  and d.james_approved_at is not null and s.updated_at<=d.james_approved_at
  and public.compliance_review_signature_valid(s.signature);

create function public.guard_supplier_quotation_signatures()
returns trigger language plpgsql security invoker set search_path='' as $$
declare slot text;
begin
  if new.kind<>'quotation' or new.source<>'supplier_email' then return new; end if;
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
revoke all on function public.guard_supplier_quotation_signatures() from public,anon,authenticated;
grant execute on function public.guard_supplier_quotation_signatures() to service_role;
create trigger supplier_quotation_signature_guard before update on public.compliance_cycle_documents
for each row execute function public.guard_supplier_quotation_signatures();

-- The authenticated server action reads only its actor's own E-signature under
-- the original owner-only RLS and passes that validated snapshot here.
create function public.advance_signed_supplier_quotation_review(p_actor_id uuid,p_document_id uuid,p_expected_stage text,p_signature jsonb)
returns text language plpgsql security invoker set search_path='' as $$
declare doc public.compliance_cycle_documents%rowtype; next_stage text; reviewed_at timestamptz;
begin
  if p_expected_stage is null or p_expected_stage not in ('fikri','kevin','james')
    or public.compliance_admin_username(p_actor_id) is null
    or public.compliance_review_recipient(p_expected_stage) is distinct from p_actor_id
  then raise exception 'This quotation is awaiting its assigned reviewer'; end if;
  select * into doc from public.compliance_cycle_documents where id=p_document_id for update;
  if not found or doc.kind<>'quotation' or doc.source<>'supplier_email' then raise exception 'Supplier quotation not found'; end if;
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
revoke all on function public.advance_signed_supplier_quotation_review(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.advance_signed_supplier_quotation_review(uuid,uuid,text,jsonb) to service_role;

create function public.review_signed_supplier_quotation(p_actor_id uuid,p_supplier_document_id uuid,p_source_message_id text,p_action text,p_signature jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare archived public.supplier_mail_documents%rowtype; review public.compliance_cycle_documents%rowtype; reviewer text;
begin
  if public.compliance_admin_username(p_actor_id) is null then raise exception 'Admin account required'; end if;
  reviewer:=case when p_actor_id=public.compliance_review_recipient('fikri') then 'fikri'
    when p_actor_id=public.compliance_review_recipient('kevin') then 'kevin'
    when p_actor_id=public.compliance_review_recipient('james') then 'james' end;
  if reviewer is null or p_action is null or p_action not in ('verify','approve')
    or (p_action='verify' and reviewer='james') or (p_action='approve' and reviewer<>'james')
  then raise exception 'Not the assigned reviewer'; end if;
  select * into archived from public.supplier_mail_documents where id=p_supplier_document_id for update;
  if not found or archived.folder<>'Quotation' then raise exception 'Select an archived supplier quotation'; end if;
  if not exists(select 1 from public.supplier_mail_attachments a join public.supplier_emails e on e.id=a.message_id
    where a.document_id=archived.id and a.message_id=p_source_message_id and a.issue is null and e.company=archived.company)
  then raise exception 'Original supplier email does not match this quotation'; end if;
  select * into review from public.compliance_cycle_documents
    where supplier_document_id=archived.id and kind='quotation' and source='supplier_email'
    order by case review_stage when 'approved' then 0 when 'james' then 1 else 2 end,created_at,id limit 1 for update;
  if not found then
    if p_action<>'verify' then raise exception 'Verification is required before James approval'; end if;
    insert into public.compliance_cycle_documents(cycle_id,kind,source,supplier_document_id,source_message_id,
      storage_path,file_name,sha256,size_bytes,review_stage,created_by)
    values(null,'quotation','supplier_email',archived.id,p_source_message_id,archived.storage_path,
      archived.file_name,archived.content_hash,archived.size_bytes,'verification',p_actor_id) returning * into review;
  end if;
  if review.source_message_id is distinct from p_source_message_id then raise exception 'Review this quotation through its original selected supplier email'; end if;
  perform public.advance_signed_supplier_quotation_review(p_actor_id,review.id,reviewer,p_signature);
  return review.id;
end;
$$;
revoke all on function public.review_signed_supplier_quotation(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.review_signed_supplier_quotation(uuid,uuid,text,text,jsonb) to service_role;

alter table public.compliance_document_delivery
  add column attachment_sha256 text check(attachment_sha256 is null or attachment_sha256~'^[0-9a-f]{64}$'),
  add column attachment_storage_path text,
  add constraint compliance_delivery_attachment_pair check((attachment_sha256 is null)=(attachment_storage_path is null));
grant update(attachment_sha256,attachment_storage_path) on public.compliance_document_delivery to service_role;

create table public.compliance_document_delivery_history(
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.compliance_cycle_documents(id),
  delivery_kind text not null check(delivery_kind in ('original','signed')),
  source_sha256 text not null check(source_sha256~'^[0-9a-f]{64}$'),
  attachment_sha256 text not null check(attachment_sha256~'^[0-9a-f]{64}$'),
  attachment_storage_path text,
  file_name text not null,
  recipient text not null,
  sent_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  unique(document_id,attachment_sha256)
);
alter table public.compliance_document_delivery_history enable row level security;
revoke all on public.compliance_document_delivery_history from public,anon,authenticated,service_role;
grant select on public.compliance_document_delivery_history to authenticated,service_role;
grant insert on public.compliance_document_delivery_history to service_role;
create policy "management reads compliance delivery history" on public.compliance_document_delivery_history
for select to authenticated using(public.is_management());

create function public.queue_supplier_quotation_signed_correction(p_document_id uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare doc public.compliance_cycle_documents%rowtype; delivery public.compliance_document_delivery%rowtype;
begin
  select * into doc from public.compliance_cycle_documents where id=p_document_id for update;
  if not found or doc.kind<>'quotation' or doc.source<>'supplier_email' or doc.review_stage<>'approved'
    or doc.james_approved_by is distinct from public.compliance_review_recipient('james') or doc.james_approved_at is null
    or not public.compliance_review_signature_valid(doc.review_signatures->'james')
    or not ((doc.fikri_verified_by=public.compliance_review_recipient('fikri') and doc.fikri_verified_at is not null
      and doc.fikri_verified_at<=doc.james_approved_at and public.compliance_review_signature_valid(doc.review_signatures->'fikri'))
      or (doc.kevin_verified_by=public.compliance_review_recipient('kevin') and doc.kevin_verified_at is not null
      and doc.kevin_verified_at<=doc.james_approved_at and public.compliance_review_signature_valid(doc.review_signatures->'kevin')))
  then raise exception 'A genuinely verified and approved signed supplier quotation is required'; end if;
  select * into delivery from public.compliance_document_delivery where document_id=p_document_id for update;
  if not found then raise exception 'Original quotation delivery not found'; end if;
  if delivery.status<>'sent' or delivery.attachment_sha256 is not null then return false; end if;
  if delivery.recipient is null or delivery.sent_at is null then raise exception 'Original quotation delivery receipt is missing'; end if;
  insert into public.compliance_document_delivery_history(document_id,delivery_kind,source_sha256,attachment_sha256,
    attachment_storage_path,file_name,recipient,sent_at)
  values(doc.id,'original',doc.sha256,doc.sha256,doc.storage_path,doc.file_name,delivery.recipient,delivery.sent_at)
  on conflict(document_id,attachment_sha256) do nothing;
  update public.compliance_document_delivery set status='pending',attempted_at=null,sent_at=null,error=null
    where document_id=p_document_id;
  return true;
end;
$$;
revoke all on function public.queue_supplier_quotation_signed_correction(uuid) from public,anon,authenticated;
grant execute on function public.queue_supplier_quotation_signed_correction(uuid) to service_role;
