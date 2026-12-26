-- Additive draft migration; no existing business tables or prior AI ledger touched.
alter table klgcr_ai_monthly.requests drop constraint requests_feature_check;
alter table klgcr_ai_monthly.requests add constraint requests_feature_check check(feature in
 ('manager','it','maintenance','housekeeping','finance','inventory','purchasing','safety','contractor'));
create index ai_management_request_created_at on klgcr_ai_monthly.requests(created_at);
create index ai_management_request_role_created_at on klgcr_ai_monthly.requests(feature,created_at);
create or replace function public.klgcr_ai_monthly_reserve(p_feature text,p_request_key text,p_actor_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz; v_month date; v_hold numeric:=1;
  v_review boolean; v_usage numeric; v_id uuid;
begin
  if p_feature is null or p_feature not in ('manager','it','maintenance','housekeeping','finance','inventory','purchasing','safety','contractor')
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
  if (select count(*) from klgcr_ai_monthly.requests
      where created_at >= (date_trunc('day',v_now at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur'))>=18
    then return jsonb_build_object('ok',false,'reason','daily_limit'); end if;
  if (select count(*) from klgcr_ai_monthly.requests where created_at >= v_now-interval '1 minute')>=9
    then return jsonb_build_object('ok',false,'reason','rate_limited'); end if;
  select coalesce(sum(coalesce(estimated_myr,hold_myr)),0) into v_usage from klgcr_ai_monthly.requests where month=v_month;
  if v_usage+v_hold>15 then return jsonb_build_object('ok',false,'reason','budget_exhausted'); end if;
  update klgcr_ai_monthly.control set activated_at=v_now where id=true and activated_at is null;
  insert into klgcr_ai_monthly.requests(feature,request_key,month,created_at,hold_myr)
    values(p_feature,p_request_key,v_month,v_now,v_hold) returning id into v_id;
  return jsonb_build_object('ok',true,'id',v_id,'month',to_char(v_month,'YYYY-MM'),'holdMyr',v_hold);
end $$;

create or replace function public.klgcr_ai_monthly_usage()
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
    from (values ('manager'),('it'),('maintenance'),('housekeeping'),('finance'),('inventory'),('purchasing'),('safety'),('contractor')) f(feature)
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

-- Old phase 1 rows are retained but never exposed as shared model advice.
alter table public.ai_management_analyses add column agent text check(agent in
 ('manager','it','maintenance','housekeeping','finance','inventory','purchasing','safety','contractor'));
alter table public.ai_management_analyses add column role_text text check(length(role_text)<=6000);
create index ai_management_analysis_by_agent on public.ai_management_analyses(agent,requested_at desc) where agent is not null;

-- Immutable internally archived period packets. Service role can create/read only; no updates or deletes.
create table public.ai_management_period_reports(
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('daily','weekly','monthly')),
 period_start date not null, period_end date not null check(period_end>period_start),
 generated_at timestamptz not null,
 data jsonb not null check(jsonb_typeof(data)='object' and octet_length(data::text)<=100000),
 pdf_base64 text not null check(length(pdf_base64) between 100 and 1500000 and left(pdf_base64,7)='JVBERi0'),
 private_pdf_base64 text not null check(length(private_pdf_base64) between 100 and 2000000 and left(private_pdf_base64,7)='JVBERi0'),
 unique(kind,period_start,period_end)
);
create index ai_management_period_reports_recent on public.ai_management_period_reports(generated_at desc);
alter table public.ai_management_period_reports enable row level security;
revoke all on public.ai_management_period_reports from public, anon, authenticated, service_role;
grant select,insert on public.ai_management_period_reports to service_role;
create policy ai_management_reports_service_read on public.ai_management_period_reports for select to service_role using(true);
create policy ai_management_reports_service_insert on public.ai_management_period_reports for insert to service_role with check(true);
revoke all on function public.klgcr_ai_monthly_reserve(text,text,uuid),public.klgcr_ai_monthly_usage() from public,anon,authenticated;
grant execute on function public.klgcr_ai_monthly_reserve(text,text,uuid),public.klgcr_ai_monthly_usage() to service_role;

-- Current approved invoice balances, only aggregate numeric values are returned.
-- Not aged arrears, since payment due dates are not established by the snapshot.
create function public.klgcr_ai_management_invoice_balances()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 item record; line record; amount numeric; paid numeric; bill_rental numeric:=0; bill_utility numeric:=0;
 outstanding_rental numeric:=0; outstanding_utility numeric:=0;
begin
 for item in select r.id,r.kind,r.snapshot from public.billing_preview_runs r
    where r.kind in ('rental','utility') and exists(select 1 from public.billing_run_approvals a where a.run_id=r.id)
 loop
  if jsonb_typeof(item.snapshot->'lines') is distinct from 'array' then return null; end if;
  if exists(select 1 from public.billing_payment_allocations p where p.run_id=item.id
      and (p.line_index<0 or p.line_index>=jsonb_array_length(item.snapshot->'lines'))) then return null; end if;
  for line in select value, ordinality-1 as idx from jsonb_array_elements(item.snapshot->'lines') with ordinality
  loop
   if jsonb_typeof(line.value->'amount') is distinct from 'number' then return null; end if;
   amount:=(line.value->>'amount')::numeric;
   if amount<0 or amount<>round(amount,2) then return null; end if;
   select coalesce(sum(p.amount),0) into paid from public.billing_payment_allocations p where p.run_id=item.id and p.line_index=line.idx;
   if paid<0 or paid>amount or paid<>round(paid,2) then return null; end if;
   if item.kind='rental' then
    bill_rental:=bill_rental+amount;outstanding_rental:=outstanding_rental+amount-paid;
   else
    bill_utility:=bill_utility+amount;outstanding_utility:=outstanding_utility+amount-paid;
   end if;
  end loop;
 end loop;
 return jsonb_build_object('rentalBilled',bill_rental,'rentalOutstanding',outstanding_rental,'utilityBilled',bill_utility,'utilityOutstanding',outstanding_utility);
end $$;
revoke all on function public.klgcr_ai_management_invoice_balances() from public,anon,authenticated;
grant execute on function public.klgcr_ai_management_invoice_balances() to service_role;
