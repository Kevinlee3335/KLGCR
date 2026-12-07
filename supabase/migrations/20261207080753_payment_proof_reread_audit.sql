-- Re-read saved proof as suggestions only. Original bytes and every prior result remain auditable.
create table public.payment_mail_read_attempts (
 id uuid primary key,
 message_id uuid not null references public.payment_mail_messages(id),
 proof_id uuid not null references public.payment_mail_attachments(id),
 actor_id uuid not null references public.profiles(id),
 started_at timestamptz not null default now(), finished_at timestamptz,
 state text not null default 'running' check(state in ('running','completed','failed','superseded')),
 source_updated_at timestamptz not null, content_hash text not null,
 previous_result jsonb not null, result jsonb, issue text
);
alter table public.payment_mail_read_attempts enable row level security;
revoke all on public.payment_mail_read_attempts from public,anon,authenticated;
grant select,insert,update on public.payment_mail_read_attempts to service_role;
create unique index payment_mail_one_active_read on public.payment_mail_read_attempts(message_id) where state='running';

create function public.begin_payment_mail_read(p_id uuid,p_message uuid,p_proof uuid,p_actor uuid) returns text
language plpgsql security invoker set search_path='' as $$
declare m public.payment_mail_messages; a public.payment_mail_attachments; previous public.payment_mail_read_attempts;
begin
 if not exists(select 1 from public.profiles where id=p_actor and role='admin' and is_active and deleted_at is null) then raise exception 'Admin permission required'; end if;
 select * into m from public.payment_mail_messages where id=p_message for update;
 if not found or m.status not in ('pending_verification','needs_review') or m.receipt_id is not null or m.duplicate_of is not null or m.ingestion_completed_at is null then raise exception 'Only pending payment evidence can be read again'; end if;
 select * into previous from public.payment_mail_read_attempts where id=p_id;
 if found then
  if previous.message_id<>p_message or previous.proof_id<>p_proof or previous.actor_id<>p_actor then raise exception 'Reading request identity mismatch'; end if;
  if previous.state='running' then
   if previous.started_at<now()-interval '90 seconds' then
    update public.payment_mail_read_attempts set state='superseded',finished_at=now(),issue='Reading attempt expired before completion' where id=p_id;
    return 'superseded';
   end if;
   raise exception 'This reading is already in progress';
  end if;
  return previous.state;
 end if;
 select * into a from public.payment_mail_attachments where id=p_proof and message_id=p_message and status='ready';
 if not found then raise exception 'Select a saved ready payment proof'; end if;
 update public.payment_mail_read_attempts set state='superseded',finished_at=now(),issue='Reading attempt expired before completion'
 where message_id=p_message and state='running' and started_at<now()-interval '90 seconds';
 if exists(select 1 from public.payment_mail_read_attempts where message_id=p_message and state='running') then raise exception 'A reading is already in progress for this email'; end if;
 insert into public.payment_mail_read_attempts(id,message_id,proof_id,actor_id,source_updated_at,content_hash,previous_result)
 values(p_id,p_message,p_proof,p_actor,m.updated_at,a.content_hash,jsonb_build_object('attachment',a.extraction_details,'text',a.extraction_text,'message',jsonb_build_object('status',m.status,'extraction_status',m.extraction_status,'suggested_amount',m.suggested_amount,'suggested_paid_on',m.suggested_paid_on,'suggested_reference',m.suggested_reference,'review_reasons',m.review_reasons,'extraction_details',m.extraction_details)));
 return 'claimed';
end $$;
revoke all on function public.begin_payment_mail_read(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.begin_payment_mail_read(uuid,uuid,uuid,uuid) to service_role;

create function public.finish_payment_mail_read(p_id uuid,p_actor uuid,p_extraction jsonb,p_summary jsonb,p_issue text default null) returns text
language plpgsql security invoker set search_path='' as $$
declare attempt public.payment_mail_read_attempts; m public.payment_mail_messages; final_state text;
begin
 if not exists(select 1 from public.profiles where id=p_actor and role='admin' and is_active and deleted_at is null) then raise exception 'Admin permission required'; end if;
 -- Lock order matches begin and verification: message first, then its read attempt.
 select m1.* into m from public.payment_mail_messages m1 join public.payment_mail_read_attempts a on a.message_id=m1.id where a.id=p_id for update of m1;
 select * into attempt from public.payment_mail_read_attempts where id=p_id and actor_id=p_actor for update;
 if not found then raise exception 'Reading attempt not found'; end if;
 if attempt.state<>'running' then return attempt.state; end if;
 if m.status not in ('pending_verification','needs_review') or m.receipt_id is not null or m.updated_at is distinct from attempt.source_updated_at
  or not exists(select 1 from public.payment_mail_attachments where id=attempt.proof_id and message_id=m.id and content_hash=attempt.content_hash and status='ready') then
  update public.payment_mail_read_attempts set state='superseded',finished_at=now(),result=p_extraction,issue='Payment changed while reading; saved payment was preserved' where id=p_id;
  return 'superseded';
 end if;
 if p_issue is not null then
  update public.payment_mail_read_attempts set state='failed',finished_at=now(),issue=left(p_issue,500) where id=p_id;
  return 'failed';
 end if;
 if jsonb_typeof(p_extraction)<>'object' or jsonb_typeof(p_summary)<>'object' or coalesce(p_summary->>'status','') not in ('pending_verification','needs_review') then raise exception 'Invalid reading result'; end if;
 final_state:=case when p_extraction->>'source'='unavailable' then 'failed' else 'completed' end;
 update public.payment_mail_attachments set extraction_details=p_extraction,extraction_text=coalesce(p_extraction->>'evidenceText','') where id=attempt.proof_id;
 update public.payment_mail_messages set
 status=p_summary->>'status',extraction_status=p_summary->>'extraction_status',
 suggested_amount=(p_summary->>'suggested_amount')::numeric,suggested_paid_on=(p_summary->>'suggested_paid_on')::date,
 suggested_reference=coalesce(p_summary->>'suggested_reference',''),
 suggested_invoice_numbers=array(select jsonb_array_elements_text(p_summary->'suggested_invoice_numbers')),
 review_reasons=array(select jsonb_array_elements_text(p_summary->'review_reasons')),
 extraction_details=coalesce(p_summary->'extraction_details','{}'::jsonb),updated_at=clock_timestamp()
 where id=m.id;
 update public.payment_mail_read_attempts set state=final_state,finished_at=now(),result=p_extraction where id=p_id;
 return final_state;
end $$;
revoke all on function public.finish_payment_mail_read(uuid,uuid,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.finish_payment_mail_read(uuid,uuid,jsonb,jsonb,text) to service_role;
