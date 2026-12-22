-- Explicit email acknowledgement is per recipient, not a business workflow decision.
-- Pre-existing read flags remain historical; opening an email is not acknowledgement.
alter table public.supplier_email_reads add column acknowledged_at timestamptz;

-- Preserve existing read-flag writes without allowing user-supplied acknowledgement timestamps.
revoke insert on public.supplier_email_reads from authenticated;
grant insert (message_id, user_id, read_at) on public.supplier_email_reads to authenticated;

-- The outbox and payment/receipt tables are service-only. Keep the privileged
-- implementation out of the exposed API schema; the public RPC is an invoker.
create schema incoming_mail_private;
revoke all on schema incoming_mail_private from public, anon, authenticated;
grant usage on schema incoming_mail_private to authenticated;

create function incoming_mail_private.acknowledge_incoming_email(p_source_kind text, p_source_id text)
returns uuid[] language plpgsql security definer set search_path='' as $$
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

  -- The original queue inserts an app notification with the same UUID as its
  -- private outbox event. Match that durable source identity and the actor,
  -- never a shared link (such as the receipt archive) or a business review type.
  select coalesce(array_agg(n.id order by n.id),array[]::uuid[]) into v_ids
  from public.app_notifications n
  join public.incoming_mail_push_outbox o on o.id=n.id and o.recipient_id=n.recipient_id
  where o.source_kind=p_source_kind and o.source_id=v_source and n.recipient_id=v_actor
    and n.type='incoming_email';

  update public.app_notifications n set read_at=v_at
    where n.id=any(v_ids) and n.recipient_id=v_actor and n.type='incoming_email' and n.read_at is null;

  -- Acceptance history stays intact. Cancel only this recipient's undelivered
  -- arrival retry (an already in-flight provider request cannot be recalled).
  update public.incoming_mail_push_outbox o
    set cancelled_at=v_at,locked_until=null,claim_token=null,last_error='Incoming email acknowledged by recipient'
    where o.source_kind=p_source_kind and o.source_id=v_source and o.recipient_id=v_actor
      and o.push_accepted_at is null and o.cancelled_at is null;

  return v_ids;
end;
$$;
revoke all on function incoming_mail_private.acknowledge_incoming_email(text,text) from public,anon,authenticated;
grant execute on function incoming_mail_private.acknowledge_incoming_email(text,text) to authenticated;

create function public.acknowledge_incoming_email(p_source_kind text,p_source_id text)
returns uuid[] language sql security invoker set search_path='' as $$
  select incoming_mail_private.acknowledge_incoming_email(p_source_kind,p_source_id);
$$;
revoke all on function public.acknowledge_incoming_email(text,text) from public,anon,authenticated;
grant execute on function public.acknowledge_incoming_email(text,text) to authenticated;
