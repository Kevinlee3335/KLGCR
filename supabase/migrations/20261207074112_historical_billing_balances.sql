-- A confirmed historical opening balance is not a new James-approved invoice.
-- Retain the existing run/allocation IDs so partial payments and evidence reports share one ledger.
alter table public.billing_preview_runs add column historical_balance jsonb;
alter table public.billing_preview_runs add constraint historical_balance_provenance check (
 historical_balance is null or ((
 jsonb_typeof(historical_balance)='object'
 and historical_balance ?& array['confirmed_by','confirmed_at','source']
 and length(btrim(historical_balance->>'source'))>0
 and (historical_balance->>'confirmed_by')::uuid=created_by
 and (historical_balance->>'confirmed_at')::timestamptz is not null
 ) is true));

create function public.protect_historical_billing_balance() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' then
  if new.historical_balance is not null then
   if current_user not in ('postgres','service_role','supabase_admin') then raise exception 'Historical balances require a confirmed Admin import'; end if;
   if not exists (
     select 1 from public.profiles where id=new.created_by and role='admin' and is_active and deleted_at is null
    ) then raise exception 'Historical balances require a confirmed Admin import'; end if;
  end if;
 elsif old.historical_balance is not null or (tg_op='UPDATE' and new.historical_balance is not null) then
  raise exception 'Historical opening balances are immutable; retain their source and payment history';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function public.protect_historical_billing_balance() from public,anon,authenticated;
create trigger preserve_historical_billing_balance before insert or update or delete on public.billing_preview_runs
for each row execute function public.protect_historical_billing_balance();

-- An ordinary review/approval must never fabricate signatures or enqueue invoice mail for an opening balance.
create function public.block_historical_invoice_approval() returns trigger
language plpgsql security invoker set search_path='' as $$
declare target uuid;
begin
 if tg_table_name='billing_run_approvals' then target:=new.run_id;
 elsif new.document_type='billing' then target:=new.document_id;
 else return new; end if;
 if exists(select 1 from public.billing_preview_runs where id=target and historical_balance is not null) then
  raise exception 'Historical balance confirmation is separate from invoice approval';
 end if;
 return new;
end $$;
revoke all on function public.block_historical_invoice_approval() from public,anon,authenticated;
create trigger block_historical_invoice_approval before insert on public.billing_run_approvals
for each row execute function public.block_historical_invoice_approval();
create trigger block_historical_document_verification before insert or update on public.document_verifications
for each row execute function public.block_historical_invoice_approval();

-- Patch only the eligibility guard, preserving existing bank/proof/contact, locking, retry and Receipt checks.
do $migration$
declare definition text; updated text;
begin
 definition:=pg_get_functiondef('public.verify_payment_mail(uuid,uuid,text,date,numeric,text,uuid,jsonb,boolean,boolean)'::regprocedure);
 updated:=replace(definition,
  'if not found or not exists ('||chr(10)||'      select 1 from public.billing_run_approvals where run_id=invoice.id',
  'if not found or (invoice.historical_balance is null and not exists ('||chr(10)||'      select 1 from public.billing_run_approvals where run_id=invoice.id');
 updated:=replace(updated,') then raise exception ''Only approved invoices can receive payments'';',
  ')) then raise exception ''Only approved invoices can receive payments'';');
 if updated=definition or position('invoice.historical_balance is null' in updated)=0 then raise exception 'Payment mail eligibility guard changed; review migration'; end if;
 execute updated;
 definition:=pg_get_functiondef('public.record_billing_payment(uuid,uuid,text,text,date,text,text,text,jsonb)'::regprocedure);
 updated:=replace(definition,'if not found or not exists(select 1 from public.billing_run_approvals where run_id=r.id)',
  'if not found or (r.historical_balance is null and not exists(select 1 from public.billing_run_approvals where run_id=r.id))');
 if updated=definition then raise exception 'Manual payment eligibility guard changed; review migration'; end if;
 execute updated;
 definition:=pg_get_functiondef('public.queue_document_review_push(text,uuid)'::regprocedure);
 updated:=replace(definition,'begin', 'begin'||chr(10)||' if p_type=''billing'' and exists(select 1 from public.billing_preview_runs where id=p_id and historical_balance is not null) then return; end if;');
 if updated=definition then raise exception 'Review push guard changed; review migration'; end if;
 execute updated;
end $migration$;

create or replace view public.billing_document_index with (security_invoker=true,security_barrier=true) as
select r.id as run_id,(l.ordinality-1)::integer as line_index,r.kind,r.period,r.issue_date,r.created_at,
 coalesce(nullif(l.line->>'accountId',''),'legacy:'||md5(lower(btrim(coalesce(l.line->>'name','')))||coalesce((l.line->'addr')::text,''))) as account_key,
 coalesce(l.line->>'name','Unnamed account') as account_name,
 coalesce(l.line->>'billNo','') as bill_no,
 case when jsonb_typeof(l.line->'amount')='number' then (l.line->>'amount')::numeric else 0 end as amount,
 coalesce(l.line->>'description','') as description,
 a.approved_at,a.approved_by,r.historical_balance
from public.billing_preview_runs r
cross join lateral jsonb_array_elements(case when jsonb_typeof(r.snapshot->'lines')='array' then r.snapshot->'lines' else '[]'::jsonb end) with ordinality as l(line,ordinality)
left join public.billing_run_approvals a on a.run_id=r.id and a.approved_by_user='eeab5f04-30c3-42bd-a095-58e56c814358'::uuid
where r.kind in ('rental','utility') and public.current_role()::text in ('admin','management_viewer');
