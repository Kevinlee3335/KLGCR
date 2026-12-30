-- DRAFT: immutable migration candidate. Do not apply until exact source/worker acceptance.
-- Defaults OFF: preserve existing business paths during deployment preparation.
create table public.payment_joey_control (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  effective_from timestamptz not null default timestamptz '2026-12-30 00:00:00+08'
);
insert into public.payment_joey_control(singleton,enabled) values(true,false);
create table public.payment_joey_confirmations (
  message_id uuid primary key references public.payment_mail_messages(id),
  forward_state text not null default 'queued' check(forward_state in ('queued','sending','sent','blocked','uncertain')),
  forward_claim uuid, forward_attempted_at timestamptz,
  forward_gmail_id text unique, forward_thread_id text, forward_rfc_id text unique,
  forward_sent_at timestamptz,
  bank_state text not null default 'awaiting' check(bank_state in ('awaiting','received','not_received','review')),
  reply_gmail_id text unique, reply_at timestamptz,
  notice_state text not null default 'queued' check(notice_state in ('queued','sending','sent','blocked','uncertain')),
  notice_claim uuid, notice_attempted_at timestamptz, notice_gmail_id text unique, notice_sent_at timestamptz,
  check (forward_state<>'sent' or (forward_gmail_id is not null and forward_thread_id is not null and forward_rfc_id is not null and forward_sent_at is not null)),
  check (bank_state='awaiting' or (forward_state='sent' and reply_gmail_id is not null and reply_at is not null)),
  check (notice_state<>'sent' or (notice_gmail_id is not null and notice_sent_at is not null))
);
create table public.payment_joey_replies (
  gmail_id text primary key, message_id uuid not null references public.payment_joey_confirmations(message_id),
  result text not null check(result in ('received','not_received','review')), received_at timestamptz not null
);
alter table public.payment_joey_control enable row level security;
alter table public.payment_joey_confirmations enable row level security;
alter table public.payment_joey_replies enable row level security;
revoke all on public.payment_joey_control,public.payment_joey_confirmations,public.payment_joey_replies from public,anon,authenticated,service_role;
grant select on public.payment_joey_control,public.payment_joey_confirmations,public.payment_joey_replies to service_role;
grant insert,update on public.payment_joey_confirmations,public.payment_joey_replies to service_role;

-- A receipt issued by the existing RPC and all allocations are in the same transaction.
-- Rejecting the transition rolls back every write, including receipt number allocation.
create function public.require_joey_payment_confirmation() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.status='verified' and old.status<>'verified' and
    (select enabled and old.received_at>=effective_from from public.payment_joey_control where singleton) then
   if not exists (select 1 from public.payment_joey_confirmations j
      where j.message_id=new.id and j.forward_state='sent' and j.bank_state='received') then
     raise exception 'Wait for Joey to confirm Payment Received before verifying';
   end if;
 end if;
 return new;
end;
$$;
revoke all on function public.require_joey_payment_confirmation() from public,anon,authenticated;
grant execute on function public.require_joey_payment_confirmation() to service_role;
create trigger payment_mail_require_joey before update of status on public.payment_mail_messages
for each row execute function public.require_joey_payment_confirmation();

-- Claim under a row lock. Never reclaim an interrupted send blindly.
create function public.claim_joey_payment_job(p_kind text,p_claim uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare m public.payment_mail_messages; j public.payment_joey_confirmations;
begin
 if not coalesce((select enabled from public.payment_joey_control where singleton),false) then return null; end if;
 if p_kind not in ('forward','notice') or p_claim is null then raise exception 'Invalid payment job'; end if;
 if p_kind='forward' then
   select p.* into m from public.payment_mail_messages p
     left join public.payment_joey_confirmations q on q.message_id=p.id
     where p.status in ('pending_verification','needs_review') and p.ingestion_completed_at is not null
       and p.received_at >= (select effective_from from public.payment_joey_control where singleton)
       and p.duplicate_of is null and coalesce(q.forward_state,'queued')='queued'
       and exists(select 1 from public.billing_payment_contacts c where c.kind in ('rental','utility') and lower(btrim(c.email))=p.sender_email)
     order by p.received_at,p.id limit 1 for update of p skip locked;
   if not found then return null; end if;
   insert into public.payment_joey_confirmations(message_id) values(m.id) on conflict do nothing;
   update public.payment_joey_confirmations set forward_state='sending',forward_claim=p_claim,forward_attempted_at=now()
     where message_id=m.id and forward_state='queued' returning * into j;
 else
   select p.* into m from public.payment_mail_messages p join public.payment_joey_confirmations q on q.message_id=p.id
     where p.status in ('pending_verification','needs_review')
       and p.received_at >= (select effective_from from public.payment_joey_control where singleton)
       and q.bank_state='not_received' and q.notice_state='queued'
       and exists(select 1 from public.billing_payment_contacts c where c.kind in ('rental','utility') and lower(btrim(c.email))=p.sender_email)
     order by q.reply_at,p.id limit 1 for update of p skip locked;
   if not found then return null; end if;
   update public.payment_joey_confirmations set notice_state='sending',notice_claim=p_claim,notice_attempted_at=now()
     where message_id=m.id and bank_state='not_received' and notice_state='queued' returning * into j;
 end if;
 if not found then return null; end if;
 return jsonb_build_object('id',m.id,'gmailId',m.gmail_message_id,'threadId',m.gmail_thread_id,'sender',m.sender_email,'subject',m.subject,'receivedAt',m.received_at,'claim',p_claim,'kind',p_kind);
end;
$$;
revoke all on function public.claim_joey_payment_job(text,uuid) from public,anon,authenticated;
grant execute on function public.claim_joey_payment_job(text,uuid) to service_role;

-- Only the authenticated company mailbox importer calls this RPC (server role).
-- Exact forwarded Gmail thread/RFC identity, current pending row and durable replay guard.
create function public.record_joey_payment_reply(p_id uuid,p_gmail_id text,p_thread_id text,p_in_reply_to text,p_result text,p_received_at timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
declare m public.payment_mail_messages; j public.payment_joey_confirmations;
begin
 if not coalesce((select enabled from public.payment_joey_control where singleton),false) then return false; end if;
 if p_result not in ('received','not_received','review') or p_gmail_id !~ '^[0-9a-f]{1,64}$' or p_received_at is null then return false; end if;
 select * into m from public.payment_mail_messages where id=p_id for update;
 if not found or m.status not in ('pending_verification','needs_review')
    or m.received_at < (select effective_from from public.payment_joey_control where singleton) then return false; end if;
 select * into j from public.payment_joey_confirmations where message_id=p_id for update;
 if not found or j.forward_state<>'sent' or j.forward_thread_id is distinct from p_thread_id or j.forward_rfc_id is distinct from p_in_reply_to or p_received_at<j.forward_attempted_at or p_received_at>now()+interval '5 minutes' then return false; end if;
 insert into public.payment_joey_replies(gmail_id,message_id,result,received_at) values(p_gmail_id,p_id,p_result,p_received_at)
 on conflict(gmail_id) do nothing;
 if not found then return false; end if;
 -- Contradictions or unclear text never authorize verification or another tenant notice.
 update public.payment_joey_confirmations set bank_state=case
    when j.bank_state='awaiting' then p_result
    when j.bank_state=p_result then j.bank_state
    else 'review' end,
    reply_gmail_id=p_gmail_id,reply_at=p_received_at where message_id=p_id;
 return true;
end;
$$;
revoke all on function public.record_joey_payment_reply(uuid,text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.record_joey_payment_reply(uuid,text,text,text,text,timestamptz) to service_role;
