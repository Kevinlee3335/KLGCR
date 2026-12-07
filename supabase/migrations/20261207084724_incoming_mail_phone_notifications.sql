-- Queue only newly ingested mail. Historical records and approval events are untouched.
create table public.incoming_mail_push_outbox (
  id uuid primary key default gen_random_uuid(),
  source_kind text not null check (source_kind in ('payment','supplier','unifi_receipt')),
  source_id text not null,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null,
  href text not null check (href like '/%' and href not like '//%'),
  created_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  attempts integer not null default 0,
  claim_token uuid,
  locked_until timestamptz,
  push_accepted_at timestamptz,
  cancelled_at timestamptz,
  last_error text,
  unique(source_kind,source_id,recipient_id)
);
alter table public.incoming_mail_push_outbox enable row level security;
revoke all on public.incoming_mail_push_outbox from public,anon,authenticated;
grant select,insert,update on public.incoming_mail_push_outbox to service_role;
create index incoming_mail_push_due on public.incoming_mail_push_outbox(next_attempt_at,created_at)
  where push_accepted_at is null and cancelled_at is null;

create function public.queue_incoming_mail_notice() returns trigger
language plpgsql security invoker set search_path='' as $$
declare v_source_kind text; v_source_id text; heading text; detail text; link text; entity uuid;
begin
  if tg_table_name='payment_mail_messages' then
    if new.ingestion_completed_at is null or new.status not in ('pending_verification','needs_review','duplicate') then return new; end if;
    if tg_op='UPDATE' then
      if old.ingestion_completed_at is not null then return new; end if;
    end if;
    v_source_kind:='payment';v_source_id:=new.id::text;entity:=new.id;
    heading:='New payment email';
    detail:='A payment email is ready for review. Check the original proof and actual bank receipt before verifying.';
    if new.status='duplicate' then
      heading:='Duplicate payment proof email';
      detail:='An incoming email contains an already verified proof. Review the existing record; do not create another payment.';
    end if;
    link:='/admin/payment-verification?id='||new.id::text;
  elsif tg_table_name='supplier_emails' then
    v_source_kind:='supplier';v_source_id:=new.id;entity:=null;
    heading:='New supplier email';detail:='A supplier email has arrived in Documents. Open it to review the message and attachments.';
    link:='/documents/suppliers/'||new.company||'/emails/'||new.id;
  elsif tg_table_name='unifi_payment_receipts' then
    v_source_kind:='unifi_receipt';v_source_id:=new.id::text;entity:=new.id;
    heading:='New TM Unifi receipt email';detail:='An incoming TM Unifi payment receipt has been archived. Open Documents to review it.';
    link:='/documents/unifi-receipts';
  else
    raise exception 'Unsupported incoming email source';
  end if;
  with queued as (
    insert into public.incoming_mail_push_outbox(source_kind,source_id,recipient_id,title,body,href)
    select v_source_kind,v_source_id,p.id,heading,detail,link from public.profiles p
    where p.role::text='admin' and p.is_active and p.deleted_at is null
    on conflict(source_kind,source_id,recipient_id) do nothing
    returning id,recipient_id,title,body,href
  )
  insert into public.app_notifications(id,recipient_id,type,title,body,href,entity_id)
  select id,recipient_id,'incoming_email',title,body,href,entity from queued;
  return new;
end;
$$;
revoke all on function public.queue_incoming_mail_notice() from public,anon,authenticated;
grant execute on function public.queue_incoming_mail_notice() to service_role;
create trigger payment_mail_arrival_notice after insert or update of ingestion_completed_at on public.payment_mail_messages
  for each row execute function public.queue_incoming_mail_notice();
create trigger supplier_mail_arrival_notice after insert on public.supplier_emails
  for each row execute function public.queue_incoming_mail_notice();
create trigger unifi_receipt_arrival_notice after insert on public.unifi_payment_receipts
  for each row execute function public.queue_incoming_mail_notice();

create function public.claim_incoming_mail_push(p_id uuid,p_token uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
declare e public.incoming_mail_push_outbox%rowtype;
begin
  if p_token is null then raise exception 'Claim token required'; end if;
  select * into e from public.incoming_mail_push_outbox where id=p_id for update;
  if not found or e.push_accepted_at is not null or e.cancelled_at is not null
    or e.next_attempt_at>clock_timestamp() or e.locked_until>clock_timestamp() then return false; end if;
  if not exists(select 1 from public.profiles p where p.id=e.recipient_id and p.role::text='admin' and p.is_active and p.deleted_at is null) then
    update public.incoming_mail_push_outbox set cancelled_at=clock_timestamp(),last_error='Recipient no longer authorized',locked_until=null where id=p_id;
    return false;
  end if;
  update public.incoming_mail_push_outbox set claim_token=p_token,locked_until=clock_timestamp()+interval '2 minutes',attempts=attempts+1 where id=p_id;
  return true;
end;
$$;
revoke all on function public.claim_incoming_mail_push(uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_incoming_mail_push(uuid,uuid) to service_role;
