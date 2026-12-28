// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
it('queues exactly one supplier acknowledgement on either explicit click or James invoice approval, never historical backfill',async()=>{
 const db=new PGlite();
 try{
 const kevin='11111111-1111-4111-8111-111111111111',james='22222222-2222-4222-8222-222222222222';
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema auth;create schema incoming_mail_private;
 grant usage on schema auth,incoming_mail_private to authenticated;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table public.profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
 insert into profiles values ('${kevin}','admin',true,null),('${james}','admin',true,null);
 grant select on profiles to authenticated;
 create table supplier_emails(id text primary key,company text,received_at timestamptz);
 insert into supplier_emails values ('1a2baad1031b9435','sigma','2026-12-28 03:00Z'),('111111111111','mfe','2026-12-28 05:00Z'),('222222222222','mfe','2026-12-28 05:00Z'),('333333333333','mfe','2026-10-01 01:00Z'),('444444444444','mfe','2026-12-28 05:00Z');
 create function incoming_mail_private.acknowledge_incoming_email(text,text) returns uuid[] language sql security definer as $$select array[]::uuid[]$$;
 create function public.compliance_review_recipient(text) returns uuid language sql as $$select '${james}'::uuid$$;
 create table compliance_cycle_documents(id serial primary key,source text,kind text,supplier_review_folder text,source_message_id text,review_stage text,james_approved_by uuid,james_approved_at timestamptz);
 insert into compliance_cycle_documents(source,kind,supplier_review_folder,source_message_id,review_stage) values
 ('supplier_email','supplier_document','Invoice','1a2baad1031b9435','james'),
 ('supplier_email','supplier_document','Invoice','111111111111','james'),
 ('supplier_email','quotation',null,'444444444444','james'),
 ('supplier_email','supplier_document','Invoice','333333333333','james');`);
 await db.exec(readFileSync('supabase/migrations/20261228071000_supplier_acknowledgement_outbox.sql','utf8'));
 expect((await db.query('select * from supplier_acknowledgement_outbox')).rows).toHaveLength(0);
 await db.exec(`set role authenticated;select set_config('request.jwt.claim.sub','${kevin}',false);select public.acknowledge_incoming_email('supplier','111111111111');select public.acknowledge_incoming_email('supplier','222222222222');select public.acknowledge_incoming_email('supplier','333333333333');reset role;`);
 await db.exec(`update compliance_cycle_documents set review_stage='approved',james_approved_by='${james}',james_approved_at=now();`);
 await db.exec(`set role authenticated;select set_config('request.jwt.claim.sub','${james}',false);select public.acknowledge_incoming_email('supplier','1a2baad1031b9435');reset role;`);
 expect((await db.query('select message_id,reason,status from supplier_acknowledgement_outbox order by message_id')).rows).toEqual([
  {message_id:'111111111111',reason:'acknowledge',status:'pending'},
  {message_id:'1a2baad1031b9435',reason:'invoice_approved',status:'pending'},
  {message_id:'222222222222',reason:'acknowledge',status:'pending'},
 ]);
 await db.exec('set role authenticated');
 await expect(db.exec("update supplier_acknowledgement_outbox set status='sent'")).rejects.toThrow();
 }finally{await db.close();}
},120000);
