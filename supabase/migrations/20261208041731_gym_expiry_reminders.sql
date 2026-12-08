-- Owner-confirmed Non Residence expiry notices. All cash/refund records and
-- existing membership approval/receipt emails remain independent of this queue.
create table public.gym_expiry_reminder_settings (
  id boolean primary key default true check(id),
  enabled_from date not null,
  created_at timestamptz not null default now()
);
insert into public.gym_expiry_reminder_settings(id,enabled_from)
values(true,(now() at time zone 'Asia/Kuala_Lumpur')::date);

create table public.gym_access_card_returns (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.memberships(id),
  expires_on date not null,
  returned_on date not null,
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now(),
  note text not null default '' check(length(note)<=1000),
  unique(member_id,expires_on)
);

create table public.gym_expiry_reminders (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.memberships(id),
  expires_on date not null,
  period_start date not null check(extract(day from period_start)=1),
  stage text not null check(stage in ('first','final')),
  due_on date not null,
  deadline_on date not null,
  delivery_key text not null unique check(delivery_key='gym_expiry_'||id::text),
  status text not null default 'pending' check(status in ('pending','sending','sent','skipped','uncertain')),
  recipient_email text,
  subject text,
  text_body text,
  html_body text,
  content_sha256 text check(content_sha256 ~ '^[a-f0-9]{64}$'),
  attempts integer not null default 0 check(attempts>=0),
  claim_token uuid,
  lease_until timestamptz,
  send_started_at timestamptz,
  sent_at timestamptz,
  last_error text,
  delivery jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(member_id,expires_on,stage),
  check(expires_on=period_start-1),
  check(due_on=period_start+case stage when 'first' then 0 else 14 end),
  check(deadline_on=(period_start+interval '1 month'-interval '1 day')::date),
  check((recipient_email is null and subject is null and text_body is null and html_body is null and content_sha256 is null)
     or (recipient_email is not null and subject is not null and text_body is not null and html_body is not null and content_sha256 is not null)),
  check((status='sent')=(sent_at is not null))
);
create index gym_expiry_reminders_due on public.gym_expiry_reminders(status,due_on,id);
create index gym_expiry_reminders_member on public.gym_expiry_reminders(member_id,created_at desc);

create table public.gym_expiry_reminder_attempts (
  id uuid primary key,
  reminder_id uuid not null references public.gym_expiry_reminders(id),
  started_at timestamptz not null default now(),
  send_started_at timestamptz,
  finished_at timestamptz,
  outcome text not null default 'claimed' check(outcome in ('claimed','sending','pending','sent','skipped','uncertain','lease_expired')),
  error_code text,
  delivery jsonb not null default '{}'
);
create index gym_expiry_reminder_attempt_history on public.gym_expiry_reminder_attempts(reminder_id,started_at);

alter table public.gym_expiry_reminder_settings enable row level security;
alter table public.gym_access_card_returns enable row level security;
alter table public.gym_expiry_reminders enable row level security;
alter table public.gym_expiry_reminder_attempts enable row level security;
revoke all on public.gym_expiry_reminder_settings,public.gym_access_card_returns,public.gym_expiry_reminders,public.gym_expiry_reminder_attempts from public,anon,authenticated;
grant select,insert,update on public.gym_expiry_reminder_settings,public.gym_access_card_returns,public.gym_expiry_reminders,public.gym_expiry_reminder_attempts to service_role;

create function public.gym_expiry_reminder_eligibility(p_member uuid,p_expires_on date,p_period_start date)
returns text language plpgsql stable security invoker set search_path='' as $$
declare member public.memberships; latest_deposit public.deposit_receipts;
begin
  select * into member from public.memberships where id=p_member;
  if member.id is null then return 'member_missing'; end if;
  if member.member_type<>'outsider' then return 'not_non_residence'; end if;
  if member.status not in ('active','suspended') then return 'membership_not_active'; end if;
  if member.expires_on is distinct from p_expires_on or p_expires_on is distinct from p_period_start-1 then return 'renewed_or_changed'; end if;
  if exists(select 1 from public.gym_access_card_returns r where r.member_id=member.id and r.expires_on=p_expires_on) then return 'access_card_returned'; end if;
  select * into latest_deposit from public.deposit_receipts d where d.source_module='gym' and d.member_id=member.id order by d.created_at desc,d.id desc limit 1;
  if latest_deposit.id is not null and latest_deposit.status='refunded' then return 'deposit_refunded'; end if;
  if exists(select 1 from public.payment_vouchers v where v.source_module='gym' and v.member_id=member.id
      and (latest_deposit.id is null or v.deposit_receipt_id=latest_deposit.id
        or (v.origin='legacy_refund' and v.created_at>=latest_deposit.created_at))) then return 'deposit_refunded'; end if;
  if exists(select 1 from public.membership_payments p where p.member_id=member.id and p.period_start>=p_period_start and p.status='approved') then return 'renewal_approved'; end if;
  if exists(select 1 from public.membership_payments p where p.member_id=member.id and p.period_start>=p_period_start and p.status='pending_verification') then return 'renewal_payment_pending'; end if;
  -- A current-cycle request is still an Admin review item, not a reason to ask
  -- for another payment. Unrelated old pending requests do not block forever.
  if exists(select 1 from public.membership_requests r where r.member_id=member.id and r.status='pending'
      and r.request_type in ('renew','cancel') and r.created_at>=(date_trunc('month',p_expires_on::timestamp) at time zone 'Asia/Kuala_Lumpur')) then return 'membership_request_pending'; end if;
  return 'eligible';
end $$;

create function public.gym_expiry_reminder_day_allowed(p_due date,p_stage text,p_deadline date,p_day date)
returns boolean language sql stable security invoker set search_path='' as $$
  select p_day is not null and p_due<=p_day and p_day<=p_deadline
    and (p_stage='final' or p_day<p_due+14)
    and date_trunc('month',p_day::timestamp)::date=date_trunc('month',p_due::timestamp)::date
    and exists(select 1 from public.gym_expiry_reminder_settings s where s.id and s.enabled_from<=p_due)
$$;

create function public.queue_due_gym_expiry_reminders(p_day date default (now() at time zone 'Asia/Kuala_Lumpur')::date)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare period date; deadline date; stage_name text; due date; inserted integer; first_count integer:=0; final_count integer:=0; row public.gym_expiry_reminders; reason text;
begin
  if p_day is null then raise exception 'Reminder day is required'; end if;
  period:=date_trunc('month',p_day::timestamp)::date;
  deadline:=(period+interval '1 month'-interval '1 day')::date;
  for row in select * from public.gym_expiry_reminders where status='sending' and lease_until<now() for update loop
    update public.gym_expiry_reminder_attempts set finished_at=now(),outcome=case when row.send_started_at is null then 'lease_expired' else 'uncertain' end,error_code='delivery_lease_expired' where id=row.claim_token and finished_at is null;
    update public.gym_expiry_reminders set status=case when row.send_started_at is null then 'pending' else 'uncertain' end,
      claim_token=null,lease_until=null,last_error='delivery_lease_expired',updated_at=now() where id=row.id;
  end loop;
  for row in select * from public.gym_expiry_reminders where status='pending'
      and (not public.gym_expiry_reminder_day_allowed(due_on,stage,deadline_on,p_day)
        or public.gym_expiry_reminder_eligibility(member_id,expires_on,period_start)<>'eligible') for update loop
    reason:=case
      when not public.gym_expiry_reminder_day_allowed(row.due_on,row.stage,row.deadline_on,p_day) then 'outside_delivery_window'
      else public.gym_expiry_reminder_eligibility(row.member_id,row.expires_on,row.period_start) end;
    update public.gym_expiry_reminders set status=case when reason in ('renewal_payment_pending','membership_request_pending') then 'pending' else 'skipped' end,
      last_error=reason,updated_at=now() where id=row.id;
  end loop;
  foreach stage_name in array array['first','final'] loop
    due:=period+case stage_name when 'first' then 0 else 14 end;
    if public.gym_expiry_reminder_day_allowed(due,stage_name,deadline,p_day) then
      with candidates as materialized (
        select gen_random_uuid() id,m.id member_id
        from public.memberships m where m.member_type='outsider' and m.expires_on=period-1
          and public.gym_expiry_reminder_eligibility(m.id,period-1,period)='eligible'
      )
      insert into public.gym_expiry_reminders(id,member_id,expires_on,period_start,stage,due_on,deadline_on,delivery_key)
      select c.id,c.member_id,period-1,period,stage_name,due,deadline,'gym_expiry_'||c.id::text
      from candidates c
      on conflict(member_id,expires_on,stage) do nothing;
      get diagnostics inserted=row_count;
      if stage_name='first' then first_count:=inserted; else final_count:=inserted; end if;
    end if;
  end loop;
  return jsonb_build_object('date',p_day,'period_start',period,'expires_on',period-1,'deadline_on',deadline,'queued_first',first_count,'queued_final',final_count);
end $$;

create function public.claim_gym_expiry_reminder(p_id uuid,p_claim uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare row public.gym_expiry_reminders; member public.memberships; reason text; today date:=(now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  if p_claim is null then raise exception 'Delivery claim is required'; end if;
  select * into row from public.gym_expiry_reminders where id=p_id for update;
  if row.id is null or row.status not in ('pending','sending') then return null; end if;
  if row.status='sending' then
    if row.lease_until>=now() then return null; end if;
    update public.gym_expiry_reminder_attempts set finished_at=now(),outcome=case when row.send_started_at is null then 'lease_expired' else 'uncertain' end,error_code='delivery_lease_expired' where id=row.claim_token and finished_at is null;
    if row.send_started_at is not null then
      update public.gym_expiry_reminders set status='uncertain',claim_token=null,lease_until=null,last_error='delivery_lease_expired',updated_at=now() where id=row.id;
      return null;
    end if;
  end if;
  reason:=public.gym_expiry_reminder_eligibility(row.member_id,row.expires_on,row.period_start);
  if not public.gym_expiry_reminder_day_allowed(row.due_on,row.stage,row.deadline_on,today) then reason:='outside_delivery_window'; end if;
  select * into member from public.memberships where id=row.member_id;
  if row.recipient_email is not null and lower(btrim(member.email))<>lower(row.recipient_email) then reason:='recipient_changed'; end if;
  if reason<>'eligible' then
    update public.gym_expiry_reminders set status=case when reason in ('renewal_payment_pending','membership_request_pending') then 'pending' else 'skipped' end,
      claim_token=null,lease_until=null,last_error=reason,updated_at=now() where id=row.id;
    return null;
  end if;
  update public.gym_expiry_reminders set status='sending',attempts=attempts+1,claim_token=p_claim,lease_until=now()+interval '5 minutes',send_started_at=null,last_error=null,updated_at=now() where id=row.id returning * into row;
  insert into public.gym_expiry_reminder_attempts(id,reminder_id) values(p_claim,row.id);
  return to_jsonb(row)||jsonb_build_object('full_name',member.full_name,'email',member.email,'token_ciphertext',member.token_ciphertext);
end $$;

-- UTF8 byte-length prefixes make the envelope hash unambiguous even when
-- subjects and bodies contain newlines. No extension or external QR host needed.
create function public.prepare_gym_expiry_reminder(p_id uuid,p_claim uuid,p_recipient text,p_subject text,p_text text,p_html text,p_sha256 text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare row public.gym_expiry_reminders; member public.memberships; reason text; expected_hash text;
begin
  select * into row from public.gym_expiry_reminders where id=p_id for update;
  if row.id is null or row.status<>'sending' or row.claim_token is distinct from p_claim or row.lease_until<now() or row.send_started_at is not null then return false; end if;
  select * into member from public.memberships where id=row.member_id;
  reason:=public.gym_expiry_reminder_eligibility(row.member_id,row.expires_on,row.period_start);
  if reason<>'eligible' or member.email is null or lower(btrim(member.email)) is distinct from lower(btrim(p_recipient)) then
    if reason='eligible' then reason:='recipient_changed'; end if;
    update public.gym_expiry_reminders set status=case when reason in ('renewal_payment_pending','membership_request_pending') then 'pending' else 'skipped' end,
      claim_token=null,lease_until=null,last_error=reason,updated_at=now() where id=row.id;
    update public.gym_expiry_reminder_attempts set finished_at=now(),outcome=case when reason in ('renewal_payment_pending','membership_request_pending') then 'pending' else 'skipped' end,error_code=reason where id=p_claim;
    return false;
  end if;
  if p_recipient is null or length(p_recipient)>254 or p_recipient !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or p_subject is null or length(p_subject) not between 1 and 300 or p_subject ~ '[[:cntrl:]]'
    or p_text is null or octet_length(p_text) not between 1 and 262144
    or p_html is null or octet_length(p_html) not between 1 and 524288
    or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' then raise exception 'Invalid reminder envelope'; end if;
  expected_hash:=encode(sha256(convert_to(octet_length(p_recipient)::text||':'||p_recipient||octet_length(p_subject)::text||':'||p_subject||octet_length(p_text)::text||':'||p_text||octet_length(p_html)::text||':'||p_html,'UTF8')),'hex');
  if p_sha256<>expected_hash then raise exception 'Reminder envelope hash does not match'; end if;
  if row.content_sha256 is not null then
    if row.recipient_email is distinct from p_recipient or row.subject is distinct from p_subject or row.text_body is distinct from p_text or row.html_body is distinct from p_html or row.content_sha256 is distinct from p_sha256 then raise exception 'Prepared reminder envelope is immutable'; end if;
    return true;
  end if;
  update public.gym_expiry_reminders set recipient_email=p_recipient,subject=p_subject,text_body=p_text,html_body=p_html,content_sha256=p_sha256,updated_at=now() where id=row.id;
  return true;
end $$;

create function public.start_gym_expiry_reminder_send(p_id uuid,p_claim uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare row public.gym_expiry_reminders; member public.memberships; reason text; today date:=(now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  select * into row from public.gym_expiry_reminders where id=p_id for update;
  if row.id is null or row.status<>'sending' or row.claim_token is distinct from p_claim or row.lease_until<now() or row.send_started_at is not null or row.content_sha256 is null then return false; end if;
  select * into member from public.memberships where id=row.member_id;
  reason:=public.gym_expiry_reminder_eligibility(row.member_id,row.expires_on,row.period_start);
  if lower(btrim(member.email)) is distinct from lower(row.recipient_email) then reason:='recipient_changed'; end if;
  if not public.gym_expiry_reminder_day_allowed(row.due_on,row.stage,row.deadline_on,today) then reason:='outside_delivery_window'; end if;
  if reason<>'eligible' then
    update public.gym_expiry_reminders set status=case when reason in ('renewal_payment_pending','membership_request_pending') then 'pending' else 'skipped' end,
      claim_token=null,lease_until=null,last_error=reason,updated_at=now() where id=row.id;
    update public.gym_expiry_reminder_attempts set finished_at=now(),outcome=case when reason in ('renewal_payment_pending','membership_request_pending') then 'pending' else 'skipped' end,error_code=reason where id=p_claim;
    return false;
  end if;
  update public.gym_expiry_reminders set send_started_at=now(),updated_at=now() where id=row.id;
  update public.gym_expiry_reminder_attempts set send_started_at=now(),outcome='sending' where id=p_claim;
  return true;
end $$;

create function public.gym_expiry_reminder_confirmed_sent_at(p_row public.gym_expiry_reminders,p_delivery jsonb)
returns timestamptz language plpgsql stable security invoker set search_path='' as $$
declare confirmed_sent_at timestamptz;
begin
  if jsonb_typeof(p_delivery) is distinct from 'object' or p_row.send_started_at is null or p_row.content_sha256 is null or p_delivery->'ok' is distinct from 'true'::jsonb
    or p_delivery->>'status' is distinct from 'sent' or p_delivery->>'key' is distinct from p_row.delivery_key
    or p_delivery->>'to' is distinct from p_row.recipient_email
    or p_delivery->>'sender' is distinct from 'klgcr.noreply@gmail.com'
    or p_delivery->>'sha256' is distinct from p_row.content_sha256 then raise exception 'Matching gateway delivery confirmation is required'; end if;
  if coalesce(p_delivery->>'sentAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$' then raise exception 'Matching gateway delivery confirmation is required'; end if;
  begin
    confirmed_sent_at:=(p_delivery->>'sentAt')::timestamptz;
  exception when others then raise exception 'Matching gateway delivery confirmation is required'; end;
  if not isfinite(confirmed_sent_at) or confirmed_sent_at<p_row.send_started_at-interval '5 minutes' or confirmed_sent_at>now()+interval '5 minutes' then raise exception 'Matching gateway delivery confirmation is required'; end if;
  return confirmed_sent_at;
end $$;

create function public.finish_gym_expiry_reminder(p_id uuid,p_claim uuid,p_status text,p_error text default null,p_delivery jsonb default '{}')
returns boolean language plpgsql security invoker set search_path='' as $$
declare row public.gym_expiry_reminders; confirmed_sent_at timestamptz;
begin
  if p_status is null or p_status not in ('pending','sent','skipped','uncertain') or jsonb_typeof(p_delivery) is distinct from 'object' then raise exception 'Invalid reminder delivery result'; end if;
  select * into row from public.gym_expiry_reminders where id=p_id for update;
  if row.id is null or row.status<>'sending' or row.claim_token is distinct from p_claim or row.lease_until<now() then return false; end if;
  -- Only the SEND action can prove it stopped before dispatch because the
  -- gateway lock or daily quota was unavailable. Transport/provider failures,
  -- status-only responses and missing/mismatched proof remain uncertain.
  if p_status='pending' and row.send_started_at is not null and (
    row.content_sha256 is not null and row.recipient_email is not null
    and p_delivery->'ok'='false'::jsonb and p_delivery->'noSend'='true'::jsonb
    and p_delivery->>'key'=row.delivery_key and p_delivery->>'to'=row.recipient_email
    and p_delivery->>'sender'='klgcr.noreply@gmail.com' and p_delivery->>'sha256'=row.content_sha256
    and ((p_delivery->>'status'='busy' and p_delivery->>'code'='gateway_busy')
      or (p_delivery->>'status'='rejected' and p_delivery->>'code'='quota_exceeded'))
  ) is distinct from true then raise exception 'An unconfirmed send must remain uncertain'; end if;
  if p_status='sent' then confirmed_sent_at:=public.gym_expiry_reminder_confirmed_sent_at(row,p_delivery); end if;
  update public.gym_expiry_reminder_attempts set finished_at=now(),outcome=p_status,error_code=left(p_error,1000),delivery=p_delivery where id=p_claim;
  update public.gym_expiry_reminders set status=p_status,claim_token=null,lease_until=null,
    sent_at=case when p_status='sent' then confirmed_sent_at else null end,last_error=left(p_error,1000),delivery=p_delivery,updated_at=now() where id=row.id;
  return true;
end $$;

-- Recovery is a read-only gateway status check followed by this state update;
-- it is not another send attempt. Preserve the original uncertain attempt.
create function public.resolve_gym_expiry_reminder_sent(p_id uuid,p_delivery jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare row public.gym_expiry_reminders; confirmed_sent_at timestamptz;
begin
  select * into row from public.gym_expiry_reminders where id=p_id for update;
  if row.id is null or row.status<>'uncertain' then return false; end if;
  confirmed_sent_at:=public.gym_expiry_reminder_confirmed_sent_at(row,p_delivery);
  update public.gym_expiry_reminders set status='sent',sent_at=confirmed_sent_at,last_error=null,delivery=p_delivery,updated_at=now() where id=row.id;
  insert into public.membership_activity(member_id,event,details)
    values(row.member_id,'gym_expiry_reminder_delivery_confirmed',jsonb_build_object('reminder_id',row.id,'stage',row.stage,
      'delivery_key',row.delivery_key,'content_sha256',row.content_sha256,'sent_at',confirmed_sent_at,'method','gateway_status_check'));
  return true;
end $$;

create function public.record_gym_access_card_return(p_member uuid,p_actor uuid,p_returned_on date,p_note text default '')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare member public.memberships; saved public.gym_access_card_returns; today date:=(now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  if not exists(select 1 from public.profiles where id=p_actor and role='admin' and is_active and deleted_at is null) then raise exception 'Active Admin permission required'; end if;
  select * into member from public.memberships where id=p_member for update;
  if member.id is null or member.member_type<>'outsider' or member.expires_on is null then raise exception 'A Non Residence membership with an expiry is required'; end if;
  -- Imported legacy members may have actually returned a card before the
  -- membership was entered into this system; preserve that actual date.
  if p_returned_on is null or p_returned_on<'2000-01-01' or p_returned_on>today or p_note is null or length(btrim(p_note))>1000 or p_note ~ '[[:cntrl:]]' then raise exception 'Enter the actual card return date and a valid note'; end if;
  select * into saved from public.gym_access_card_returns where member_id=member.id and expires_on=member.expires_on;
  if saved.id is not null then return to_jsonb(saved); end if;
  insert into public.gym_access_card_returns(member_id,expires_on,returned_on,recorded_by,note)
    values(member.id,member.expires_on,p_returned_on,p_actor,btrim(p_note)) returning * into saved;
  insert into public.membership_activity(member_id,event,actor_id,details)
    values(member.id,'access_card_returned',p_actor,jsonb_build_object('return_id',saved.id,'expires_on',saved.expires_on,'returned_on',saved.returned_on,'note',saved.note));
  return to_jsonb(saved);
end $$;

create function public.preview_due_gym_expiry_reminders(p_day date default (now() at time zone 'Asia/Kuala_Lumpur')::date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare period date:=date_trunc('month',p_day::timestamp)::date; eligible jsonb; queued jsonb; counts jsonb; total integer;
begin
  if p_day is null then raise exception 'Reminder day is required'; end if;
  select count(*) into total from public.memberships m where m.member_type='outsider' and m.expires_on=period-1 and public.gym_expiry_reminder_eligibility(m.id,period-1,period)='eligible';
  select coalesce(jsonb_agg(to_jsonb(e)),'[]') into eligible from (
    select m.id member_id,m.full_name,m.email,m.expires_on,
      exists(select 1 from public.deposit_receipts d where d.member_id=m.id and d.source_module='gym' and d.status='held') has_held_deposit
    from public.memberships m where m.member_type='outsider' and m.expires_on=period-1 and public.gym_expiry_reminder_eligibility(m.id,period-1,period)='eligible'
    order by m.full_name,m.id limit 500) e;
  select coalesce(jsonb_agg(to_jsonb(q)),'[]') into queued from (
    select id,member_id,expires_on,period_start,stage,due_on,deadline_on,status,recipient_email,attempts,sent_at,last_error,created_at
    from public.gym_expiry_reminders where period_start=period order by due_on,created_at,id limit 500) q;
  select jsonb_build_object('pending',count(*) filter(where status='pending'),'sending',count(*) filter(where status='sending'),
    'sent',count(*) filter(where status='sent'),'skipped',count(*) filter(where status='skipped'),'uncertain',count(*) filter(where status='uncertain'))
    into counts from public.gym_expiry_reminders where period_start=period;
  return jsonb_build_object('checked_on',p_day,'timezone','Asia/Kuala_Lumpur',
    'enabled_from',(select enabled_from from public.gym_expiry_reminder_settings where id),
    'period_start',period,'expires_on',period-1,'deadline_on',(period+interval '1 month'-interval '1 day')::date,
    'first_due_on',period,'final_due_on',period+14,'eligible_count',total,'eligible',eligible,'queue',queued,'queue_counts',counts);
end $$;

create function public.protect_gym_expiry_reminder() returns trigger language plpgsql security invoker set search_path='' as $$
declare confirmed_sent_at timestamptz;
begin
  if tg_op='DELETE' then raise exception 'Reminder audit records are immutable'; end if;
  if (new.id,new.member_id,new.expires_on,new.period_start,new.stage,new.due_on,new.deadline_on,new.delivery_key,new.created_at)
    is distinct from (old.id,old.member_id,old.expires_on,old.period_start,old.stage,old.due_on,old.deadline_on,old.delivery_key,old.created_at) then raise exception 'Reminder identity is immutable'; end if;
  if old.content_sha256 is not null and (new.recipient_email,new.subject,new.text_body,new.html_body,new.content_sha256)
    is distinct from (old.recipient_email,old.subject,old.text_body,old.html_body,old.content_sha256) then raise exception 'Prepared reminder envelope is immutable'; end if;
  if old.status='uncertain' and new.status='sent' then
    confirmed_sent_at:=public.gym_expiry_reminder_confirmed_sent_at(old,new.delivery);
    if (new.attempts,new.claim_token,new.lease_until,new.send_started_at) is distinct from (old.attempts,old.claim_token,old.lease_until,old.send_started_at)
      or new.sent_at is distinct from confirmed_sent_at or new.last_error is not null then raise exception 'Final reminder delivery records are immutable'; end if;
    return new;
  end if;
  if old.status in ('sent','skipped','uncertain') and new is distinct from old then raise exception 'Final reminder delivery records are immutable'; end if;
  return new;
end $$;
create trigger protect_gym_expiry_reminder before update or delete on public.gym_expiry_reminders for each row execute function public.protect_gym_expiry_reminder();

create function public.protect_gym_card_return() returns trigger language plpgsql security invoker set search_path='' as $$
begin raise exception 'Access card return records are immutable'; end $$;
create trigger protect_gym_card_return before update or delete on public.gym_access_card_returns for each row execute function public.protect_gym_card_return();

revoke all on function public.gym_expiry_reminder_eligibility(uuid,date,date),public.gym_expiry_reminder_day_allowed(date,text,date,date),
  public.queue_due_gym_expiry_reminders(date),public.claim_gym_expiry_reminder(uuid,uuid),
  public.prepare_gym_expiry_reminder(uuid,uuid,text,text,text,text,text),public.start_gym_expiry_reminder_send(uuid,uuid),
  public.finish_gym_expiry_reminder(uuid,uuid,text,text,jsonb),public.resolve_gym_expiry_reminder_sent(uuid,jsonb),
  public.gym_expiry_reminder_confirmed_sent_at(public.gym_expiry_reminders,jsonb),public.record_gym_access_card_return(uuid,uuid,date,text),
  public.preview_due_gym_expiry_reminders(date),public.protect_gym_expiry_reminder(),public.protect_gym_card_return() from public,anon,authenticated;
grant execute on function public.gym_expiry_reminder_eligibility(uuid,date,date),public.gym_expiry_reminder_day_allowed(date,text,date,date),
  public.queue_due_gym_expiry_reminders(date),public.claim_gym_expiry_reminder(uuid,uuid),
  public.prepare_gym_expiry_reminder(uuid,uuid,text,text,text,text,text),public.start_gym_expiry_reminder_send(uuid,uuid),
  public.finish_gym_expiry_reminder(uuid,uuid,text,text,jsonb),public.resolve_gym_expiry_reminder_sent(uuid,jsonb),
  public.gym_expiry_reminder_confirmed_sent_at(public.gym_expiry_reminders,jsonb),public.record_gym_access_card_return(uuid,uuid,date,text),
  public.preview_due_gym_expiry_reminders(date),public.protect_gym_expiry_reminder(),public.protect_gym_card_return() to service_role;
