// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;

it('queues new email once for active Admins, retains OCR failures, protects old records and leases phone delivery',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
   create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
   create table app_notifications(id uuid primary key,recipient_id uuid,type text,title text,body text,href text,entity_id uuid);
   create table payment_mail_messages(id uuid primary key,status text,ingestion_completed_at timestamptz);
   create table supplier_emails(id text primary key,company text);
   create table unifi_payment_receipts(id uuid primary key);
   create table official_receipts(id uuid primary key,amount numeric);
   grant select on profiles to service_role;
   grant select,insert,update on app_notifications,payment_mail_messages,supplier_emails,unifi_payment_receipts to service_role;
   insert into profiles values('${uuid(1)}','admin',true,null),('${uuid(2)}','admin',true,null),
    ('${uuid(3)}','management_viewer',true,null),('${uuid(4)}','admin',false,null),('${uuid(5)}','admin',true,now());
   insert into payment_mail_messages values('${uuid(10)}','verified',now());
   insert into supplier_emails values('legacy','sigma');
   insert into official_receipts values('${uuid(20)}',107.70);`);
  await db.exec(readFileSync('supabase/migrations/20261207084724_incoming_mail_phone_notifications.sql','utf8'));
  expect((await db.query('select * from app_notifications')).rows).toHaveLength(0);
  await db.exec('set role authenticated');
  await expect(db.query('select * from incoming_mail_push_outbox')).rejects.toThrow('permission denied');
  await expect(db.query('select claim_incoming_mail_push($1,$2)',[uuid(10),uuid(99)])).rejects.toThrow('permission denied');
  await db.exec('set role service_role');
  await db.query("insert into payment_mail_messages values($1,'needs_review',null)",[uuid(11)]);
  expect((await db.query('select * from app_notifications')).rows).toHaveLength(0);
  // Reading service failed, but final ingestion must still raise a reminder.
  await db.query('update payment_mail_messages set ingestion_completed_at=now() where id=$1',[uuid(11)]);
  await db.query('update payment_mail_messages set ingestion_completed_at=now() where id=$1',[uuid(11)]);
  await db.query("insert into payment_mail_messages values($1,'ignored',now()),($2,'duplicate',now())",[uuid(12),uuid(13)]);
  await db.query("insert into supplier_emails values('abc123','sigma') on conflict do nothing");
  await db.query("insert into supplier_emails values('abc123','sigma') on conflict do nothing");
  await db.query('insert into unifi_payment_receipts values($1)',[uuid(14)]);
  const rows=(await db.query<{id:string;recipient_id:string;source_kind:string;source_id:string;href:string}>('select * from incoming_mail_push_outbox order by source_kind,recipient_id')).rows;
  expect(rows).toHaveLength(8);
  expect(new Set(rows.map(r=>r.recipient_id))).toEqual(new Set([uuid(1),uuid(2)]));
  expect((await db.query('select * from app_notifications')).rows).toHaveLength(8);
  expect(rows.find(r=>r.source_kind==='payment' && r.source_id===uuid(11))?.href).toBe(`/admin/payment-verification?id=${uuid(11)}`);
  expect(rows.find(r=>r.source_kind==='supplier')?.href).toBe('/documents/suppliers/sigma/emails/abc123');
  const event=rows[0];
  const claim=(id:string,token:number)=>db.query<{claimed:boolean}>('select claim_incoming_mail_push($1,$2) claimed',[id,uuid(token)]);
  expect((await claim(event.id,90)).rows[0].claimed).toBe(true);
  expect((await claim(event.id,91)).rows[0].claimed).toBe(false);
  await db.query('update incoming_mail_push_outbox set locked_until=null,next_attempt_at=now()+interval \'5 minutes\' where id=$1',[event.id]);
  expect((await claim(event.id,92)).rows[0].claimed).toBe(false);
  await db.query('update incoming_mail_push_outbox set next_attempt_at=now(),push_accepted_at=now() where id=$1',[event.id]);
  expect((await claim(event.id,93)).rows[0].claimed).toBe(false);
  await db.exec('reset role');
  await db.query('update profiles set is_active=false where id=$1',[uuid(2)]);
  await db.exec('set role service_role');
  const removed=rows.find(r=>r.recipient_id===uuid(2))!;
  expect((await claim(removed.id,94)).rows[0].claimed).toBe(false);
  expect((await db.query<{cancelled_at:string}>('select cancelled_at from incoming_mail_push_outbox where id=$1',[removed.id])).rows[0].cancelled_at).not.toBeNull();
  await db.exec('reset role');
  expect((await db.query('select amount::float amount from official_receipts')).rows).toEqual([{amount:107.70}]);
  expect((await db.query('select status from payment_mail_messages where id=$1',[uuid(11)])).rows).toEqual([{status:'needs_review'}]);
 }finally{await db.close();}
},20000);
