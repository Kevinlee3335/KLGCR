-- Meter OCR settles measured token estimates against the EXISTING RM20 lifetime
-- ceiling. This does not reset the allowance, increase it or change chat's holds.
-- Rates: https://ai.google.dev/gemini-api/docs/pricing/ (2026-12-01),
-- Gemini 3.5 Flash-Lite USD0.30/M input, USD2.50/M output INCLUDING thoughts.
-- Fixed conservative conversion RM5/USD; estimates are NOT Google invoices.
alter table klgcr_ai.requests
  add column if not exists purpose text not null default 'legacy',
  add column if not exists model text,
  add column if not exists estimated_myr numeric,
  add column if not exists accounting_version text,
  add column if not exists safe_error_code text,
  add column if not exists settled_at timestamptz;

create or replace function public.klgcr_meter_ocr_reserve(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_spent numeric; v_id uuid;
begin
  if not exists(select 1 from public.profiles where id=p_user_id and is_active and deleted_at is null and
    (role::text in ('admin','management_viewer') or
      (role::text='maintenance_staff' and id='595974ab-c1c2-4c85-8742-2baef04b459b'::uuid))) then
    raise exception 'Access denied';
  end if;
  select reserved_myr into v_spent from klgcr_ai.budget where id=1 for update;
  if v_spent is null then raise exception 'Accounting unavailable'; end if;
  if v_spent+0.50>20 then raise exception 'RM20 budget reached'; end if;
  if exists(select 1 from klgcr_ai.requests where user_id=p_user_id and created_at>now()-interval '10 seconds') then
    raise exception 'Please wait 10 seconds';
  end if;
  if (select count(*) from klgcr_ai.requests where user_id=p_user_id and created_at>now()-interval '24 hours')>=30 then
    raise exception 'Daily limit reached';
  end if;
  update klgcr_ai.budget set reserved_myr=reserved_myr+0.50 where id=1;
  insert into klgcr_ai.requests(user_id,reserved_myr,purpose,model,accounting_version)
  values(p_user_id,0.50,'meter_ocr','gemini-3.5-flash-lite','flash-lite-20261201-rm5-estimate') returning id into v_id;
  return jsonb_build_object('id',v_id,'reservedMyr',v_spent+0.50,'budgetMyr',20);
end $$;

create or replace function public.klgcr_meter_ocr_finish(
  p_id uuid,p_prompt integer,p_output integer,p_total integer,p_state text,p_error_code text,p_usage_known boolean
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_request klgcr_ai.requests%rowtype; v_estimate numeric; v_budget numeric; v_known boolean;
begin
  -- All meter accounting uses budget -> request lock order.
  select reserved_myr into strict v_budget from klgcr_ai.budget where id=1 for update;
  select * into v_request from klgcr_ai.requests where id=p_id for update;
  if v_request.id is null or v_request.purpose<>'meter_ocr' then raise exception 'Invalid meter reservation'; end if;
  if v_request.state<>'reserved' then
    return jsonb_build_object('settled',v_request.estimated_myr is not null,'estimatedMyr',v_request.estimated_myr);
  end if;
  if p_state not in ('completed','manual','provider_error','invalid_response','timeout','failed') or p_state is null then
    raise exception 'Invalid meter outcome';
  end if;
  if p_error_code is not null and p_error_code !~ '^[a-zA-Z0-9_]{1,100}$' then raise exception 'Invalid error code'; end if;
  v_known := coalesce(p_usage_known and p_prompt>=0 and p_output>=0 and p_total>0
    and p_total::bigint=p_prompt::bigint+p_output::bigint,false);
  if v_known then
    -- Round UP to six decimal places; never claim billing precision.
    v_estimate := ceil((p_prompt::numeric*0.30+p_output::numeric*2.50)*5)/1000000;
    -- Unexpected usage cannot release its conservative hold.
    if v_estimate>v_request.reserved_myr then v_known:=false; end if;
  end if;
  update klgcr_ai.requests set prompt_tokens=p_prompt,output_tokens=p_output,total_tokens=p_total,
    state=p_state,safe_error_code=p_error_code,
    estimated_myr=case when v_known then v_estimate end,
    settled_at=case when v_known then now() end
  where id=p_id;
  if v_known then
    update klgcr_ai.budget set reserved_myr=reserved_myr-v_request.reserved_myr+v_estimate where id=1;
  end if;
  return jsonb_build_object('settled',v_known,'estimatedMyr',case when v_known then v_estimate end);
end $$;

-- Explicit one-time reconciliation only after the operator independently vets
-- model attribution. Never infer legacy model from token counts or reset budget.
-- The caller supplies the exact immutable IDs AND their observed token/state
-- fingerprint. A changed request fails the WHOLE reconciliation transaction.
create or replace function public.klgcr_reconcile_meter_ocr_usage(p_requests jsonb,p_model text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item jsonb; v_request klgcr_ai.requests%rowtype; v_estimate numeric;
  v_budget numeric; v_count integer:=0; v_release numeric:=0;
begin
  if p_model is distinct from 'gemini-3.5-flash-lite' then raise exception 'Unverified accounting model'; end if;
  if jsonb_typeof(p_requests) is distinct from 'array' or jsonb_array_length(p_requests)>100 then
    raise exception 'Invalid reconciliation manifest';
  end if;
  if (select count(*) from jsonb_array_elements(p_requests))<>(select count(distinct value->>'id') from jsonb_array_elements(p_requests)) then
    raise exception 'Duplicate reconciliation request';
  end if;
  select reserved_myr into strict v_budget from klgcr_ai.budget where id=1 for update;
  for item in select value from jsonb_array_elements(p_requests) order by value->>'id' loop
    select * into v_request from klgcr_ai.requests where id=(item->>'id')::uuid for update;
    if v_request.id is null or v_request.state is distinct from item->>'state'
      or v_request.prompt_tokens is distinct from (item->>'prompt')::integer
      or v_request.output_tokens is distinct from (item->>'output')::integer
      or v_request.total_tokens is distinct from (item->>'total')::integer
      or v_request.reserved_myr<>0.50 or v_request.state='reserved'
      or v_request.prompt_tokens<0 or v_request.output_tokens<0 or v_request.total_tokens<=0
      or v_request.total_tokens::bigint<>v_request.prompt_tokens::bigint+v_request.output_tokens::bigint
      or v_request.prompt_tokens is null or v_request.output_tokens is null or v_request.total_tokens is null then
      raise exception 'Reconciliation source changed or usage unknown';
    end if;
    if v_request.estimated_myr is not null then
      if v_request.model is distinct from p_model or v_request.accounting_version is distinct from 'flash-lite-20261201-rm5-estimate' then
        raise exception 'Reconciliation accounting conflict';
      end if;
      continue;
    end if;
    if v_request.purpose<>'legacy' or v_request.model is not null then raise exception 'Reconciliation accounting conflict'; end if;
    v_estimate:=ceil((v_request.prompt_tokens::numeric*0.30+v_request.output_tokens::numeric*2.50)*5)/1000000;
    if v_estimate>v_request.reserved_myr then raise exception 'Usage exceeds original reservation'; end if;
    update klgcr_ai.requests set model=p_model,purpose='legacy_reconciled',estimated_myr=v_estimate,
      accounting_version='flash-lite-20261201-rm5-estimate',settled_at=now() where id=v_request.id;
    v_release:=v_release+v_request.reserved_myr-v_estimate;
    v_count:=v_count+1;
  end loop;
  update klgcr_ai.budget set reserved_myr=reserved_myr-v_release where id=1;
  return jsonb_build_object('settledRequests',v_count,'releasedEstimateMyr',v_release,'reservedMyr',v_budget-v_release,'budgetMyr',20);
end $$;

revoke all on function public.klgcr_meter_ocr_reserve(uuid),
  public.klgcr_meter_ocr_finish(uuid,integer,integer,integer,text,text,boolean),
  public.klgcr_reconcile_meter_ocr_usage(jsonb,text) from public,anon,authenticated;
grant execute on function public.klgcr_meter_ocr_reserve(uuid),
  public.klgcr_meter_ocr_finish(uuid,integer,integer,integer,text,text,boolean),
  public.klgcr_reconcile_meter_ocr_usage(jsonb,text) to service_role;
