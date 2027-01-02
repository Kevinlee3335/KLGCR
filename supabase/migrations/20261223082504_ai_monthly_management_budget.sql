-- KLGCR: separate monthly internal allowance for the two read-only management
-- agents ONLY. Existing OCR, Invoice and Assistant allowance and records are untouched.
-- An estimate made from measured tokens is not an actual provider invoice.
-- Activate only when the server feature and verified provider billing are enabled.
create schema klgcr_ai_monthly;
revoke all on schema klgcr_ai_monthly from public, anon, authenticated, service_role;

create table klgcr_ai_monthly.control (
  id boolean primary key default true check (id),
  activated_at timestamptz,
  review_required boolean not null default false
);
insert into klgcr_ai_monthly.control(id) values (true);

create table klgcr_ai_monthly.requests (
  id uuid primary key default gen_random_uuid(),
  feature text not null check(feature in ('manager','it')),
  request_key text not null check(length(request_key) between 1 and 160),
  month date not null check(extract(day from month)=1),
  created_at timestamptz not null default clock_timestamp(),
  hold_myr numeric(12,4) not null check(hold_myr > 0 and hold_myr <= 15),
  estimated_myr numeric(18,4) check(estimated_myr >= 0),
  provider_model text not null default 'gemini-3.5-flash-lite' check(provider_model='gemini-3.5-flash-lite'),
  prompt_tokens integer check(prompt_tokens >= 0),
  output_tokens integer check(output_tokens >= 0),
  total_tokens integer check(total_tokens >= 0),
  state text not null default 'reserved' check(state in ('reserved','completed','failed','unverified')),
  settled_at timestamptz,
  unique(feature, request_key)
);
create index ai_monthly_requests_month on klgcr_ai_monthly.requests(month);
alter table klgcr_ai_monthly.control enable row level security;
alter table klgcr_ai_monthly.requests enable row level security;
revoke all on all tables in schema klgcr_ai_monthly from public, anon, authenticated, service_role;

-- Serialize agent reservations and settlements through one private control row.
-- No calls to, locks on, or writes to the original shared AI allowance.
create function public.klgcr_ai_monthly_reserve(p_feature text,p_request_key text,p_actor_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz; v_month date; v_hold numeric:=1;
  v_review boolean; v_usage numeric; v_id uuid;
begin
  if p_feature is null or p_feature not in ('manager','it')
    or p_request_key is null or p_request_key !~ '^[A-Za-z0-9_.:-]{1,160}$'
    then return jsonb_build_object('ok',false,'reason','invalid'); end if;
  if p_actor_id is not null then
    return jsonb_build_object('ok',false,'reason','access_denied');
  end if;
  select review_required into v_review from klgcr_ai_monthly.control where id=true for update;
  if not found then return jsonb_build_object('ok',false,'reason','unavailable'); end if;
  if v_review then return jsonb_build_object('ok',false,'reason','review_required'); end if;
  if exists(select 1 from klgcr_ai_monthly.requests where feature=p_feature and request_key=p_request_key)
    then return jsonb_build_object('ok',false,'reason','duplicate'); end if;

  v_now:=clock_timestamp();
  v_month:=date_trunc('month',v_now at time zone 'Asia/Kuala_Lumpur')::date;
  -- Hard maximum of two reserved model calls per role per MYT day, even
  -- if worker retries or a new caller uses a different request key.
  if (select count(*) from klgcr_ai_monthly.requests where feature=p_feature
      and created_at >= (date_trunc('day',v_now at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur'))>=2
    then return jsonb_build_object('ok',false,'reason','daily_limit'); end if;
  select coalesce(sum(coalesce(estimated_myr,hold_myr)),0) into v_usage from klgcr_ai_monthly.requests where month=v_month;
  if v_usage+v_hold>15 then return jsonb_build_object('ok',false,'reason','budget_exhausted'); end if;
  update klgcr_ai_monthly.control set activated_at=v_now where id=true and activated_at is null;
  insert into klgcr_ai_monthly.requests(feature,request_key,month,created_at,hold_myr)
    values(p_feature,p_request_key,v_month,v_now,v_hold) returning id into v_id;
  return jsonb_build_object('ok',true,'id',v_id,'month',to_char(v_month,'YYYY-MM'),'holdMyr',v_hold);
end $$;

-- Unknown/timeout/malformed token usage retains its full hold. For coherent
-- measured usage count both returned and reasoning output tokens, conservatively
-- treating all input as uncached. If our hold is exceeded, retain the actual
-- measured-price estimate and freeze NEW calls for operator billing review
-- rather than conceal the excess or silently increase the cap.
create function public.klgcr_ai_monthly_finish(p_id uuid,p_prompt integer,p_output integer,p_total integer,p_state text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_hold numeric; v_state text; v_estimate numeric; v_valid boolean;
begin
  if p_state is null or p_state not in ('completed','failed') then return false; end if;
  perform id from klgcr_ai_monthly.control where id=true for update;
  if not found then return false; end if;
  select hold_myr,state into v_hold,v_state from klgcr_ai_monthly.requests where id=p_id for update;
  if not found or v_state<>'reserved' then return false; end if;
  v_valid:=coalesce(p_prompt>=0 and p_output>=0 and p_total>0
    and p_prompt::bigint+p_output::bigint=p_total::bigint,false);
  if not v_valid then
    update klgcr_ai_monthly.requests set state='unverified',settled_at=clock_timestamp() where id=p_id;
    return false;
  end if;
  -- Provisional conservative rate: verify actual Google model pricing/billing before activation.
  v_estimate:=ceil(((p_prompt::numeric*0.30+p_output::numeric*2.50)/1000000)*5*10000)/10000;
  update klgcr_ai_monthly.requests set prompt_tokens=p_prompt,output_tokens=p_output,total_tokens=p_total,
    estimated_myr=v_estimate,state=p_state,settled_at=clock_timestamp() where id=p_id;
  if v_estimate>v_hold then update klgcr_ai_monthly.control set review_required=true where id=true; end if;
  return true;
end $$;

-- Read current MYT-month reservations without writing, reserving, topping up
-- or changing the original OCR/Invoice/Assistant lifetime ledger.
create function public.klgcr_ai_monthly_usage()
returns jsonb language sql security definer set search_path='' as $$
  with context as (
    select date_trunc('month',clock_timestamp() at time zone 'Asia/Kuala_Lumpur')::date as month,
      review_required from klgcr_ai_monthly.control where id=true
  ), totals as (
    select c.month,c.review_required,
      coalesce(sum(r.hold_myr) filter(where r.estimated_myr is null),0) held,
      coalesce(sum(r.estimated_myr),0) estimated,
      count(r.id) requests,coalesce(sum(r.total_tokens),0) tokens
    from context c left join klgcr_ai_monthly.requests r on r.month=c.month
    group by c.month,c.review_required
  ), features as (
    select f.feature,
      coalesce(sum(r.hold_myr) filter(where r.estimated_myr is null),0) held,
      coalesce(sum(r.estimated_myr),0) estimated,
      count(r.id) requests,coalesce(sum(r.total_tokens),0) tokens
    from (values ('manager'),('it')) f(feature)
      cross join context c left join klgcr_ai_monthly.requests r on r.month=c.month and r.feature=f.feature
    group by f.feature
  )
  select jsonb_build_object('month',to_char(t.month,'YYYY-MM'),'budgetMyr',15,
    'heldMyr',t.held,'estimatedMyr',t.estimated,
    'availableMyr',case when t.review_required then 0 else greatest(0,15-t.held-t.estimated) end,
    'requests',t.requests,'tokens',t.tokens,'reviewRequired',t.review_required,
    'byFeature',(select jsonb_object_agg(feature,jsonb_build_object('heldMyr',held,'estimatedMyr',estimated,
      'requests',requests,'tokens',tokens)) from features))
  from totals t
$$;
revoke all on function public.klgcr_ai_monthly_reserve(text,text,uuid),
  public.klgcr_ai_monthly_finish(uuid,integer,integer,integer,text), public.klgcr_ai_monthly_usage()
  from public, anon, authenticated;
grant execute on function public.klgcr_ai_monthly_reserve(text,text,uuid),
  public.klgcr_ai_monthly_finish(uuid,integer,integer,integer,text), public.klgcr_ai_monthly_usage()
  to service_role;
