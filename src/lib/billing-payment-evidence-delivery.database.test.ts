// @vitest-environment node
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {beforeAll,afterAll,it,expect} from 'vitest';

const db=new PGlite();
const admin='7a40e00f-2e95-4c27-83d9-0f7dba788b77',viewer='10000000-0000-4000-8000-000000000001';
const lease='30000000-0000-4000-8000-000000000001';
type Delivery={id:string;kind:string;month:string;status:string;sent_at:string|null;attempts?:number;requested_by?:string|null};
async function queue(kind='rental',month='2026-11-01',actor:string|null=null){
 return (await db.query<{v:Delivery}>('select queue_billing_payment_evidence_delivery($1,$2,$3) v',[kind,month,actor])).rows[0].v;
}
async function claim(id:string,token:string|null=lease){
 return (await db.query<{v:Delivery|null}>('select claim_billing_payment_evidence_delivery($1,$2) v',[id,token])).rows[0].v;
}
beforeAll(async()=>{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
 grant select on profiles to service_role;
 insert into profiles values('${admin}','admin',true,null),('${viewer}','management_viewer',true,null);`);
 await db.exec(readFileSync('supabase/migrations/20261202073415_billing_monthly_payment_evidence_deliveries.sql','utf8'));
},30000);
afterAll(()=>db.close());

it('does not queue or send any historical report merely by applying the migration',async()=>{
 expect((await db.query('select * from billing_payment_evidence_deliveries')).rows).toEqual([]);
});
it('uniquely queues each billing month and type, preserving the original request on repeat calls',async()=>{
 const first=await queue('rental','2026-11-01',admin);
 expect(first).toMatchObject({kind:'rental',month:'2026-11-01',status:'pending',sent_at:null});
 expect(await queue('rental','2026-11-01')).toEqual(first);
 const utility=await queue('utility');expect(utility.id).not.toBe(first.id);
 const stored=(await db.query<Delivery>('select * from billing_payment_evidence_deliveries where id=$1',[first.id])).rows[0];
 expect(stored.requested_by).toBe(admin);
 expect(stored).toMatchObject({sender:'klgcr.noreply@gmail.com',recipient:'account1@keanlenggroup.com',attempts:0,attachments:null});
});
it('rejects current/future, earlier than authorization, non-first-day and invalid billing types',async()=>{
 const current=(await db.query<{month:string}>("select to_char(date_trunc('month',now() at time zone 'Asia/Kuala_Lumpur'),'YYYY-MM-DD') as month")).rows[0].month;
 for(const [kind,month] of [['rental',current],['rental','9999-01-01'],['rental','2026-10-01'],['utility','2026-11-02'],['gym','2026-11-01']]){
  await expect(queue(kind,month)).rejects.toThrow('completed billing payment month');
 }
});
it('permits service scheduling without a user but rejects missing, inactive, deleted or non-admin actors',async()=>{
 await expect(queue('rental','2026-11-01',viewer)).rejects.toThrow('Active administrator');
 await expect(queue('rental','2026-11-01',lease)).rejects.toThrow('Active administrator');
 await db.query('update profiles set is_active=false where id=$1',[admin]);
 await expect(queue('rental','2026-11-01',admin)).rejects.toThrow('Active administrator');
 await db.query('update profiles set is_active=true,deleted_at=now() where id=$1',[admin]);
 await expect(queue('rental','2026-11-01',admin)).rejects.toThrow('Active administrator');
 await db.query('update profiles set deleted_at=null where id=$1',[admin]);
 expect((await queue('utility')).status).toBe('pending');
});
it('claims once across concurrent workers and recovers only expired leases with the same delivery id',async()=>{
 const item=await queue('rental');
 const claims=await Promise.all([claim(item.id),claim(item.id)]);
 expect(claims.filter(Boolean)).toHaveLength(1);expect(claims.find(Boolean)).toMatchObject({id:item.id,status:'sending',attempts:1});
 expect(await claim(item.id)).toBeNull();
 await db.query("update billing_payment_evidence_deliveries set lease_until=now()-interval '1 second' where id=$1",[item.id]);
 expect(await claim(item.id)).toMatchObject({id:item.id,status:'sending',attempts:2});
 await expect(claim(item.id,null)).rejects.toThrow('Lease required');
});
it('respects retry timing and permits checking uncertain delivery under its original immutable identity',async()=>{
 const item=await queue('utility');
 await db.query("update billing_payment_evidence_deliveries set next_attempt_at=now()+interval '1 hour' where id=$1",[item.id]);
 expect(await claim(item.id)).toBeNull();
 await db.query("update billing_payment_evidence_deliveries set next_attempt_at=now()-interval '1 second',status='uncertain' where id=$1",[item.id]);
 expect(await claim(item.id)).toMatchObject({id:item.id,status:'sending',attempts:1});
});
it('protects identities, prepared bytes and completed delivery history from alteration',async()=>{
 const item=await queue('utility');
 for(const change of ["kind='rental'","month='2027-01-01'","requested_by='7a40e00f-2e95-4c27-83d9-0f7dba788b77'","requested_at=now()+interval '1 second'","sender='other@example.com'","recipient='other@example.com'","id='30000000-0000-4000-8000-000000000001'"]){
  await expect(db.exec('update billing_payment_evidence_deliveries set '+change+" where id='"+item.id+"'")).rejects.toThrow('immutable');
 }
 const manifest={path:'billing-monthly/'+item.id+'/supporting.pdf',sha256:'a'.repeat(64),fileName:'Monthly.pdf'};
 await db.query('update billing_payment_evidence_deliveries set attachments=$2 where id=$1',[item.id,JSON.stringify(manifest)]);
 await expect(db.query('update billing_payment_evidence_deliveries set attachments=null where id=$1',[item.id])).rejects.toThrow('immutable');
 await db.query("update billing_payment_evidence_deliveries set status='sent',sent_at=now(),lease_token=null,lease_until=null where id=$1",[item.id]);
 await expect(db.query("update billing_payment_evidence_deliveries set status='pending',sent_at=null where id=$1",[item.id])).rejects.toThrow('immutable');
 expect(await claim(item.id)).toBeNull();
 expect((await queue('utility')).status).toBe('sent');
});
it('denies browser roles table and RPC access while service workers retain required operations',async()=>{
 const rental=await queue('rental');
 expect((await db.query<{rls:boolean}>("select relrowsecurity rls from pg_class where oid='public.billing_payment_evidence_deliveries'::regclass")).rows[0].rls).toBe(true);
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);
  await expect(queue()).rejects.toThrow('permission denied');
  await expect(claim(rental.id)).rejects.toThrow('permission denied');
  await expect(db.query('select * from billing_payment_evidence_deliveries')).rejects.toThrow('permission denied');
  await db.exec('reset role');
 }
 await db.exec('set role service_role');
 expect((await queue('rental')).id).toBe(rental.id);
 expect((await db.query('select * from billing_payment_evidence_deliveries')).rows).toHaveLength(2);
 await db.exec('reset role');
 const functions=(await db.query<{definer:boolean;search_path:string[]}>("select prosecdef definer,proconfig search_path from pg_proc where proname in ('queue_billing_payment_evidence_delivery','claim_billing_payment_evidence_delivery')")).rows;
 expect(functions).toHaveLength(2);expect(functions.every(row=>!row.definer&&row.search_path.includes('search_path=\"\"'))).toBe(true);
});
