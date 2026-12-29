-- 2026-12-29: one genuine Admin acknowledgement clears the exact arrival for all Admins.
-- Preserve personal read history, business workflow state, originals and accepted push records.
create table incoming_mail_private.team_acknowledgements (
  source_kind text not null check (source_kind in ('supplier','payment','unifi_receipt')),
  source_id text not null,
  acknowledged_by uuid not null,
  acknowledged_at timestamptz not null,
  evidence text not null check (evidence in ('explicit_acknowledgement','supplier_acknowledged_at','legacy_cancelled_retry')),
  primary key(source_kind,source_id)
);
alter table incoming_mail_private.team_acknowledgements enable row level security;
revoke all on table incoming_mail_private.team_acknowledgements from public,anon,authenticated;

-- Only exact source identities from the existing private arrival outbox qualify.
-- This owner-only helper is invoked by the existing role-checked definer RPC.
create function incoming_mail_private.dismiss_team_incoming_notice(p_kind text,p_id text)
returns void language plpgsql security invoker set search_path='' as $$
declare v_at timestamptz;
begin
  select acknowledged_at into v_at from incoming_mail_private.team_acknowledgements
   where source_kind=p_kind and source_id=p_id;
  if not found then return; end if;
  update public.app_notifications n
  set read_at=greatest(n.created_at,v_at)
  from public.incoming_mail_push_outbox o
  where n.id=o.id and n.recipient_id=o.recipient_id and n.type='incoming_email'
    and o.source_kind=p_kind and o.source_id=p_id and n.read_at is null;
  update public.incoming_mail_push_outbox o
    set cancelled_at=greatest(o.created_at,v_at),locked_until=null,claim_token=null,
        last_error='Incoming email acknowledged by Admin team'
    where o.source_kind=p_kind and o.source_id=p_id
      and o.push_accepted_at is null and o.cancelled_at is null;
end;
$$;
revoke all on function incoming_mail_private.dismiss_team_incoming_notice(text,text) from public,anon,authenticated;

-- Backfill only genuine historical acknowledgement evidence. A normal bell
-- read, supplier viewed flag, historical suppression or payment verification
-- is not evidence of explicit acknowledgement. Do not queue supplier replies.
with evidence as (
  select 'supplier'::text as source_kind,message_id as source_id,user_id as actor,acknowledged_at as at,
         'supplier_acknowledged_at'::text as evidence
  from public.supplier_email_reads where acknowledged_at is not null
  union all
  select source_kind,source_id,recipient_id,cancelled_at,'legacy_cancelled_retry'
  from public.incoming_mail_push_outbox
  where last_error='Incoming email acknowledged by recipient' and cancelled_at is not null
), firsts as (
  select distinct on(source_kind,source_id) source_kind,source_id,actor,at,evidence
  from evidence order by source_kind,source_id,at,actor,evidence desc
)
insert into incoming_mail_private.team_acknowledgements(source_kind,source_id,acknowledged_by,acknowledged_at,evidence)
select source_kind,source_id,actor,at,evidence from firsts
on conflict(source_kind,source_id) do nothing;

do $$declare x record; begin
  for x in select source_kind,source_id from incoming_mail_private.team_acknowledgements loop
    perform incoming_mail_private.dismiss_team_incoming_notice(x.source_kind,x.source_id);
  end loop;
end$$;

CREATE OR REPLACE FUNCTION incoming_mail_private.acknowledge_incoming_email(p_source_kind text, p_source_id text)
 RETURNS uuid[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_source text;
  v_at timestamptz := clock_timestamp();
  v_ids uuid[];
begin
  if v_actor is null or not exists (
    select 1 from public.profiles p
    where p.id = v_actor and p.role::text = 'admin' and p.is_active and p.deleted_at is null
  ) then
    raise exception 'Only an active Admin may acknowledge incoming email' using errcode='42501';
  end if;

  -- Validate and canonicalize source IDs against the exact original archive.
  -- No generic href, company, amount, status or user ID is accepted from callers.
  if p_source_kind = 'supplier' then
    if p_source_id is null or p_source_id !~ '^[0-9a-f]{10,40}$' then
      raise exception 'Invalid email identifier' using errcode='22023';
    end if;
    v_source := p_source_id;
    if not exists(select 1 from public.supplier_emails s where s.id=v_source) then
      raise exception 'Email not found' using errcode='22023';
    end if;
    -- The first viewed/read time is retained; historic reads are never silently acknowledged.
    insert into public.supplier_email_reads as r(message_id,user_id,read_at,acknowledged_at)
    values(v_source,v_actor,v_at,v_at)
    on conflict(user_id,message_id) do update set acknowledged_at=excluded.acknowledged_at
      where r.acknowledged_at is null;
  elsif p_source_kind in ('payment','unifi_receipt') then
    if p_source_id is null or p_source_id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      raise exception 'Invalid email identifier' using errcode='22023';
    end if;
    v_source := (p_source_id::uuid)::text;
    if p_source_kind = 'payment' then
      if not exists(select 1 from public.payment_mail_messages m where m.id=v_source::uuid) then
        raise exception 'Email not found' using errcode='22023';
      end if;
    else
      if not exists(select 1 from public.unifi_payment_receipts r where r.id=v_source::uuid) then
        raise exception 'Email not found' using errcode='22023';
      end if;
    end if;
  else
    raise exception 'Unsupported email source' using errcode='22023';
  end if;

  -- First explicit acknowledgement is durable, even for a previously read or
  -- already-pushed alert. Concurrent clicks retain the first genuine actor.
  insert into incoming_mail_private.team_acknowledgements
    (source_kind,source_id,acknowledged_by,acknowledged_at,evidence)
  values(p_source_kind,v_source,v_actor,v_at,'explicit_acknowledgement')
  on conflict(source_kind,source_id) do nothing;

  -- Return only the caller's notification IDs to the existing client. The
  -- server clears every exact arrival recipient; Realtime updates their feeds.
  select coalesce(array_agg(n.id order by n.id),array[]::uuid[]) into v_ids
  from public.app_notifications n
  join public.incoming_mail_push_outbox o on o.id=n.id and o.recipient_id=n.recipient_id
  where o.source_kind=p_source_kind and o.source_id=v_source and n.recipient_id=v_actor
    and n.type='incoming_email';

  perform incoming_mail_private.dismiss_team_incoming_notice(p_source_kind,v_source);
  return v_ids;
end;
$function$;

