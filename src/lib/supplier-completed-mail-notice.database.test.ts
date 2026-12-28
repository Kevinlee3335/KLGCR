// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';

it('clears only completed exact supplier arrivals, on either final delivery order, preserving audits and unrelated pending alerts',async()=>{
 const db=new PGlite();
 const sentAt='2026-12-28T07:31:03Z';
 try{
 await db.exec(`
 set timezone='UTC'; create role anon;create role authenticated;create role service_role bypassrls;
 create table supplier_mail_attachments(message_id text,document_id int,issue text);
 create table compliance_cycle_documents(id int primary key,source text,source_message_id text,supplier_document_id int,kind text,supplier_review_folder text,review_stage text,james_approved_by int,james_approved_at timestamptz);
 create function public.compliance_review_recipient(text) returns int language sql as $$select 7$$;
 create table compliance_document_delivery(document_id int primary key,status text,recipient text,sent_at timestamptz,attachment_sha256 text);
 create table compliance_document_delivery_history(document_id int,delivery_kind text,recipient text,sent_at timestamptz,attachment_sha256 text);
 create table supplier_acknowledgement_outbox(message_id text primary key,status text,sent_at timestamptz,gmail_message_id text);
 create table app_notifications(id int primary key,recipient_id int,type text,read_at timestamptz);
 create table incoming_mail_push_outbox(id int primary key,recipient_id int,source_kind text,source_id text,push_accepted_at timestamptz,cancelled_at timestamptz,locked_until timestamptz,claim_token text,last_error text);
 create table supplier_email_reads(message_id text,acknowledged_at timestamptz);
 grant select,update on all tables in schema public to service_role;
 insert into supplier_email_reads values ('sigma',null);
 -- Each case has two arrival recipients. Case 1 is a real-completion backfill;
 -- 2 and 3 finish in opposite orders; 4 mixed; 5 missing signed history;
 -- 6 approval pending; 7 attachment issue; 8 quotation; 9 other source.
 insert into supplier_mail_attachments select 'm'||i,i,null from generate_series(1,9) i;
 insert into supplier_mail_attachments values('m4',44,null),('m7',null,'download failed');
 insert into compliance_cycle_documents
 select i,case when i=9 then 'upload' else 'supplier_email' end,'m'||i,i,
 case when i=8 then 'quotation' else 'supplier_document' end,
 case when i=8 then null else 'Invoice' end,
 case when i=6 then 'james' else 'approved' end,7,'${sentAt}' from generate_series(1,9) i;
 insert into compliance_document_delivery select i,case when i=3 or i=8 then 'pending' else 'sent' end,
 case when i=8 then 'supplier@example.test' else 'account1@keanlenggroup.com' end,
 '${sentAt}','hash'||i from generate_series(1,9) i;
 insert into compliance_document_delivery_history
 select document_id,'signed',recipient,sent_at,attachment_sha256 from compliance_document_delivery where document_id<>5;
 insert into supplier_acknowledgement_outbox select 'm'||i,case when i=2 then 'sending' else 'sent' end,'${sentAt}','gmail'||i from generate_series(1,9) i where i<>8;
 insert into incoming_mail_push_outbox
 select i*10+r,r,'supplier','m'||i,case when r=1 then '${sentAt}'::timestamptz else null end,null,now(),'lease',null
 from generate_series(1,9) i cross join generate_series(1,2) r;
 insert into app_notifications select id,recipient_id,'incoming_email',null from incoming_mail_push_outbox;
 update app_notifications set read_at='2026-12-01T00:00:00Z' where id=11;
 insert into incoming_mail_push_outbox values(100,1,'payment','m1',null,null,null,null,null);
 insert into app_notifications values(100,1,'incoming_email',null),(101,1,'document_approval_requested',null);
 `);
 await db.exec(readFileSync('supabase/migrations/20261228080005_resolve_completed_supplier_mail_notices.sql','utf8'));
 const cleared=async()=>(await db.query<{id:number}>('select id from app_notifications where read_at is not null order by id')).rows.map(r=>r.id);
 expect(await cleared()).toEqual([11,12]);
 expect((await db.query("select read_at::text from app_notifications where id=11")).rows).toEqual([{read_at:'2026-12-01 00:00:00+00'}]);
 expect((await db.query("select id from incoming_mail_push_outbox where cancelled_at is not null order by id")).rows).toEqual([{id:12}]);
 expect((await db.query("select push_accepted_at::text from incoming_mail_push_outbox where id=11")).rows[0]).toEqual({push_accepted_at:'2026-12-28 07:31:03+00'});
 await db.exec("set role service_role; update supplier_acknowledgement_outbox set status='sent' where message_id='m2'; update compliance_document_delivery set status='sent' where document_id in (3,8); reset role;");
 expect(await cleared()).toEqual([11,12,21,22,31,32,81,82]);
 // Repeated callbacks are idempotent. Mixed and failed cases remain actionable.
 const before=(await db.query('select id,read_at::text from app_notifications order by id')).rows;
 await db.exec("set role service_role; update compliance_document_delivery set status='sent' where document_id in (1,2,3,4,5,6,7,8,9); reset role;");
 expect((await db.query('select id,read_at::text from app_notifications order by id')).rows).toEqual(before);
 expect((await db.query('select * from supplier_email_reads')).rows).toEqual([{message_id:'sigma',acknowledged_at:null}]);
 expect((await db.query("select count(*)::int count from compliance_document_delivery_history")).rows).toEqual([{count:8}]);
 for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);
   await expect(db.query("select public.resolve_completed_supplier_mail_notices('m4')")).rejects.toThrow('permission denied');
   await db.exec('reset role');
 }
 }finally{await db.close();}
},120000);
