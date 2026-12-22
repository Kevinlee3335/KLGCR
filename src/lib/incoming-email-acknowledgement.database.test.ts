// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';

const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const oldSupplier='aaaaaaaaaaaa';
const newSupplier='bbbbbbbbbbbb';
const laterSupplier='cccccccccccc';
const migration='supabase/migrations/20261222042207_acknowledge_incoming_email.sql';

it('acknowledges exact arrivals per active Admin, keeps historical mail and all pending business work, and is retry-safe',async()=>{
  const db=new PGlite();
  const readMigration=(path:string)=>readFileSync(path,'utf8');
  const auth=async(id:string)=>{
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
  };
  const ack=async(kind:string,source:string)=>
    (await db.query<{ids:string[]}>('select acknowledge_incoming_email($1,$2) ids',[kind,source])).rows[0].ids;
  const rows=async(kind:string,source:string)=>
    (await db.query<{id:string;recipient_id:string;read_at:string|null;cancelled_at:string|null;push_accepted_at:string|null}>(
      `select n.id,n.recipient_id,n.read_at::text,o.cancelled_at::text,o.push_accepted_at::text
       from incoming_mail_push_outbox o join app_notifications n on o.id=n.id
       where o.source_kind=$1 and o.source_id=$2 order by n.recipient_id`,[kind,source])).rows;
  try{
    await db.exec(`set timezone='UTC'; create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to authenticated,anon;
      create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
      create table app_notifications(id uuid primary key,recipient_id uuid,type text,title text,body text,href text,entity_id uuid,created_at timestamptz default now(),read_at timestamptz);
      create table payment_mail_messages(id uuid primary key,status text,ingestion_completed_at timestamptz);
      create table supplier_emails(id text primary key,company text);
      create table supplier_email_reads(message_id text references supplier_emails(id),user_id uuid references profiles(id),read_at timestamptz not null default now(),primary key(user_id,message_id));
      alter table supplier_email_reads enable row level security;
      create policy read_own on supplier_email_reads for select to authenticated using (user_id=auth.uid());
      create policy insert_own on supplier_email_reads for insert to authenticated with check (user_id=auth.uid());
      grant select,insert on supplier_email_reads to authenticated;
      create table unifi_payment_receipts(id uuid primary key, invoice_id uuid);
      create table official_receipts(id uuid primary key,amount numeric);
      create table compliance_review(id uuid primary key,status text);
      grant select on profiles to service_role;
      grant select,insert,update on app_notifications,payment_mail_messages,supplier_emails,unifi_payment_receipts to service_role;
      insert into profiles values('${uuid(1)}','admin',true,null),('${uuid(2)}','admin',true,null),
        ('${uuid(3)}','management_viewer',true,null),('${uuid(4)}','admin',false,null),('${uuid(5)}','admin',true,now()),('${uuid(6)}','utmspace_viewer',true,null);
      insert into supplier_emails values('${oldSupplier}','sigma');
      insert into supplier_email_reads values('${oldSupplier}','${uuid(1)}','2026-12-01T03:00:00Z');
      insert into payment_mail_messages values('${uuid(10)}','pending_verification',now());
      insert into unifi_payment_receipts values('${uuid(20)}',null);
      insert into official_receipts values('${uuid(30)}',107.70);
      insert into compliance_review values('${uuid(40)}','pending_verification');`);
    await db.exec(readMigration('supabase/migrations/20261207084724_incoming_mail_phone_notifications.sql'));
    await db.exec(readMigration('supabase/migrations/20261208041327_resolve_payment_mail_notices.sql'));
    await db.exec(readMigration(migration));
    expect((await db.query('select acknowledged_at from supplier_email_reads')).rows).toEqual([{acknowledged_at:null}]);

    await db.exec('set role service_role');
    await db.query('insert into supplier_emails values($1,\'sigma\'),($2,\'sigma\')',[newSupplier,laterSupplier]);
    await db.query("insert into payment_mail_messages values($1,'pending_verification',now()),($2,'needs_review',now())",[uuid(11),uuid(12)]);
    await db.query('insert into unifi_payment_receipts values($1,null),($2,null)',[uuid(21),uuid(22)]);
    await db.query("insert into app_notifications(id,recipient_id,type,title,body,href,entity_id) values($1,$2,'document_verification','Review','Pending','/admin/document-review/test',$3)",[uuid(90),uuid(1),uuid(11)]);
    // A phone push already accepted by the provider must remain an accepted event.
    await db.query("update incoming_mail_push_outbox set push_accepted_at='2026-12-22T03:00:00Z' where source_kind='unifi_receipt' and source_id=$1 and recipient_id=$2",[uuid(21),uuid(1)]);
    // A historical bell read must not have its timestamp rewritten by the new action.
    await db.query("update app_notifications set read_at='2026-12-22T03:10:00Z' where type='incoming_email' and entity_id=$1 and recipient_id=$2",[uuid(21),uuid(1)]);
    await db.exec('reset role');
    const supplierBefore=await rows('supplier',newSupplier);
    const paymentBefore=await rows('payment',uuid(11));
    const receiptBefore=await rows('unifi_receipt',uuid(21));
    expect(supplierBefore).toHaveLength(2);
    expect(paymentBefore).toHaveLength(2);
    expect(receiptBefore).toHaveLength(2);

    await auth(uuid(1));
    // Opening a legacy email must not be treated as acknowledgement.
    await db.query('insert into supplier_email_reads(message_id,user_id) values($1,$2) on conflict do nothing',[newSupplier,uuid(1)]);
    const beforeRead=(await db.query<{at:string}>('select read_at::text at from supplier_email_reads where message_id=$1',[newSupplier])).rows[0].at;
    expect(await ack('supplier',newSupplier)).toEqual([supplierBefore[0].id]);
    expect(await ack('supplier',oldSupplier)).toEqual([]);
    expect(await ack('payment',uuid(11))).toEqual([paymentBefore[0].id]);
    expect(await ack('unifi_receipt',uuid(21))).toEqual([receiptBefore[0].id]);
    expect(await ack('payment',uuid(10))).toEqual([]); // Legacy source, no new arrival notification.
    expect(await ack('unifi_receipt',uuid(20))).toEqual([]);
    await expect(ack('supplier','dddddddddddd')).rejects.toThrow('Email not found');
    await expect(ack('supplier','../bad')).rejects.toThrow('Invalid email identifier');
    await expect(ack('payment',uuid(99))).rejects.toThrow('Email not found');
    await expect(ack('other',uuid(11))).rejects.toThrow('Unsupported email source');
    await db.exec('reset role');

    const supplierAfter=await rows('supplier',newSupplier);
    const paymentAfter=await rows('payment',uuid(11));
    const receiptAfter=await rows('unifi_receipt',uuid(21));
    expect(supplierAfter[0].read_at).not.toBeNull();
    expect(supplierAfter[0].cancelled_at).not.toBeNull();
    expect(paymentAfter[0].read_at).not.toBeNull();
    expect(paymentAfter[0].cancelled_at).not.toBeNull();
    expect(receiptAfter[0].read_at).toBe(receiptBefore[0].read_at);
    expect(receiptAfter[0].push_accepted_at).toBe(receiptBefore[0].push_accepted_at);
    expect(receiptAfter[0].cancelled_at).toBeNull();
    expect(supplierAfter[1]).toEqual(supplierBefore[1]);
    expect(paymentAfter[1]).toEqual(paymentBefore[1]);
    expect(receiptAfter[1]).toEqual(receiptBefore[1]);
    // The second Unifi receipt shares the same destination path, not the same source.
    expect((await rows('unifi_receipt',uuid(22))).every(r=>r.read_at===null&&r.cancelled_at===null)).toBe(true);
    expect((await rows('payment',uuid(12))).every(r=>r.read_at===null&&r.cancelled_at===null)).toBe(true);
    expect((await rows('supplier',laterSupplier)).every(r=>r.read_at===null&&r.cancelled_at===null)).toBe(true);
    expect((await db.query('select read_at from app_notifications where id=$1',[uuid(90)])).rows).toEqual([{read_at:null}]);
    const beforeRetry=(await db.query<{message_id:string;read_at:string;acknowledged_at:string}>(
      'select message_id,read_at::text,acknowledged_at::text from supplier_email_reads order by message_id')).rows;
    expect(beforeRetry[0].read_at).toContain('2026-12-01 03:00:00');
    expect(beforeRetry[1].read_at).toBe(beforeRead);
    expect(beforeRetry.every(r=>r.acknowledged_at!==null)).toBe(true);

    // Only the actor may acknowledge, and the initial timestamp is retained on retry.
    await auth(uuid(1));
    expect(await ack('supplier',newSupplier)).toEqual([supplierBefore[0].id]);
    expect(await ack('payment',uuid(11))).toEqual([paymentBefore[0].id]);
    await db.exec('reset role');
    expect(await rows('payment',uuid(11))).toEqual(paymentAfter);
    expect(await rows('supplier',newSupplier)).toEqual(supplierAfter);
    expect((await db.query('select message_id,read_at::text,acknowledged_at::text from supplier_email_reads order by message_id')).rows).toEqual(beforeRetry);

    for(const n of [3,4,5,6]){
      await auth(uuid(n));
      await expect(ack('supplier',laterSupplier)).rejects.toThrow('Only an active Admin');
    }
    await auth(uuid(3));
    await expect(db.query('insert into supplier_email_reads(message_id,user_id,acknowledged_at) values($1,$2,now())',[laterSupplier,uuid(3)])).rejects.toThrow('permission denied');
    // Legacy read-only viewer behavior is preserved (view/read flag; no acknowledgement write).
    await db.query('insert into supplier_email_reads(message_id,user_id) values($1,$2)',[laterSupplier,uuid(3)]);
    await expect(db.query('update supplier_email_reads set acknowledged_at=now() where message_id=$1',[laterSupplier])).rejects.toThrow('permission denied');
    await db.exec('reset role; set role anon');
    await expect(ack('payment',uuid(11))).rejects.toThrow('permission denied');
    await db.exec('reset role');
    expect((await db.query('select status from payment_mail_messages where id=$1',[uuid(11)])).rows).toEqual([{status:'pending_verification'}]);
    expect((await db.query('select invoice_id from unifi_payment_receipts where id=$1',[uuid(21)])).rows).toEqual([{invoice_id:null}]);
    expect((await db.query('select status from compliance_review')).rows).toEqual([{status:'pending_verification'}]);
    expect((await db.query('select amount::float amount from official_receipts')).rows).toEqual([{amount:107.70}]);
    expect((await db.query('select id from supplier_emails')).rows).toHaveLength(3);
    // An independent later business review still resolves the other recipient's arrival.
    await db.exec('set role service_role');
    await db.query("update payment_mail_messages set status='verified' where id=$1",[uuid(11)]);
    await db.exec('reset role');
    expect((await rows('payment',uuid(11))).every(r=>r.read_at!==null&&r.cancelled_at!==null)).toBe(true);
  }finally{await db.close();}
},20000);
