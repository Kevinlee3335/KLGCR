// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const fikri='a21286a7-56fd-48e4-9571-ffeacf825692';
const kevin='7a40e00f-2e95-4c27-83d9-0f7dba788b77';
const james='eeab5f04-30c3-42bd-a095-58e56c814358';
const worker='11111111-1111-4111-8111-111111111111';
const signature={strokes:[[[.1,.2],[.8,.7]]]};
const replacement={strokes:[[[.2,.3],[.9,.6]]]};
const hash='a'.repeat(64);
let db:PGlite,sequence=0;
let restored:string,tooNew:string;
let pendingBeforeCutover:{id:string;email:string},pendingReviewId:string;

async function quote(folder="Quotation",receivedAt="2026-12-28T05:00:00Z"){
 sequence++;
 const id=`80000000-0000-4000-8000-${String(sequence).padStart(12,'0')}`;
 const email=`1234567890abc${String(sequence).padStart(3,'0')}`;
 await db.exec('reset role');
 await db.query("insert into supplier_mail_documents(id,company,content_hash,file_name,folder,storage_path,size_bytes) values($1,'mfe',$2,$4,$5,$3,100)",[id,String(sequence).padStart(64,'0'),`mfe/${id}.pdf`,folder+'.pdf',folder]);
 await db.query("insert into supplier_emails(id,company,sender,subject,received_at) values($1,'mfe','mfetsb@gmail.com','Quotation',$2)",[email,receivedAt]);
 await db.query("insert into supplier_mail_attachments(message_id,part_id,file_name,document_id) values($1,'1','Quotation.pdf',$2)",[email,id]);
 await db.exec('set role service_role');return {id,email};
}
async function review(actor:string,q:{id:string;email:string},action='verify',ink:unknown=signature){
 return (await db.query<{id:string}>('select review_signed_supplier_quotation($1,$2,$3,$4,$5::jsonb) id',[actor,q.id,q.email,action,JSON.stringify(ink)])).rows[0].id;
}
type ReviewState={review_stage:string;review_signatures:Record<string,unknown>;fikri_at:string|null;kevin_at:string|null;james_at:string|null;file_name:string;sha256:string;cycle_id:string|null};
async function state(id:string){return (await db.query<ReviewState>('select *,fikri_verified_at::text as fikri_at,kevin_verified_at::text as kevin_at,james_approved_at::text as james_at from compliance_cycle_documents where id=$1',[id])).rows[0];}
async function approved(){const q=await quote();const id=await review(kevin,q);await review(james,q,'approve');return {q,id};}
async function markSent(id:string,attachment:string|null=null){
 await db.query("update compliance_document_delivery set status='sent',recipient='mfetsb@gmail.com',attempted_at='2026-12-01T08:10:59Z',sent_at='2026-12-01T08:11:06Z',attachment_sha256=$2,attachment_storage_path=$3 where document_id=$1",[id,attachment,attachment?'reviewed/signed.pdf':null]);
}

beforeAll(async()=>{
 db=new PGlite();
 await db.exec("set timezone='UTC'");
 await db.exec(`
 create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth;create schema storage;
 create table profiles(id uuid primary key,full_name text,username text,role text,is_active boolean default true,deleted_at timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create function public.is_management() returns boolean language sql stable as $$select current_setting('test.management',true)='true'$$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
 alter table storage.objects enable row level security;
 create table app_notifications(id uuid primary key,recipient_id uuid,type text,title text,body text,href text,entity_id uuid,read_at timestamptz);
 create function public.current_role() returns text language sql as $$select 'admin'::text$$;
 create function public.is_admin() returns boolean language sql as $$select true$$;
 create table user_e_signatures(user_id uuid primary key,signature jsonb,updated_at timestamptz not null default '2026-11-01T00:00:00Z');
 create table billing_preview_runs(id uuid primary key default gen_random_uuid(),kind text,period text,snapshot jsonb not null);
 create table gym_monthly_approvals(id uuid primary key,kind text,month date,approved_at timestamptz,notified_at timestamptz);
 grant select on billing_preview_runs,gym_monthly_approvals to service_role;
 grant update on gym_monthly_approvals to service_role;
 create table compliance_records(id uuid primary key default gen_random_uuid(),record_type text not null check(record_type in ('servicing','certificate_license')),
 title text not null,provider text,reference_no text,last_completed_date date,next_due_date date not null,status text not null default 'active' check(status in ('active','renewal_in_progress','expired','completed')),
 notes text,created_by uuid not null references profiles(id),created_at timestamptz default now(),updated_at timestamptz default now(),frequency text,contact_name text,contact_phone text,contact_email text);
 alter table compliance_records enable row level security;
 grant usage on schema auth,storage to authenticated,service_role;
 grant select on profiles to service_role;
 grant select,insert,update on app_notifications to service_role;
 grant all on compliance_records to authenticated;
 grant select on storage.objects to authenticated,service_role;
 create policy management_read on compliance_records for select to authenticated using(public.is_management());
 create policy legacy_write on compliance_records for update to authenticated using(true) with check(true);
 insert into profiles(id,username,full_name,role) values
 ('${fikri}','fikri','Fikri','admin'),('${kevin}','kevinlee3335','Kevin Lee','admin'),('${james}','james','James','admin'),('${worker}','staff','Staff','staff');
 insert into user_e_signatures(user_id,signature) select id,'{"strokes":[[[0.1,0.2],[0.8,0.7]]]}'::jsonb from profiles;
 `);
 for(const migration of [
 '20261027051233_supplier_mail_archive','20261112075230_supplier_mail_sender_registry','20261112092258_linked_compliance_cycles',
 '20261120044325_compliance_cycle_schedule','20261028043048_billing_run_james_approval_signatures','20261102074000_sequential_document_verification',
 '20261102085949_document_review_phone_notifications','20261112092305_compliance_document_review_alerts','20261113050205_unifi_invoice_review',
 '20261113063516_archive_historical_unifi_invoices','20261113070208_unifi_invoice_delivery','20261113071407_parallel_document_verification',
 '20261112092302_compliance_approval_delivery','20261201053000_supplier_quotation_single_verification'
 ]) await db.exec(readFileSync(`supabase/migrations/${migration}.sql`,'utf8'));
 const old=await quote("Quotation","2026-11-20T02:00:00Z");
 restored=(await db.query<{id:string}>("select review_supplier_quotation($1,$2,$3,'verify') id",[kevin,old.id,old.email])).rows[0].id;
 await db.query("select review_supplier_quotation($1,$2,$3,'approve')",[james,old.id,old.email]);
 const newer=await quote("Quotation","2026-11-21T02:00:00Z");
 tooNew=(await db.query<{id:string}>("select review_supplier_quotation($1,$2,$3,'verify') id",[fikri,newer.id,newer.email])).rows[0].id;
 await db.query("select review_supplier_quotation($1,$2,$3,'approve')",[james,newer.id,newer.email]);
 await db.exec('reset role');
 await db.query("update compliance_cycle_documents set kevin_verified_at=case when kevin_verified_at is null then null else '2026-12-01T07:48:56Z'::timestamptz end,fikri_verified_at=case when fikri_verified_at is null then null else '2026-12-01T07:48:56Z'::timestamptz end,james_approved_at='2026-12-01T07:53:05Z' where id in ($1,$2)",[restored,tooNew]);
 await db.query("update user_e_signatures set updated_at='2026-12-03T00:00:00Z' where user_id=$1",[fikri]);
 await db.exec(readFileSync('supabase/migrations/20261202040742_supplier_quotation_signed_pdf.sql','utf8'));
 await db.exec(readFileSync('supabase/migrations/20261228035500_supplier_document_review.sql','utf8'));
 pendingBeforeCutover=await quote('Invoice','2026-12-01T00:00:00Z');
 pendingReviewId=(await db.query<{id:string}>('select review_signed_supplier_document($1,$2,$3,$4,$5::jsonb) id',[kevin,pendingBeforeCutover.id,pendingBeforeCutover.email,'verify',JSON.stringify(signature)])).rows[0].id;
 await db.exec('reset role');
 await db.exec(readFileSync('supabase/migrations/20261228042439_supplier_mail_review_cutover.sql','utf8'));
 await db.exec('set role service_role');
},60000);
afterAll(async()=>{await db?.close();});

describe('supplier quotation signature snapshots',()=>{
 it('restores only actual historical ink that predates the review, preserving action times',async()=>{
  const good=await state(restored),bad=await state(tooNew);
  expect(good.review_signatures).toEqual({kevin:signature,james:signature});
  expect(good.kevin_at).toContain('2026-12-01 07:48:56');expect(good.james_at).toContain('2026-12-01 07:53:05');
  expect(bad.review_signatures).toEqual({james:signature});
 });
 it.each([fikri,kevin])('stores just the actual single verifier then James in one review transaction (%s)',async actor=>{
  const q=await quote();const id=await review(actor,q);const verified=await state(id);
  expect(verified.review_stage).toBe('james');expect(verified.review_signatures).toEqual({[actor===fikri?'fikri':'kevin']:signature});
  expect((await db.query('select status from compliance_document_delivery where document_id=$1',[id])).rows).toEqual([]);
  expect(await review(actor===fikri?kevin:fikri,q,'verify',replacement)).toBe(id);
  await review(james,q,'approve',replacement);const done=await state(id);
  expect(done.review_stage).toBe('approved');expect(done.review_signatures).toEqual({...verified.review_signatures,james:replacement});
  expect(done.fikri_at).toBe(verified.fikri_at);expect(done.kevin_at).toBe(verified.kevin_at);
  expect(new Date(done.james_at!).getTime()).toBeGreaterThanOrEqual(new Date(done.fikri_at??done.kevin_at!).getTime());
  await review(james,q,'approve',signature);expect((await state(id)).review_signatures).toEqual(done.review_signatures);
  expect((await db.query('select status from compliance_document_delivery where document_id=$1',[id])).rows).toEqual([{status:'pending'}]);
 });
 it('rejects missing/invalid ink atomically and keeps original/revised provenance separate',async()=>{
  const q=await quote(),other=await quote();
  for(const bad of [null,{}, {strokes:[]},{strokes:[[[0,0],[2,1]]]},{strokes:[],imageDataUrl:'data:image/png;base64,AAAA'}]){
   await expect(review(kevin,q,'verify',bad)).rejects.toThrow('E-signature');
  }
  expect((await db.query('select id from compliance_cycle_documents where supplier_document_id=$1',[q.id])).rows).toEqual([]);
  await expect(review(kevin,{id:q.id,email:other.email})).rejects.toThrow('does not match');
  await expect(review(james,q,'approve')).rejects.toThrow('Verification is required');
  await expect(review(worker,q)).rejects.toThrow('Admin account');
 });
 it('blocks the old unsigned review path for new supplier quotations',async()=>{
  const q=await quote();
  await expect(db.query("select review_supplier_quotation($1,$2,$3,'verify')",[kevin,q.id,q.email])).rejects.toThrow('E-signature');
  const id=await review(kevin,q);
  await expect(db.query("select advance_compliance_document_review($1,$2,'james')",[james,id])).rejects.toThrow('E-signature');
 });
 it('supports the linked Cert & Servicing signed quotation RPC without a second verifier',async()=>{
  const q=await quote();
  const record=(await db.query<{id:string}>("select save_compliance_record($1,null,$2::jsonb) id",[kevin,JSON.stringify({record_type:'servicing',title:'Linked quotation',next_due_date:'2026-12-31',supplier_key:'mfe',required_evidence:[]})])).rows[0].id;
  const cycle=(await db.query<{id:string}>("select id from compliance_cycles where record_id=$1 and status='open'",[record])).rows[0].id;
  const id=(await db.query<{id:string}>("select attach_compliance_document($1,$2,'quotation',$3,null,null,null,null,$4) id",[kevin,cycle,q.id,q.email])).rows[0].id;
  expect((await db.query<{stage:string}>("select advance_signed_supplier_quotation_review($1,$2,'kevin',$3::jsonb) stage",[kevin,id,JSON.stringify(signature)])).rows[0].stage).toBe('james');
  expect((await db.query<{stage:string}>("select advance_signed_supplier_quotation_review($1,$2,'james',$3::jsonb) stage",[james,id,JSON.stringify(signature)])).rows[0].stage).toBe('approved');
  expect((await state(id)).review_signatures).toEqual({kevin:signature,james:signature});
  expect((await state(id)).cycle_id).toBe(cycle);
 });
 it('preserves the two-verifier uploaded invoice workflow and its unsigned snapshot scope',async()=>{
  const record=(await db.query<{id:string}>("select save_compliance_record($1,null,$2::jsonb) id",[kevin,JSON.stringify({record_type:'servicing',title:'Invoice unchanged',next_due_date:'2026-12-31',required_evidence:[]})])).rows[0].id;
  const cycle=(await db.query<{id:string}>("select id from compliance_cycles where record_id=$1 and status='open'",[record])).rows[0].id;
  await db.exec('reset role');await db.query("insert into storage.objects(bucket_id,name) values('compliance-documents',$1)",[`${cycle}/${hash}.pdf`]);await db.exec('set role service_role');
  const id=(await db.query<{id:string}>("select attach_compliance_document($1,$2,'invoice',null,$3,'Invoice.pdf',$4,100) id",[kevin,cycle,`${cycle}/${hash}.pdf`,hash])).rows[0].id;
  expect((await db.query<{stage:string}>("select advance_compliance_document_review($1,$2,'kevin') stage",[kevin,id])).rows[0].stage).toBe('fikri');
  expect((await db.query<{stage:string}>("select advance_compliance_document_review($1,$2,'fikri') stage",[fikri,id])).rows[0].stage).toBe('james');
  expect((await db.query<{stage:string}>("select advance_compliance_document_review($1,$2,'james') stage",[james,id])).rows[0].stage).toBe('approved');
  expect((await state(id)).review_signatures).toEqual({});
 });
 it('freezes saved ink, reviewer identity and time but allows benign metadata updates',async()=>{
  const {id}=await approved();
  await expect(db.query("update compliance_cycle_documents set review_signatures=jsonb_set(review_signatures,'{kevin}',$2::jsonb) where id=$1",[id,JSON.stringify(replacement)])).rejects.toThrow('cannot be replaced');
  await expect(db.query("update compliance_cycle_documents set kevin_verified_at=clock_timestamp() where id=$1",[id])).rejects.toThrow('cannot be replaced');
  await expect(db.query("update compliance_cycle_documents set fikri_verified_at=clock_timestamp(),fikri_verified_by=$2,review_signatures=review_signatures||jsonb_build_object('fikri',$3::jsonb) where id=$1",[id,fikri,JSON.stringify(signature)])).rejects.toThrow('already has a verifier');
  await db.query("update compliance_cycle_documents set file_name='Renamed.pdf' where id=$1",[id]);expect((await state(id)).file_name).toBe('Renamed.pdf');
 });
 it('keeps owner-only signature-table access and browser RPC/write denial',async()=>{
  await expect(db.query('select signature from user_e_signatures')).rejects.toThrow('permission denied');
  const q=await quote();await db.exec('set role authenticated');
  await expect(review(kevin,q)).rejects.toThrow('permission denied');
  await expect(db.query("update compliance_cycle_documents set review_signatures='{}'")).rejects.toThrow('permission denied');
  await expect(db.query('select queue_supplier_quotation_signed_correction($1)',[restored])).rejects.toThrow('permission denied');
  await db.exec('set role service_role');
 });
});

describe('signed correction delivery audit',()=>{
 it('preserves the original sent receipt and queues one correction without altering approval',async()=>{
  const {id}=await approved();await markSent(id);const before=await state(id);
  expect((await db.query<{queued:boolean}>('select queue_supplier_quotation_signed_correction($1) queued',[id])).rows[0].queued).toBe(true);
  expect((await db.query<{queued:boolean}>('select queue_supplier_quotation_signed_correction($1) queued',[id])).rows[0].queued).toBe(false);
  const event=(await db.query('select status,recipient,sent_at,attempted_at,attachment_sha256 from compliance_document_delivery where document_id=$1',[id])).rows[0];
  expect(event).toEqual({status:'pending',recipient:'mfetsb@gmail.com',sent_at:null,attempted_at:null,attachment_sha256:null});
  const history=(await db.query<{delivery_kind:string;source_sha256:string;attachment_sha256:string;file_name:string;recipient:string;sent:string}>('select delivery_kind,source_sha256,attachment_sha256,file_name,recipient,sent_at::text as sent from compliance_document_delivery_history where document_id=$1',[id])).rows;
  expect(history).toHaveLength(1);expect(history[0]).toMatchObject({delivery_kind:'original',source_sha256:before.sha256,attachment_sha256:before.sha256,file_name:'Quotation.pdf',recipient:'mfetsb@gmail.com'});
  expect(history[0].sent).toContain('2026-12-01 08:11:06');
  const after=await state(id);expect(after.kevin_at).toBe(before.kevin_at);expect(after.james_at).toBe(before.james_at);expect(after.review_stage).toBe('approved');
 });
 it('does not automatically queue old sent mail in the migration and refuses missing historic ink',async()=>{
  expect((await db.query<{n:number}>('select count(*)::int as n from compliance_document_delivery_history where document_id in ($1,$2)',[restored,tooNew])).rows[0].n).toBe(0);
  await markSent(tooNew);await expect(db.query('select queue_supplier_quotation_signed_correction($1)',[tooNew])).rejects.toThrow('genuinely verified');
 });
 it('does not requeue an already signed delivery or unapproved document',async()=>{
  const {id}=await approved();await markSent(id,hash);
  expect((await db.query<{queued:boolean}>('select queue_supplier_quotation_signed_correction($1) queued',[id])).rows[0].queued).toBe(false);
  const q=await quote();const pending=await review(kevin,q);await expect(db.query('select queue_supplier_quotation_signed_correction($1)',[pending])).rejects.toThrow('genuinely verified');
 });
 it('retains an append-only history and exposes it only to management',async()=>{
  const {id}=await approved();await markSent(id);await db.query('select queue_supplier_quotation_signed_correction($1)',[id]);
  await expect(db.query('delete from compliance_document_delivery_history where document_id=$1',[id])).rejects.toThrow('permission denied');
  await expect(db.query("update compliance_document_delivery_history set recipient='other@example.com' where document_id=$1",[id])).rejects.toThrow('permission denied');
  await db.exec("set role authenticated;select set_config('test.management','false',false)");
  expect((await db.query('select * from compliance_document_delivery_history where document_id=$1',[id])).rows).toEqual([]);
  await db.exec("select set_config('test.management','true',false)");
  expect((await db.query('select * from compliance_document_delivery_history where document_id=$1',[id])).rows).toHaveLength(1);
  await db.exec('set role service_role');
 });
});


describe('standalone supplier document approvals',()=>{
 async function reviewDocument(actor:string,q:{id:string;email:string},action='verify',ink:unknown=signature){
  return (await db.query<{id:string}>('select review_signed_supplier_document($1,$2,$3,$4,$5::jsonb) id',[actor,q.id,q.email,action,JSON.stringify(ink)])).rows[0].id;
 }
 it.each([[fikri,'Invoice'],[kevin,'Invoice'],[kevin,'Service Report'],[fikri,'Agreement'],[kevin,'Other Documents']])('uses one verifier and authentic James approval for %s %s',async(actor,folder)=>{
  const q=await quote(folder);
  await expect(reviewDocument(james,q,'approve')).rejects.toThrow('Verification is required');
  const other=await quote(folder);
  await expect(reviewDocument(actor,{id:q.id,email:other.email})).rejects.toThrow('does not match');
  await expect(reviewDocument(worker,q)).rejects.toThrow('Admin account');
  await expect(reviewDocument(actor,q,'verify',{})).rejects.toThrow('E-signature');
  const id=await reviewDocument(actor,q),verified=await state(id);
  expect(verified).toMatchObject({kind:'supplier_document',supplier_review_folder:folder,cycle_id:null,review_stage:'james',review_signatures:{[actor===fikri?'fikri':'kevin']:signature}});
  expect((await db.query('select status from compliance_document_delivery where document_id=$1',[id])).rows).toEqual([]);
  expect(await reviewDocument(actor===fikri?kevin:fikri,q,'verify',replacement)).toBe(id);
  await reviewDocument(james,q,'approve',replacement);
  const done=await state(id);
  expect(done.review_stage).toBe('approved');
  expect(done.review_signatures).toEqual({...verified.review_signatures,james:replacement});
  await reviewDocument(james,q,'approve',signature);
  expect((await state(id)).review_signatures).toEqual(done.review_signatures);
  expect((await db.query('select status from compliance_document_delivery where document_id=$1',[id])).rows).toEqual([{status:'pending'}]);
  if(folder!=='Agreement') await expect(db.query("update compliance_cycle_documents set supplier_review_folder='Agreement' where id=$1",[id])).rejects.toThrow('cannot be replaced');
 });
 it('preserves quotation kind and verifies it with the same generic entry point',async()=>{
  const q=await quote();
  const id=await reviewDocument(kevin,q);
  expect(await state(id)).toMatchObject({kind:'quotation',supplier_review_folder:null,review_stage:'james'});
 });
});

describe('historical supplier mail cutover',()=>{
 async function generic(actor:string,q:{id:string;email:string},action='verify'){
  return (await db.query<{id:string}>('select review_signed_supplier_document($1,$2,$3,$4,$5::jsonb) id',[actor,q.id,q.email,action,JSON.stringify(signature)])).rows[0].id;
 }
 it('keeps a genuinely verified prior pending review approved by James under its original identity',async()=>{
  expect((await state(pendingReviewId)).review_stage).toBe('james');
  expect(await generic(james,pendingBeforeCutover,'approve')).toBe(pendingReviewId);
  expect((await state(pendingReviewId)).review_stage).toBe('approved');
  expect((await db.query('select status from compliance_document_delivery where document_id=$1',[pendingReviewId])).rows).toEqual([{status:'pending'}]);
 });
 it('archives historical backfill without creating a standalone review via either signed entry point',async()=>{
  const q=await quote('Quotation','2026-12-01T00:00:00Z');
  await expect(generic(kevin,q)).rejects.toThrow('archive-only');
  await expect(review(kevin,q)).rejects.toThrow('archive-only');
  expect((await db.query('select id from supplier_mail_documents where id=$1',[q.id])).rows).toEqual([{id:q.id}]);
  expect((await db.query('select id from compliance_cycle_documents where supplier_document_id=$1',[q.id])).rows).toEqual([]);
 });
 it('rejects old invoice and exact old PDF later resent in newly received mail',async()=>{
  const q=await quote('Invoice','2026-12-01T00:00:00Z');
  await expect(generic(kevin,q)).rejects.toThrow('archive-only');
  const fresh=await quote('Invoice','2026-12-29T01:00:00Z');
  await db.exec('reset role');
  await db.query("insert into supplier_mail_attachments(message_id,part_id,file_name,document_id) values($1,'2','Old invoice.pdf',$2)",[fresh.email,q.id]);
  await db.exec('set role service_role');
  await expect(generic(kevin,{id:q.id,email:fresh.email})).rejects.toThrow('archive-only');
  expect((await db.query('select * from supplier_mail_review_candidates(array[$1::uuid,$2::uuid])',[q.id,fresh.id])).rows).toEqual([{document_id:fresh.id,source_message_id:fresh.email}]);
  const id=await generic(fikri,fresh);await generic(james,fresh,'approve');expect((await state(id)).review_stage).toBe('approved');
 });
 it('allows the precise explicitly approved SIGMA exception, not any other older document',async()=>{
  await db.exec('reset role');
  const sigma='80000000-0000-4000-8000-000000000999',msg='1a2baad1031b9435';
  await db.query("insert into supplier_emails(id,company,sender,subject,received_at) values($1,'sigma','yuva.raj@sigmamy.com','Invoice','2026-12-28T03:23:45Z')",[msg]);
  await db.query("insert into supplier_mail_documents(id,company,content_hash,file_name,folder,storage_path,size_bytes) values($1,'sigma','dec46dd64e1022ef1fb60b88f739a4f8daeebedf2b99bca9f71e1afb1f61cb2f','Invoice.pdf','Invoice','fixture/sigma.pdf',100)",[sigma]);
  await db.query("insert into supplier_mail_attachments(message_id,part_id,file_name,document_id) values($1,'1','Invoice.pdf',$2)",[msg,sigma]);
  await db.exec("set role authenticated;select set_config('test.management','false',false)");
  expect((await db.query('select * from supplier_mail_review_candidates(array[$1::uuid])',[sigma])).rows).toEqual([]);
  await db.exec("select set_config('test.management','true',false)");
  expect((await db.query('select * from supplier_mail_review_candidates(array[$1::uuid])',[sigma])).rows).toEqual([{document_id:sigma,source_message_id:msg}]);
  await db.exec('set role service_role');
  const id=await generic(kevin,{id:sigma,email:msg});expect((await state(id)).review_stage).toBe('james');
  await generic(james,{id:sigma,email:msg},'approve');expect((await state(id)).review_stage).toBe('approved');
 });
});
