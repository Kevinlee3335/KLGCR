// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {afterAll,beforeAll,beforeEach,expect,it} from 'vitest';
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const rows=[{id:id(101),collected_on:'2026-11-02',full_name:'Student A',member_reference:'B101',member_type:'residence',source:'system',approved_at:'2026-11-02T00:00:00Z',receipt_no:'KLGCR/2600001',amount:40,kind:'renewal'},{id:id(102),collected_on:'2026-11-02',full_name:'Student B',member_reference:'GYM1',member_type:'non_residence',source:'manual',approved_at:null,receipt_no:'KLGDR-2600001',amount:10,kind:'access_card_deposit'}];
let db:PGlite;
async function fingerprint(kind='membership',month='2026-11-01',snapshot:unknown=rows){return (await db.query<{hash:string}>('select public.payment_evidence_cache_fingerprint($1,$2::date,$3::jsonb) hash',[kind,month,JSON.stringify(snapshot)])).rows[0].hash;}
beforeAll(async()=>{
 db=new PGlite();await db.exec(`
 create role anon;create role authenticated;create role service_role;create schema storage;
 create table public.membership_payment_ledger(id uuid primary key,payment_id uuid,source text,kind text,full_name text,collected_on date,amount numeric,receipt_no text,deleted_at timestamptz);
 create table public.membership_payments(id uuid primary key,member_id uuid,status text,kind text,period_start date,receipt_path text);
 create table public.official_receipts(id uuid primary key,source_key text,kind text,paid_on date,payer text,receipt_no text,amount numeric,description text,bank_reference text,issuer_signature jsonb,proof_path text,emailed_at timestamptz);
 create table public.deposit_receipts(id uuid primary key,source_module text,receipt_no text,payer text,received_on date,amount numeric,issuer_signature jsonb,pdf_path text);
 create table storage.objects(id uuid primary key,bucket_id text,name text,created_at timestamptz,updated_at timestamptz,last_accessed_at timestamptz,version text,metadata jsonb);
 grant usage on schema public,storage to service_role;grant select on all tables in schema public,storage to service_role;
 `);
 await db.exec(readFileSync('supabase/migrations/20261202064818_payment_evidence_private_reuse.sql','utf8'));
});
afterAll(async()=>{await db.close();});
beforeEach(async()=>{
 await db.exec(`reset role;truncate public.membership_payment_ledger,public.membership_payments,public.official_receipts,public.deposit_receipts,storage.objects;
 insert into membership_payment_ledger values('${id(101)}','${id(201)}','system','renewal','Student A','2026-11-02',40,'KLGCR/2600001',null),('${id(102)}',null,'manual','access_card_deposit','Student B','2026-11-02',10,'KLGDR-2600001',null);
 insert into membership_payments values('${id(201)}','${id(901)}','approved','renewal','2026-11-01','member/proof.pdf');
 insert into official_receipts values('${id(301)}','gym:${id(201)}','gym','2026-11-02','Student A','KLGCR/2600001',40,'Gym renewal','BANKREF','{"strokes":[[[0,0],[1,1]]]}','member/proof.pdf',null),('${id(302)}','billing:rental','rental','2026-11-05','Company R','KLGCR/2600002',800,'Rental November','BANKR',null,'payments/rental.pdf',null),('${id(303)}','billing:utility','utility','2026-11-06','Company U','KLGCR/2600003',80,'Utilities November','BANKU',null,'payments/utility.pdf',null);
 insert into deposit_receipts values('${id(102)}','gym','KLGDR-2600001','Student B','2026-11-02',10,'{"strokes":[]}','receipts/${id(102)}.pdf');
 insert into storage.objects values('${id(501)}','membership-receipts','member/proof.pdf','2026-11-02','2026-11-02',null,'member-v1','{"eTag":"member-hash1","size":100}'),('${id(502)}','deposit-documents','receipts/${id(102)}.pdf','2026-11-02','2026-11-02',null,'deposit-v1','{"eTag":"deposit-hash1","size":200}'),('${id(503)}','billing-payments','payments/rental.pdf','2026-11-05','2026-11-05',null,'rental-v1','{"eTag":"rental-hash1","size":300}'),('${id(504)}','billing-payments','payments/utility.pdf','2026-11-06','2026-11-06',null,'utility-v1','{"eTag":"utility-hash1","size":400}');
 `);
});
it('is stable for identical complete sources and does not modify source rows',async()=>{
 const before=(await db.query(`select jsonb_build_object('ledger',(select jsonb_agg(l order by id) from membership_payment_ledger l),'payments',(select jsonb_agg(p order by id) from membership_payments p),'receipts',(select jsonb_agg(r order by id) from official_receipts r),'deposits',(select jsonb_agg(d order by id) from deposit_receipts d),'objects',(select jsonb_agg(o order by id) from storage.objects o)) value`)).rows;
 const first=await fingerprint();expect(first).toMatch(/^[a-f0-9]{64}$/);expect(await fingerprint()).toBe(first);
 expect((await db.query(`select jsonb_build_object('ledger',(select jsonb_agg(l order by id) from membership_payment_ledger l),'payments',(select jsonb_agg(p order by id) from membership_payments p),'receipts',(select jsonb_agg(r order by id) from official_receipts r),'deposits',(select jsonb_agg(d order by id) from deposit_receipts d),'objects',(select jsonb_agg(o order by id) from storage.objects o)) value`)).rows).toEqual(before);
});
it('includes display fields from the exact saved snapshot independently of live ledger values',async()=>{
 const first=await fingerprint();expect(await fingerprint('membership','2026-11-01',[{...rows[0],full_name:'Original renamed in snapshot'},rows[1]])).not.toBe(first);
 expect(await fingerprint('membership','2026-11-01',[rows[0]])).not.toBe(first);
});
it.each([
 ['ledger name',`update membership_payment_ledger set full_name='Changed display' where id='${id(101)}'`],
 ['ledger deletion',`delete from membership_payment_ledger where id='${id(101)}'`],
 ['approval status',`update membership_payments set status='rejected' where id='${id(201)}'`],
 ['approved proof path',`update membership_payments set receipt_path='member/replacement.pdf' where id='${id(201)}'`],
 ['receipt details',`update official_receipts set bank_reference='CORRECTED' where id='${id(301)}'`],
 ['receipt signature',`update official_receipts set issuer_signature='{"strokes":[[[0,0],[0.5,1]]]}' where id='${id(301)}'`],
 ['receipt proof path',`update official_receipts set proof_path='member/replacement.pdf' where id='${id(301)}'`],
 ['deposit details',`update deposit_receipts set payer='Corrected deposit payer' where id='${id(102)}'`],
 ['deposit archive path',`update deposit_receipts set pdf_path=null where id='${id(102)}'`],
 ['object version',`update storage.objects set version='member-v2' where id='${id(501)}'`],
 ['object eTag',`update storage.objects set metadata=jsonb_set(metadata,'{eTag}','"changed-hash"') where id='${id(501)}'`],
 ['object last modification',`update storage.objects set updated_at='2026-11-03' where id='${id(501)}'`],
 ['object deletion',`delete from storage.objects where id='${id(501)}'`],
 ['deposit object version',`update storage.objects set version='deposit-v2' where id='${id(502)}'`],
])('invalidates membership evidence after %s changes',async(_label,sql)=>{const before=await fingerprint();await db.exec(sql);expect(await fingerprint()).not.toBe(before);});
it('ignores access timestamps and unrelated generated artifacts while retaining source identity',async()=>{
 const before=await fingerprint();await db.exec(`update storage.objects set last_accessed_at=now();insert into storage.objects values('${id(505)}','gym-payment-evidence','originals/${id(301)}/renderhash.pdf',now(),now(),null,'original-v1','{"size":500}'),('${id(506)}','gym-payment-evidence','previews/v2/membership/2026-11/cache.pdf',now(),now(),null,'cache-v1','{"size":600}');`);expect(await fingerprint()).toBe(before);
});
it('isolates each billing type and uses actual payment month',async()=>{
 const rental=await fingerprint('rental'),utility=await fingerprint('utility');expect(rental).not.toBe(utility);expect(await fingerprint('rental','2026-12-01')).not.toBe(rental);
 await db.exec(`update official_receipts set description='Another utility invoice' where kind='utility';update storage.objects set version='utility-v2' where bucket_id='billing-payments' and name='payments/utility.pdf';`);expect(await fingerprint('rental')).toBe(rental);expect(await fingerprint('utility')).not.toBe(utility);
 await db.exec(`update official_receipts set paid_on='2026-12-01' where kind='rental';`);expect(await fingerprint('rental')).not.toBe(rental);
});
it('invalidates billing documents when proof bytes/version are replaced or removed',async()=>{
 const before=await fingerprint('rental');await db.exec(`update storage.objects set version='rental-v2',metadata='{"eTag":"replacement","size":300}' where id='${id(503)}';`);const replaced=await fingerprint('rental');expect(replaced).not.toBe(before);await db.exec(`delete from storage.objects where id='${id(503)}';`);expect(await fingerprint('rental')).not.toBe(replaced);
});
it('has stable scope-specific identities for empty months and empty saved snapshots',async()=>{
 const membership=await fingerprint('membership','2027-01-01',[]);expect(await fingerprint('membership','2027-01-01',[])).toBe(membership);const rental=await fingerprint('rental','2027-01-01',[]);expect(await fingerprint('rental','2027-01-01',[])).toBe(rental);expect(rental).not.toBe(membership);
});
it.each([
 ['gym','2026-11-01',[]],['membership','2026-11-02',[]],['rental','1999-11-01',[]],['rental','2100-11-01',[]],['membership','2026-11-01',{}],['membership','2026-11-01',null],['membership','2026-11-01',Array.from({length:501},()=>rows[0])],
])('rejects invalid scope/month/shape/size: %s %s',async(kind,month,snapshot)=>{await expect(fingerprint(kind,month,snapshot)).rejects.toThrow(/Invalid payment evidence scope|Too many payment evidence entries/);});
it('exposes only a stable invoker service-role function and grants no browser/table mutations',async()=>{
 const meta=(await db.query<{prosecdef:boolean;provolatile:string;proconfig:string[]}>('select prosecdef,provolatile,proconfig from pg_proc where oid=\'public.payment_evidence_cache_fingerprint(text,date,jsonb)\'::regprocedure')).rows[0];expect(meta.prosecdef).toBe(false);expect(meta.provolatile).toBe('s');expect(meta.proconfig).toContain('search_path=""');
 for(const role of ['anon','authenticated']){
  expect((await db.query<{allowed:boolean}>('select has_function_privilege($1,\'public.payment_evidence_cache_fingerprint(text,date,jsonb)\',\'execute\') allowed',[role])).rows[0].allowed).toBe(false);
  await db.exec(`set role ${role}`);await expect(fingerprint()).rejects.toThrow('permission denied');await db.exec('reset role');
 }
 await db.exec('set role service_role');expect(await fingerprint()).toMatch(/^[a-f0-9]{64}$/);expect((await db.query<{allowed:boolean}>("select has_table_privilege(current_user,'public.official_receipts','update') allowed")).rows[0].allowed).toBe(false);await db.exec('reset role');
});
