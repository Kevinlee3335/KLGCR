// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
it('audits old OCR, serializes rereads, rejects browser access, and never overwrites a concurrently verified payment',async()=>{
 const db=new PGlite();
 const begin=(request:number,message=3,actor=1)=>db.query<{state:string}>('select begin_payment_mail_read($1,$2,$3,$4) state',[id(request),id(message),id(message+1),id(actor)]);
 const extraction={source:'ai',evidenceText:'107.70',classification:'payment_proof',amount:107.70};
 const summary={status:'pending_verification',extraction_status:'ready',suggested_amount:107.70,suggested_paid_on:'2026-12-01',suggested_reference:'REFERENCE123',suggested_invoice_numbers:[],review_reasons:[],extraction_details:{}};
 const finish=(request:number)=>db.query<{state:string}>('select finish_payment_mail_read($1,$2,$3,$4) state',[id(request),id(1),extraction,summary]);
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table profiles(id uuid primary key,role text,is_active boolean default true,deleted_at timestamptz);
 create table payment_mail_messages(id uuid primary key,status text,receipt_id uuid,duplicate_of uuid,ingestion_completed_at timestamptz,updated_at timestamptz,extraction_status text,suggested_amount numeric,suggested_paid_on date,suggested_reference text,review_reasons text[],extraction_details jsonb,suggested_invoice_numbers text[]);
 create table payment_mail_attachments(id uuid primary key,message_id uuid references payment_mail_messages(id),status text,content_hash text,extraction_details jsonb,extraction_text text);
 create table official_receipts(id uuid primary key);
 grant select on profiles,official_receipts to service_role;grant select,update on payment_mail_messages,payment_mail_attachments to service_role;
 insert into profiles(id,role) values('${id(1)}','admin'),('${id(2)}','management_viewer');
 insert into payment_mail_messages(id,status,ingestion_completed_at,updated_at,extraction_status,review_reasons,extraction_details) values('${id(3)}','needs_review',now(),now(),'needs_review',array['Original service failure'],'{}'),('${id(5)}','needs_review',now(),now(),'needs_review',array['Original service failure'],'{}');
 insert into payment_mail_attachments values('${id(4)}','${id(3)}','ready','original-hash','{"source":"unavailable","reviewReasons":["Original service failure"]}',''),('${id(6)}','${id(5)}','ready','other-hash','{"source":"unavailable"}','');`);
 await db.exec(readFileSync('supabase/migrations/20261207080753_payment_proof_reread_audit.sql','utf8'));
 await db.exec('set role authenticated');await expect(begin(10)).rejects.toThrow('permission denied');await expect(db.query('select * from payment_mail_read_attempts')).rejects.toThrow('permission denied');
 await db.exec('set role service_role');await expect(begin(10,3,2)).rejects.toThrow('Admin permission');
 expect((await begin(10)).rows[0].state).toBe('claimed');
 await expect(begin(11)).rejects.toThrow('already in progress');await expect(begin(10)).rejects.toThrow('already in progress');
 expect((await db.query('select * from official_receipts')).rows).toHaveLength(0);
 expect((await finish(10)).rows[0].state).toBe('completed');
 expect((await begin(10)).rows[0].state).toBe('completed');expect((await finish(10)).rows[0].state).toBe('completed');
 expect((await db.query<{previous_result:{attachment:{source:string}}}>('select previous_result from payment_mail_read_attempts where id=$1',[id(10)])).rows[0].previous_result.attachment.source).toBe('unavailable');
 expect((await db.query<{suggested_amount:number;status:string}>('select suggested_amount::float,status from payment_mail_messages where id=$1',[id(3)])).rows[0]).toEqual({suggested_amount:107.7,status:'pending_verification'});
 expect((await begin(12,5)).rows[0].state).toBe('claimed');
 // Another Admin finishes real bank verification before OCR returns.
 await db.query("update payment_mail_messages set status='verified',receipt_id=$1,updated_at=clock_timestamp() where id=$2",[id(50),id(5)]);
 expect((await finish(12)).rows[0].state).toBe('superseded');
 expect((await db.query<{extraction_details:{source:string}}>('select extraction_details from payment_mail_attachments where id=$1',[id(6)])).rows[0].extraction_details.source).toBe('unavailable');
 await expect(begin(13,5)).rejects.toThrow('Only pending');
 // A killed request can be acknowledged after expiry without spending AI again.
 expect((await begin(20)).rows[0].state).toBe('claimed');
 await db.query("update payment_mail_read_attempts set started_at=now()-interval '100 seconds' where id=$1",[id(20)]);
 expect((await begin(20)).rows[0].state).toBe('superseded');
 expect((await begin(21)).rows[0].state).toBe('claimed');
 expect((await finish(20)).rows[0].state).toBe('superseded');
 expect((await finish(21)).rows[0].state).toBe('completed');

 expect((await db.query('select * from official_receipts')).rows).toHaveLength(0);
 }finally{await db.close();}
},20000);
