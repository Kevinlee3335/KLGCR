// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;

it('repairs historical alerts, resolves all recipients atomically, preserves pending review and finance history',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
   create table payment_mail_messages(id uuid primary key,status text,receipt_id uuid);
   create table app_notifications(id uuid primary key,type text,entity_id uuid,href text,read_at timestamptz);
   create table incoming_mail_push_outbox(id uuid primary key,source_kind text,source_id text,
    push_accepted_at timestamptz,cancelled_at timestamptz,locked_until timestamptz,claim_token uuid,last_error text);
   create table official_receipts(id uuid primary key,amount numeric);
   grant select,update on payment_mail_messages,app_notifications,incoming_mail_push_outbox to service_role;
   insert into official_receipts values('${id(99)}',107.70);
   insert into payment_mail_messages values('${id(1)}','verified','${id(99)}'),('${id(2)}','needs_review',null),
    ('${id(3)}','duplicate',null),('${id(4)}','pending_verification',null);
   insert into app_notifications
    select id,'incoming_email',id,'/admin/payment-verification?id='||id::text,null from payment_mail_messages;
   insert into incoming_mail_push_outbox(id,source_kind,source_id,locked_until,claim_token)
    select id,'payment',id::text,now()+interval '2 minutes','${id(98)}' from payment_mail_messages;
   insert into app_notifications values('${id(10)}','incoming_email','${id(2)}','/admin/payment-verification?id=${id(2)}',null),
    ('${id(11)}','job_assigned','${id(2)}','/staff',null),
    ('${id(12)}','incoming_email','${id(2)}','/documents/unifi-receipts',null);`);
  const migration=readFileSync('supabase/migrations/20261208041327_resolve_payment_mail_notices.sql','utf8');
  await db.exec(migration);
  const unread=async()=> (await db.query<{id:string}>('select id from app_notifications where read_at is null order by id')).rows.map(r=>r.id);
  expect(await unread()).toEqual([2,3,4,10,11,12].map(id));
  expect((await db.query('select claim_token from incoming_mail_push_outbox where id=$1',[id(1)])).rows).toEqual([{claim_token:null}]);
  const before=(await db.query('select * from official_receipts')).rows;
  await db.exec('set role authenticated');
  await expect(db.query('select resolve_payment_mail_notices()')).rejects.toThrow('permission denied');
  await db.exec('set role service_role');
  await db.exec('begin');
  await db.query("update payment_mail_messages set status='verified' where id=$1",[id(2)]);
  expect(await unread()).toEqual([3,4,11,12].map(id));
  await db.exec('rollback');
  expect(await unread()).toEqual([2,3,4,10,11,12].map(id));
  await db.query("update payment_mail_messages set status='verified' where id=$1",[id(2)]);
  const first=(await db.query('select read_at from app_notifications where id=$1',[id(2)])).rows;
  await db.query("update payment_mail_messages set status='verified' where id=$1",[id(2)]);
  expect((await db.query('select read_at from app_notifications where id=$1',[id(2)])).rows).toEqual(first);
  await db.query("update payment_mail_messages set status='rejected' where id=$1",[id(3)]);
  await db.query("update payment_mail_messages set status='ignored' where id=$1",[id(4)]);
  expect(await unread()).toEqual([11,12].map(id));
  expect((await db.query('select claim_token,cancelled_at is not null as cancelled from incoming_mail_push_outbox')).rows)
   .toEqual(Array.from({length:4},()=>({claim_token:null,cancelled:true})));
  await db.exec('reset role');
  expect((await db.query('select * from official_receipts')).rows).toEqual(before);
 }finally{await db.close();}
},20000);
