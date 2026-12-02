// @vitest-environment node
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {beforeAll,afterAll,it,expect} from 'vitest';
const db=new PGlite();
const kevin='7a40e00f-2e95-4c27-83d9-0f7dba788b77',james='eeab5f04-30c3-42bd-a095-58e56c814358',other='10000000-0000-4000-8000-000000000001';
let sequence=0;
beforeAll(async()=>{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema storage;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
 create table gym_monthly_approvals(id uuid primary key,kind text,month date,snapshot jsonb,approved_at timestamptz,approver uuid,signature jsonb,sent_at timestamptz,verifications jsonb);
 grant select on profiles,gym_monthly_approvals to service_role;
 insert into profiles values('${kevin}','admin',true,null),('${james}','admin',true,null),('${other}','admin',true,null);`);
 await db.exec(readFileSync('supabase/migrations/20261202050644_gym_payment_evidence_deliveries.sql','utf8'));
},30000);
afterAll(()=>db.close());
async function report(){
 const id='20000000-0000-4000-8000-'+String(++sequence).padStart(12,'0');
 await db.query(`insert into gym_monthly_approvals values($1,'payments','2026-11-01','[{"id":"ledger","full_name":"Original"}]','2026-12-01T01:00:00Z',$2,'{"strokes":[]}','2026-12-01T01:01:00Z','[]')`,[id,james]);return id;
}
async function queue(id:string,actor=kevin){return (await db.query<{v:{id:string;status:string;sent_at:string|null}}>('select queue_gym_payment_evidence_delivery($1,$2) v',[id,actor])).rows[0].v;}
async function claim(id:string){return (await db.query<{v:Record<string,unknown>|null}>('select claim_gym_payment_evidence_delivery($1,$2) v',[id,'30000000-0000-4000-8000-000000000001'])).rows[0].v;}
it('queues only explicit actions, freezes genuine approved details and preserves original sent history',async()=>{
 const id=await report();expect((await db.query('select * from gym_payment_evidence_deliveries')).rows).toHaveLength(0);
 const queued=await queue(id);expect(queued.status).toBe('pending');expect(queued.sent_at).toBeNull();
 expect(await queue(id,james)).toEqual(queued);
 const stored=(await db.query<Record<string,unknown>>('select * from gym_payment_evidence_deliveries where id=$1',[queued.id])).rows[0];
 expect(stored.requested_by).toBe(kevin);expect(stored.report_snapshot).toMatchObject({kind:'payments',month:'2026-11-01',snapshot:[{full_name:'Original'}],approver:james});
 await db.query("update gym_monthly_approvals set snapshot='[]' where id=$1",[id]);
 expect((await db.query<{report_snapshot:unknown}>('select report_snapshot from gym_payment_evidence_deliveries where id=$1',[queued.id])).rows[0].report_snapshot).toEqual(stored.report_snapshot);
 expect((await db.query<{sent_at:Date}>('select sent_at from gym_monthly_approvals where id=$1',[id])).rows[0].sent_at.toISOString()).toBe('2026-12-01T01:01:00.000Z');
});
it('rejects other, inactive or deleted actors and premature, unsent or committee reports',async()=>{
 const id=await report();await expect(queue(id,other)).rejects.toThrow('Named active');
 await db.query('update profiles set is_active=false where id=$1',[kevin]);await expect(queue(id)).rejects.toThrow('Named active');
 await db.query('update profiles set is_active=true,deleted_at=now() where id=$1',[kevin]);await expect(queue(id)).rejects.toThrow('Named active');
 await db.query('update profiles set deleted_at=null where id=$1',[kevin]);
 for(const field of ["kind='committee'","approved_at=null","approver='10000000-0000-4000-8000-000000000001'","signature=null","sent_at=null"]){
  const candidate=await report();await db.exec('update gym_monthly_approvals set '+field+" where id='"+candidate+"'");
  await expect(queue(candidate)).rejects.toThrow('originally sent James-approved');
 }
});
it('claims once, excludes concurrent workers and reclaims only an expired sending lease',async()=>{
 const item=await queue(await report());
 const [first,second]=await Promise.all([claim(item.id),claim(item.id)]);expect(first?.status).toBe('sending');expect(second).toBeNull();
 expect(first?.attempts).toBe(1);
 await db.query("update gym_payment_evidence_deliveries set lease_until=now()-interval '1 second' where id=$1",[item.id]);
 expect((await claim(item.id))?.attempts).toBe(2);
 await db.query("update gym_payment_evidence_deliveries set status='uncertain',lease_token=null,lease_until=null where id=$1",[item.id]);
 expect(await claim(item.id)).toBeNull();
});
it('prevents replacement of snapshots, authorization and prepared attachments; sent entries cannot reopen',async()=>{
 const item=await queue(await report());
 for(const change of ["report_snapshot='{}'","requested_by='10000000-0000-4000-8000-000000000001'","original_sent_at=now()"])
  await expect(db.exec('update gym_payment_evidence_deliveries set '+change+" where id='"+item.id+"'")).rejects.toThrow('immutable');
 const manifest=JSON.stringify([{path:'summary.pdf'},{path:'proof.pdf'}]);
 await db.query('update gym_payment_evidence_deliveries set attachments=$2 where id=$1',[item.id,manifest]);
 await expect(db.query("update gym_payment_evidence_deliveries set attachments=null where id=$1",[item.id])).rejects.toThrow('immutable');
 await db.query("update gym_payment_evidence_deliveries set status='sent',sent_at=now() where id=$1",[item.id]);
 await expect(db.query("update gym_payment_evidence_deliveries set status='pending',sent_at=null where id=$1",[item.id])).rejects.toThrow('immutable');
 expect(await claim(item.id)).toBeNull();
});
it('keeps the bucket private and denies browser table and queue/claim access',async()=>{
 expect((await db.query("select public,allowed_mime_types from storage.buckets where id='gym-payment-evidence'")).rows[0]).toEqual({public:false,allowed_mime_types:['application/pdf']});
 const id=await report();
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);
  await expect(queue(id)).rejects.toThrow('permission denied');
  await expect(claim(id)).rejects.toThrow('permission denied');
  await expect(db.query('select * from gym_payment_evidence_deliveries')).rejects.toThrow('permission denied');
  await db.exec('reset role');
 }
});
