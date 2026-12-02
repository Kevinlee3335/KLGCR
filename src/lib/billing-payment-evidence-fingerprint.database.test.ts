// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {afterAll,beforeAll,beforeEach,expect,it} from 'vitest';

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const migration='supabase/migrations/20261202073926_billing_combined_payment_evidence_fingerprint.sql';
let db:PGlite,originalMembershipHash:string,originalEmptyRentalHash:string;
const memberRows=[{id:id(1),receipt_no:'KLGCR/2600001',amount:40}];
async function fingerprint(kind='rental',month='2026-11-01',rows:unknown=[]){
 return (await db.query<{hash:string}>('select public.payment_evidence_cache_fingerprint($1,$2::date,$3::jsonb) hash',[kind,month,JSON.stringify(rows)])).rows[0].hash;
}
beforeAll(async()=>{
 db=new PGlite();await db.exec(`
 create role anon;create role authenticated;create role service_role;create schema storage;
 create table public.membership_payment_ledger(id uuid primary key,payment_id uuid,kind text);
 create table public.membership_payments(id uuid primary key,status text);
 create table public.official_receipts(id uuid primary key,source_key text,kind text,paid_on date,payer text,receipt_no text,amount numeric,description text,proof_path text);
 create table public.deposit_receipts(id uuid primary key,kind text,pdf_path text);
 create table public.billing_payment_allocations(receipt_id uuid,run_id uuid,line_index integer,amount numeric,primary key(receipt_id,run_id,line_index));
 create table public.billing_preview_runs(id uuid primary key,kind text);
 create table storage.objects(id uuid primary key,bucket_id text,name text,updated_at timestamptz,last_accessed_at timestamptz,version text,metadata jsonb);
 grant usage on schema public,storage to service_role;grant select on all tables in schema public,storage to service_role;
 insert into public.membership_payment_ledger values('${id(1)}','${id(2)}','renewal');
 insert into public.membership_payments values('${id(2)}','approved');
 insert into public.official_receipts values('${id(3)}','gym:${id(2)}','gym','2026-11-02','Member','KLGCR/2600001',40,'Gym','member/proof.pdf');
 insert into storage.objects values('${id(4)}','membership-receipts','member/proof.pdf','2026-11-02',null,'member-v1','{"eTag":"original"}');
 `);
 await db.exec(readFileSync('supabase/migrations/20261202064818_payment_evidence_private_reuse.sql','utf8'));
 originalMembershipHash=await fingerprint('membership','2026-11-01',memberRows);originalEmptyRentalHash=await fingerprint();
 await db.exec(readFileSync(migration,'utf8'));
});
afterAll(async()=>{await db.close();});
beforeEach(async()=>{
 await db.exec(`reset role;truncate billing_payment_allocations,billing_preview_runs;delete from official_receipts where kind<>'gym';delete from storage.objects where bucket_id='billing-payments';
 insert into official_receipts values('${id(10)}','billing:combined','billing','2026-11-16','Company A','KLGCR/2600034',1515.70,'Original combined collection','combined/proof.pdf');
 insert into billing_preview_runs values('${id(11)}','rental'),('${id(12)}','utility');
 insert into billing_payment_allocations values('${id(10)}','${id(11)}',0,1000),('${id(10)}','${id(12)}',0,515.70);
 insert into storage.objects values('${id(13)}','billing-payments','combined/proof.pdf','2026-11-16',null,'combined-v1','{"eTag":"original-proof","size":1234}');`);
});
it('preserves the complete membership source identity exactly',async()=>{
 expect(await fingerprint('membership','2026-11-01',memberRows)).toBe(originalMembershipHash);
});
it('invalidates legacy billing cache identity even for an empty month',async()=>{
 await db.exec('delete from billing_payment_allocations;delete from official_receipts where kind=\'billing\';');
 expect(await fingerprint()).not.toBe(originalEmptyRentalHash);
});
it.each([
 ['receipt amount',`update official_receipts set amount=1600 where id='${id(10)}'`],
 ['receipt payment month',`update official_receipts set paid_on='2026-12-01' where id='${id(10)}'`],
 ['allocation amount',`update billing_payment_allocations set amount=900 where run_id='${id(11)}'`],
 ['allocation removal',`delete from billing_payment_allocations where run_id='${id(11)}'`],
 ['additional invoice allocation',`insert into billing_payment_allocations values('${id(10)}','${id(11)}',1,100)`],
 ['run billing type',`update billing_preview_runs set kind='utility' where id='${id(11)}'`],
 ['missing run',`delete from billing_preview_runs where id='${id(11)}'`],
 ['proof replacement',`update storage.objects set version='combined-v2',metadata='{"eTag":"replacement"}' where id='${id(13)}'`],
 ['proof removal',`delete from storage.objects where id='${id(13)}'`],
])('invalidates both categories after a combined %s change',async(_label,sql)=>{
 const rental=await fingerprint(),utility=await fingerprint('utility');await db.exec(sql);
 expect(await fingerprint()).not.toBe(rental);expect(await fingerprint('utility')).not.toBe(utility);
});
it('includes unallocated combined receipts so repairing malformed allocation data cannot reuse stale documents',async()=>{
 await db.exec('delete from billing_payment_allocations');const missing=await fingerprint();
 await db.exec(`insert into billing_payment_allocations values('${id(10)}','${id(11)}',0,1515.70)`);expect(await fingerprint()).not.toBe(missing);
});
it('keeps ordinary categories and other payment months isolated while ignoring read access timestamps',async()=>{
 const rental=await fingerprint();await db.exec(`insert into official_receipts values('${id(20)}','billing:utility','utility','2026-11-16','Utility Co','KLGCR/2600042',120,'Utilities','utility/proof.pdf');update storage.objects set last_accessed_at=now();`);expect(await fingerprint()).toBe(rental);
 await db.exec(`insert into official_receipts values('${id(21)}','billing:combined-next','billing','2026-12-01','Next month Co','KLGCR/2600043',50,'Next month','other/proof.pdf')`);expect(await fingerprint()).toBe(rental);
});
it('is read-only, stable and callable only by the service role',async()=>{
 const before=(await db.query('select to_jsonb(a) value from billing_payment_allocations a order by run_id')).rows;
 const first=await fingerprint();expect(await fingerprint()).toBe(first);expect((await db.query('select to_jsonb(a) value from billing_payment_allocations a order by run_id')).rows).toEqual(before);
 const meta=(await db.query<{prosecdef:boolean;provolatile:string;proconfig:string[]}>('select prosecdef,provolatile,proconfig from pg_proc where oid=\'public.payment_evidence_cache_fingerprint(text,date,jsonb)\'::regprocedure')).rows[0];expect(meta.prosecdef).toBe(false);expect(meta.provolatile).toBe('s');expect(meta.proconfig).toContain('search_path=""');
 for(const role of ['anon','authenticated']){expect((await db.query<{allowed:boolean}>('select has_function_privilege($1,\'public.payment_evidence_cache_fingerprint(text,date,jsonb)\',\'execute\') allowed',[role])).rows[0].allowed).toBe(false);}
 await db.exec('set role service_role');expect(await fingerprint()).toBe(first);expect((await db.query<{allowed:boolean}>("select has_table_privilege(current_user,'public.billing_payment_allocations','update') allowed")).rows[0].allowed).toBe(false);await db.exec('reset role');
});
