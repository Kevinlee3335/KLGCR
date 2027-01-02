-- 2027-01-02: Kevin approved free-tier operation after production usage was
-- matched against the unbilled Google project. Preserve the historical money
-- ledger; new attempts have zero virtual reservations (not a provider bill).
-- No provider configuration, billing, keys, business records or schedules change.
alter table klgcr_ai.requests add column request_class text
  check (request_class in ('general','meter'));
create index klgcr_ai_requests_created_at_idx on klgcr_ai.requests(created_at);
create index klgcr_ai_requests_user_created_idx on klgcr_ai.requests(user_id,created_at);

create function klgcr_ai.reserve_free_request(p_user_id uuid,p_class text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_historical numeric;
  v_id uuid;
  v_day_start timestamptz := date_trunc('day',now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles';
  v_minute integer;
  v_general_minute integer;
  v_daily integer;
  v_general_daily integer;
  v_user_limit integer;
begin
  if p_class is null or p_class not in ('general','meter') then raise exception 'Access denied'; end if;
  if not exists(select 1 from public.profiles where id=p_user_id and is_active and deleted_at is null and
    (role::text in ('admin','management_viewer') or (role::text='maintenance_staff' and id='595974ab-c1c2-4c85-8742-2baef04b459b'::uuid)))
    then raise exception 'Access denied'; end if;
  -- Retain the single shared transaction lock; never modify historic counters.
  select reserved_myr into v_historical from klgcr_ai.budget where id=1 for update;
  if v_historical is null then raise exception 'Accounting unavailable'; end if;
  if exists(select 1 from klgcr_ai.requests where user_id=p_user_id and created_at>now()-interval '10 seconds') then raise exception 'Please wait 10 seconds'; end if;
  -- Failed and pending attempts count too. Existing general 30/24h guard is
  -- retained; meters get their own 60/24h window, enough for the 24-photo cycle.
  v_user_limit := case when p_class='meter' then 60 else 30 end;
  if (select count(*) from klgcr_ai.requests where user_id=p_user_id
    and created_at>now()-interval '24 hours'
    and coalesce(request_class,'general')=p_class) >= v_user_limit
    then raise exception 'Daily limit reached'; end if;
  -- Google's currently verified limits are 15/min and 500/day (Pacific).
  -- Reserve 3/min and 50/day of the legacy app's capacity for meter OCR.
  -- Other keys share Google's project quota; Google remains authoritative.
  select count(*),count(*) filter(where coalesce(request_class,'general')='general')
    into v_minute,v_general_minute from klgcr_ai.requests where created_at>now()-interval '1 minute';
  if v_minute>=15 or (p_class='general' and v_general_minute>=12) then raise exception 'Please wait 10 seconds'; end if;
  select count(*),count(*) filter(where coalesce(request_class,'general')='general')
    into v_daily,v_general_daily from klgcr_ai.requests where created_at>=v_day_start;
  if v_daily>=500 or (p_class='general' and v_general_daily>=450) then raise exception 'Daily limit reached'; end if;
  insert into klgcr_ai.requests(user_id,reserved_myr,request_class)
    values(p_user_id,0,p_class) returning id into v_id;
  return jsonb_build_object('id',v_id,'reservedMyr',v_historical,'budgetMyr',null,'freeTier',true);
end $$;
revoke all on function klgcr_ai.reserve_free_request(uuid,text) from public,anon,authenticated,service_role;

-- Existing service-only signatures remain available for Assistant and invoices.
create or replace function public.klgcr_ai_reserve(p_user_id uuid)
returns jsonb language sql security definer set search_path='' as $$
  select klgcr_ai.reserve_free_request(p_user_id,'general');
$$;
create function public.klgcr_ai_reserve_meter(p_user_id uuid)
returns jsonb language sql security definer set search_path='' as $$
  select klgcr_ai.reserve_free_request(p_user_id,'meter');
$$;
create or replace function public.klgcr_ai_usage()
returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object('reservedMyr',reserved_myr,'budgetMyr',null,'freeTier',true,
    'requests',(select count(*) from klgcr_ai.requests),
    'tokens',(select coalesce(sum(total_tokens),0) from klgcr_ai.requests))
  from klgcr_ai.budget where id=1;
$$;
revoke all on function public.klgcr_ai_reserve(uuid),public.klgcr_ai_reserve_meter(uuid),public.klgcr_ai_usage() from public,anon,authenticated;
grant execute on function public.klgcr_ai_reserve(uuid),public.klgcr_ai_reserve_meter(uuid),public.klgcr_ai_usage() to service_role;
