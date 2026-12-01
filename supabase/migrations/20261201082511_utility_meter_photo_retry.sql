-- Retry existing evidence without rewriting the photograph or clearing a correction.
-- Requests are private, durable and idempotent; provider work happens server-side.
create table public.utility_meter_photo_retries (
 request_id uuid primary key,
 period text not null,
 account_id text not null,
 meter_id text not null,
 actor_id uuid not null,
 automatic boolean not null default false,
 capture_revision integer not null,
 source_hash text not null,
 photo_hash text not null,
 source_run_id uuid,
 status text not null check (status in ('pending','read','manual','unavailable','superseded')),
 reading numeric,
 error_code text check (error_code in ('configuration','accounting','budget','rate_limit','provider','invalid_response','timeout','reading_failed','expired')),
 started_at timestamptz not null default now(),
 finished_at timestamptz,
 revision integer not null
);
create unique index utility_meter_photo_retries_one_pending
 on public.utility_meter_photo_retries(period,account_id,meter_id) where status='pending';
alter table public.utility_meter_photo_retries enable row level security;
revoke all on public.utility_meter_photo_retries from public,anon,authenticated;
grant select,insert,update on public.utility_meter_photo_retries to service_role;

create function public.start_utility_meter_photo_retry(
 p_period text,p_account_id text,p_meter_id text,p_request_id uuid,p_user_id uuid,p_automatic boolean default false
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 settings_config jsonb; settings_revision integer; account jsonb; meter jsonb;
 prior public.utility_meter_photo_retries%rowtype; active public.utility_meter_photo_retries%rowtype;
 original public.utility_meter_photo_readings%rowtype; original_saved_at timestamptz;
 photo_fingerprint text;
begin
 if not exists(select 1 from public.profiles where id=p_user_id and role::text='admin' and is_active and deleted_at is null) then
  raise exception 'Access denied';
 end if;
 -- All photo capture, retry and finish paths lock the settings row first.
 select config,revision into strict settings_config,settings_revision from public.billing_preview_settings where id=1 for update;
 select * into prior from public.utility_meter_photo_retries where request_id=p_request_id;
 if prior.request_id is not null then
  if prior.period is distinct from p_period or prior.account_id is distinct from p_account_id
   or prior.meter_id is distinct from p_meter_id or prior.actor_id is distinct from p_user_id then
   return jsonb_build_object('status','request_mismatch');
  end if;
  return jsonb_build_object('status',prior.status,'requestId',prior.request_id,'reading',prior.reading,
   'revision',prior.revision,'errorCode',prior.error_code);
 end if;
 if p_period is distinct from to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM')
  or settings_config->>'utilityPeriod' is distinct from p_period then
  return jsonb_build_object('status','month_changed');
 end if;
 select value into account from jsonb_array_elements(settings_config->'utilityAccounts') where value->>'id'=p_account_id limit 1;
 if account is null or p_period < account->>'first' or (account ? 'termination' and p_period > case
  when right(account#>>'{termination,date}',3)='-01' then left(account#>>'{termination,date}',7)
  else to_char(date_trunc('month',(account#>>'{termination,date}')::date::timestamp)+interval '1 month','YYYY-MM') end) then
  return jsonb_build_object('status','meter_missing');
 end if;
 select value into meter from jsonb_array_elements(account->'meters') where value->>'id'=p_meter_id limit 1;
 if meter is null then return jsonb_build_object('status','meter_missing'); end if;
 if meter->>'curr' is not null or coalesce((meter->>'confirmed')::boolean,false) then
  return jsonb_build_object('status','kept','revision',settings_revision);
 end if;
 if coalesce(meter->>'photo','') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'
  or length(meter->>'photo')>220000 or left(coalesce(meter->>'currentDate',''),7) is distinct from p_period then
  return jsonb_build_object('status','photo_missing');
 end if;
 update public.utility_meter_photo_retries set status='superseded',error_code='expired',finished_at=now()
  where period=p_period and account_id=p_account_id and meter_id=p_meter_id and status='pending' and started_at<now()-interval '2 minutes';
 select * into active from public.utility_meter_photo_retries
  where period=p_period and account_id=p_account_id and meter_id=p_meter_id and status='pending';
 if active.request_id is not null then
  return jsonb_build_object('status','pending','requestId',active.request_id,'revision',active.revision);
 end if;
 select * into original from public.utility_meter_photo_readings where period=p_period and account_id=p_account_id and meter_id=p_meter_id;
 if original.status='pending' then
  select saved_at into original_saved_at from public.utility_reading_revisions where revision=original.capture_revision;
  if original_saved_at>now()-interval '2 minutes' then
   return jsonb_build_object('status','pending','runId',original.run_id,'revision',settings_revision);
  end if;
 end if;
 photo_fingerprint:=md5(meter->>'photo');
 if p_automatic and (select count(*) from public.utility_meter_photo_retries
  where period=p_period and account_id=p_account_id and meter_id=p_meter_id and photo_hash=photo_fingerprint and automatic)>=2 then
  return jsonb_build_object('status','retry_limit');
 end if;
 insert into public.utility_meter_photo_retries(request_id,period,account_id,meter_id,actor_id,automatic,capture_revision,
  source_hash,photo_hash,source_run_id,status,revision)
 values(p_request_id,p_period,p_account_id,p_meter_id,p_user_id,p_automatic,settings_revision,md5(meter::text),photo_fingerprint,original.run_id,'pending',settings_revision);
 return jsonb_build_object('status','claimed','requestId',p_request_id,'period',p_period,'revision',settings_revision,'meter',meter);
end;
$$;

create function public.finish_utility_meter_photo_retry(
 p_request_id uuid,p_user_id uuid,p_status text,p_reading numeric,p_error_code text default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 settings_config jsonb; settings_revision integer; attempt public.utility_meter_photo_retries%rowtype;
 current_meter jsonb; meter_path text[]; outcome text; final_reading numeric; current_run_id uuid;
begin
 if not exists(select 1 from public.profiles where id=p_user_id and role::text='admin' and is_active and deleted_at is null) then
  raise exception 'Access denied';
 end if;
 if p_status not in ('read','manual','unavailable') then raise exception 'Invalid retry result'; end if;
 if p_error_code is not null and p_error_code not in ('configuration','accounting','budget','rate_limit','provider','invalid_response','timeout','reading_failed') then
  raise exception 'Invalid retry reason';
 end if;
 select config,revision into strict settings_config,settings_revision from public.billing_preview_settings where id=1 for update;
 select * into attempt from public.utility_meter_photo_retries where request_id=p_request_id and actor_id=p_user_id;
 if attempt.request_id is null then return jsonb_build_object('status','superseded'); end if;
 if attempt.status<>'pending' then
  return jsonb_build_object('status',attempt.status,'requestId',attempt.request_id,'reading',attempt.reading,'revision',attempt.revision,'errorCode',attempt.error_code);
 end if;
 select meter.value,array['utilityAccounts',(account.ordinality-1)::text,'meters',(meter.ordinality-1)::text]
 into current_meter,meter_path from jsonb_array_elements(settings_config->'utilityAccounts') with ordinality as account
 cross join lateral jsonb_array_elements(account.value->'meters') with ordinality as meter
 where account.value->>'id'=attempt.account_id and meter.value->>'id'=attempt.meter_id limit 1;
 select run_id into current_run_id from public.utility_meter_photo_readings where period=attempt.period and account_id=attempt.account_id and meter_id=attempt.meter_id;
 if current_run_id is distinct from attempt.source_run_id
  or settings_config->>'utilityPeriod' is distinct from attempt.period
  or attempt.period is distinct from to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM')
  or current_meter is null or md5(current_meter::text) is distinct from attempt.source_hash
  or current_meter->>'curr' is not null or coalesce((current_meter->>'confirmed')::boolean,false)
  or attempt.started_at<now()-interval '2 minutes' then
  outcome:='superseded';
 elsif p_status='read' and p_reading between coalesce((current_meter->>'prev')::numeric,0) and 1000000000 and p_reading=trunc(p_reading) then
  outcome:='read'; final_reading:=p_reading;
  update public.billing_preview_settings set config=jsonb_set(config,meter_path,current_meter||jsonb_build_object('curr',p_reading,'confirmed',false)),
   revision=revision+1,updated_by=p_user_id,updated_at=now() where id=1 returning revision into settings_revision;
 elsif p_status='unavailable' then outcome:='unavailable';
 else outcome:='manual';
 end if;
 update public.utility_meter_photo_retries set status=outcome,reading=final_reading,revision=settings_revision,
  error_code=case when outcome='unavailable' then p_error_code end,finished_at=now() where request_id=p_request_id;
 -- Keep staff polling/list status aligned, retaining the source run in the retry audit.
 -- An in-flight replacement has a different source snapshot and is rejected above.
 if outcome in ('read','manual','unavailable') then
  insert into public.utility_meter_photo_readings(period,account_id,meter_id,run_id,capture_revision,revision,status,reading)
  values(attempt.period,attempt.account_id,attempt.meter_id,p_request_id,attempt.capture_revision,settings_revision,outcome,final_reading)
  on conflict(period,account_id,meter_id) do update set run_id=excluded.run_id,capture_revision=excluded.capture_revision,
   revision=excluded.revision,status=excluded.status,reading=excluded.reading;
 end if;
 return jsonb_build_object('status',outcome,'requestId',p_request_id,'reading',final_reading,'revision',settings_revision,
  'errorCode',case when outcome='unavailable' then p_error_code end);
end;
$$;
revoke all on function public.start_utility_meter_photo_retry(text,text,text,uuid,uuid,boolean) from public,anon,authenticated;
revoke all on function public.finish_utility_meter_photo_retry(uuid,uuid,text,numeric,text) from public,anon,authenticated;
grant execute on function public.start_utility_meter_photo_retry(text,text,text,uuid,uuid,boolean) to service_role;
grant execute on function public.finish_utility_meter_photo_retry(uuid,uuid,text,numeric,text) to service_role;
