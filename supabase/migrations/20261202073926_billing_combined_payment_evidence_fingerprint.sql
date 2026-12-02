-- Combined Rental/Utilities collections retain one original Receipt and proof.
-- Membership identity is unchanged; allocation-aware billing identities replace old incomplete caches.
grant select on public.billing_payment_allocations,public.billing_preview_runs to service_role;
-- Read-only source identity. Private artifacts are stored through the Storage API only.
create or replace function public.payment_evidence_cache_fingerprint(p_kind text,p_month date,p_rows jsonb default '[]'::jsonb)
returns text language plpgsql stable security invoker set search_path='' as $$
declare source jsonb;
begin
 if p_kind not in ('membership','rental','utility') or p_kind is null or p_month is null
 or p_month<>date_trunc('month',p_month)::date or extract(year from p_month) not between 2000 and 2099
 or p_rows is null or jsonb_typeof(p_rows)<>'array' then raise exception 'Invalid payment evidence scope'; end if;
 if jsonb_array_length(p_rows)>500 then raise exception 'Too many payment evidence entries'; end if;
 if p_kind='membership' then
  with ids as (select distinct (value->>'id')::uuid id from jsonb_array_elements(p_rows)),
  ledger as (select l.* from public.membership_payment_ledger l join ids on ids.id=l.id),
  payments as (select p.* from public.membership_payments p where p.id in (select payment_id from ledger)),
  receipts as (select r.* from public.official_receipts r where r.source_key in (select 'gym:'||id::text from payments)),
  deposits as (select d.* from public.deposit_receipts d where d.id in (select id from ledger where kind='access_card_deposit')),
  refs as (select 'membership-receipts'::text bucket_id,proof_path name from receipts where proof_path is not null
   union select 'deposit-documents',pdf_path from deposits where pdf_path is not null),
  objects as (select o.id,o.bucket_id,o.name,o.updated_at,o.version,o.metadata from storage.objects o join refs r on r.bucket_id=o.bucket_id and r.name=o.name)
  select jsonb_build_object('rows',p_rows,
   'ledger',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from ledger l),'[]'::jsonb),
   'payments',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from payments p),'[]'::jsonb),
   'receipts',coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from receipts r),'[]'::jsonb),
   'deposits',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from deposits d),'[]'::jsonb),
   'objects',coalesce((select jsonb_agg(to_jsonb(o) order by o.bucket_id,o.name,o.id) from objects o),'[]'::jsonb)) into source;
 else
  -- Include every combined receipt in the requested payment month so allocation
  -- repairs and invalid combined records cannot reuse a previously incomplete cache.
  with receipts as (select r.* from public.official_receipts r
   where r.kind in (p_kind,'billing') and r.paid_on>=p_month and r.paid_on<(p_month+interval '1 month')::date),
  allocations as (select a.* from public.billing_payment_allocations a join receipts r on r.id=a.receipt_id),
  runs as (select b.id,b.kind from public.billing_preview_runs b where b.id in (select run_id from allocations)),
  objects as (select o.id,o.bucket_id,o.name,o.updated_at,o.version,o.metadata from storage.objects o
   where o.bucket_id='billing-payments' and o.name in(select proof_path from receipts where proof_path is not null))
  select jsonb_build_object('billingEvidenceVersion',2,
   'receipts',coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from receipts r),'[]'::jsonb),
   'allocations',coalesce((select jsonb_agg(to_jsonb(a) order by a.receipt_id,a.run_id,a.line_index) from allocations a),'[]'::jsonb),
   'runs',coalesce((select jsonb_agg(to_jsonb(b) order by b.id) from runs b),'[]'::jsonb),
   'objects',coalesce((select jsonb_agg(to_jsonb(o) order by o.bucket_id,o.name,o.id) from objects o),'[]'::jsonb)) into source;
 end if;
 return encode(sha256(convert_to(jsonb_build_object('kind',p_kind,'month',p_month,'source',source)::text,'UTF8')),'hex');
end $$;
revoke all on function public.payment_evidence_cache_fingerprint(text,date,jsonb) from public,anon,authenticated;
grant execute on function public.payment_evidence_cache_fingerprint(text,date,jsonb) to service_role;
