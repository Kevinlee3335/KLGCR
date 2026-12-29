// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';

const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const oldSupplier='aaaaaaaaaaaa';
const newSupplier='bbbbbbbbbbbb';
const laterSupplier='cccccccccccc';
const migration='supabase/migrations/20261222042207_acknowledge_incoming_email.sql';

it('synchronizes explicit team acknowledgement, backfills only genuine history, and preserves business work',async()=>{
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
    // Genuine legacy acknowledgements, ordinary bell reads, and accepted push history.
    await auth(uuid(1));
    await ack('supplier',newSupplier);
    await auth(uuid(2));
    await ack('unifi_receipt',uuid(21));
    await db.exec('reset role');
    await db.query("update app_notifications set read_at='2026-12-22T03:11:00Z' where type='incoming_email' and entity_id=$1 and recipient_id=$2",[uuid(11),uuid(1)]);
    const priorSupplier=await rows('supplier',newSupplier);
    const priorReceipt=await rows('unifi_receipt',uuid(21));
    const priorPayment=await rows('payment',uuid(11));
    await db.exec(`alter table supplier_emails add column received_at timestamptz;
      update supplier_emails set received_at='2026-12-28T05:00:00Z' where id='${laterSupplier}';
      create function public.compliance_review_recipient(text) returns uuid language sql as $$select '${uuid(2)}'::uuid$$;
      create table compliance_cycle_documents(id serial primary key,source text,kind text,supplier_review_folder text,source_message_id text,review_stage text,james_approved_by uuid,james_approved_at timestamptz);`);
    await db.exec(readMigration('supabase/migrations/20261228071000_supplier_acknowledgement_outbox.sql'));
        await db.exec(readMigration('supabase/migrations/20261229080000_team_incoming_email_acknowledgement.sql'));
    expect((await db.query('select * from supplier_acknowledgement_outbox')).rows).toHaveLength(0);
    const audit=async(kind:string,source:string)=>(await db.query(
      'select acknowledged_by,acknowledged_at::text,evidence from incoming_mail_private.team_acknowledgements where source_kind=$1 and source_id=$2',[kind,source])).rows;
    const supplierAudit=await audit('supplier',newSupplier);
    expect(supplierAudit).toHaveLength(1);
    expect(supplierAudit[0]).toMatchObject({acknowledged_by:uuid(1),evidence:'supplier_acknowledged_at'});
    expect(await audit('unifi_receipt',uuid(21))).toMatchObject([{acknowledged_by:uuid(2),evidence:'legacy_cancelled_retry'}]);
    expect(await audit('supplier',oldSupplier)).toEqual([]);
    expect(await audit('payment',uuid(11))).toEqual([]);
    expect((await rows('supplier',newSupplier)).every(r=>r.read_at&&r.cancelled_at)).toBe(true);
    expect((await rows('supplier',newSupplier))[0]).toEqual(priorSupplier[0]);
    const receipts=await rows('unifi_receipt',uuid(21));
    expect(receipts.every(r=>r.read_at)).toBe(true);
    expect(receipts[0]).toEqual(priorReceipt[0]);
    expect(receipts[1]).toEqual(priorReceipt[1]);
    expect(await rows('payment',uuid(11))).toEqual(priorPayment);
    // Ordinary bell read is not an Admin-wide acknowledgement; new independent arrivals remain pending.
    const untouched=await rows('unifi_receipt',uuid(22));
    expect(untouched.every(r=>r.read_at===null&&r.cancelled_at===null)).toBe(true);
    const p=await rows('payment',uuid(11));
    await auth(uuid(1));
    expect(await ack('payment',uuid(11))).toEqual([p[0].id]);
    await ack('supplier',laterSupplier);
    await ack('unifi_receipt',uuid(22));
    await db.exec('reset role');
    const paymentAfter=await rows('payment',uuid(11));
    expect(paymentAfter.every(r=>r.read_at&&r.cancelled_at)).toBe(true);
    expect(paymentAfter[0].read_at).toBe(priorPayment[0].read_at);
    expect((await rows('supplier',laterSupplier)).every(r=>r.read_at&&r.cancelled_at)).toBe(true);
    expect((await rows('unifi_receipt',uuid(22))).every(r=>r.read_at&&r.cancelled_at)).toBe(true);
    const first=await audit('payment',uuid(11));
    expect(first).toMatchObject([{acknowledged_by:uuid(1),evidence:'explicit_acknowledgement'}]);
    await auth(uuid(2));
    await ack('supplier',laterSupplier);
    expect(await ack('payment',uuid(11))).toEqual([p[1].id]);
    await db.exec('reset role');
    expect(await audit('payment',uuid(11))).toEqual(first);
    expect(await rows('payment',uuid(11))).toEqual(paymentAfter);
    expect((await db.query('select message_id,requested_by,reason,status from supplier_acknowledgement_outbox')).rows).toEqual([{message_id:laterSupplier,requested_by:uuid(1),reason:'acknowledge',status:'pending'}]);
    expect(await audit('supplier',newSupplier)).toEqual(supplierAudit);
    expect((await rows('payment',uuid(12))).every(r=>r.read_at===null&&r.cancelled_at===null)).toBe(true);
    expect((await db.query('select read_at from app_notifications where id=$1',[uuid(90)])).rows).toEqual([{read_at:null}]);
    for(const n of [3,4,5,6]){
      await auth(uuid(n));
      await expect(ack('payment',uuid(12))).rejects.toThrow('Only an active Admin');
    }
    await auth(uuid(1));
    await expect(db.query('select * from incoming_mail_private.team_acknowledgements')).rejects.toThrow('permission denied');
    await expect(db.query("select incoming_mail_private.dismiss_team_incoming_notice('payment',$1)",[uuid(12)])).rejects.toThrow('permission denied');
    await expect(ack('payment',uuid(99))).rejects.toThrow('Email not found');
    await db.exec('reset role; set role anon');
    await expect(ack('payment',uuid(12))).rejects.toThrow('permission denied');
    await db.exec('reset role');
    expect((await db.query('select status from payment_mail_messages where id=$1',[uuid(11)])).rows).toEqual([{status:'pending_verification'}]);
    expect((await db.query('select invoice_id from unifi_payment_receipts where id=$1',[uuid(21)])).rows).toEqual([{invoice_id:null}]);
    expect((await db.query('select status from compliance_review')).rows).toEqual([{status:'pending_verification'}]);
    expect((await db.query('select amount::float amount from official_receipts')).rows).toEqual([{amount:107.70}]);
    expect((await db.query('select id from supplier_emails')).rows).toHaveLength(3);
  }finally{await db.close();}
},20000);
