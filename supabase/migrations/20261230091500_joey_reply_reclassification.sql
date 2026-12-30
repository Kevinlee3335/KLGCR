-- Preserve the original immutable reply decision while permitting one exact authenticated
-- replay of a sole ambiguous reply to be reclassified by the improved parser.
-- No records are corrected by applying this migration; the existing Gmail poll does it.
alter table public.payment_joey_replies
  add column reclassified_result text,
  add column reclassified_at timestamptz,
  add constraint payment_joey_reply_reclassification_check check (
    (reclassified_result is null and reclassified_at is null) or
    (result='review' and reclassified_result is not null
      and reclassified_result in ('received','not_received') and reclassified_at is not null)
  );

create or replace function public.record_joey_payment_reply(p_id uuid,p_gmail_id text,p_thread_id text,p_in_reply_to text,p_result text,p_received_at timestamptz)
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
 if not found then
   -- The existing importer re-reads the same authenticated message each poll.
   -- Correct exactly one prior ambiguous classification after a parser improvement.
   -- Preserve the original review decision and timestamp in the reply audit row.
   if p_result not in ('received','not_received')
      or j.bank_state <> 'review'
      or j.reply_gmail_id is distinct from p_gmail_id
      or j.reply_at is distinct from p_received_at
      or j.notice_state <> 'queued' or j.notice_claim is not null
      or j.notice_attempted_at is not null or j.notice_gmail_id is not null
      or j.notice_sent_at is not null
      or (select count(*) from public.payment_joey_replies r where r.message_id=p_id) <> 1 then
     return false;
   end if;
   update public.payment_joey_replies
      set reclassified_result=p_result,reclassified_at=now()
    where gmail_id=p_gmail_id and message_id=p_id and received_at=p_received_at
      and result='review' and reclassified_result is null and reclassified_at is null;
   if not found then return false; end if;
   update public.payment_joey_confirmations set bank_state=p_result where message_id=p_id;
   return true;
 end if;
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
