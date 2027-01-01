// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect, it} from 'vitest';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const admin = id(1);
const viewer = id(2);
const rental = id(3);
const utility = id(4);
const james = 'eeab5f04-30c3-42bd-a095-58e56c814358';
const recipient = 'tenant@example.com';
const paidOn = '2020-01-01';

async function setup(db: PGlite) {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
    create table user_e_signatures(user_id uuid primary key,signature jsonb);
    create table billing_preview_runs(id uuid primary key,kind text,period text,snapshot jsonb);
    create table billing_run_approvals(run_id uuid primary key,approved_by_user uuid);
    create table memberships(id uuid primary key,full_name text,email text);
    create table membership_payments(id uuid primary key,member_id uuid,status text,kind text,reviewed_at timestamptz,reviewed_by uuid,period_start date,amount numeric,receipt_path text);
    create table membership_payment_ledger(payment_id uuid,receipt_no text,receipt_updated_at timestamptz);
    grant select on profiles,billing_preview_runs,billing_run_approvals to service_role;
    insert into profiles values('${admin}','admin',true,null),('${viewer}','management_viewer',true,null);
    insert into user_e_signatures values('${admin}','{"strokes":[[[0,0],[1,1]]]}');
    insert into billing_preview_runs values
      ('${rental}','rental','2026-09','{"lines":[{"accountId":"rental-1","name":"Synthetic Company","billNo":"RENT-001","amount":100}]}'),
      ('${utility}','utility','2026-10','{"lines":[{"name":"Synthetic Company","billNo":"UTIL-001","amount":100}]}');
    insert into billing_run_approvals values('${rental}','${james}'),('${utility}','${james}');
  `);
  for (const migration of [
    '20261029081238_unified_receipts_and_billing_payments',
    '20261030061427_official_receipt_five_digit_sequence',
    '20261102060100_receipt_signature_snapshot',
    '20261110090816_customer_invoice_packages',
    '20261110090839_payment_mail_admin_verification',
  ]) {
    await db.exec(readFileSync(`supabase/migrations/${migration}.sql`, 'utf8'));
  }
  await db.query(`insert into billing_payment_contacts values ('rental','rental-1',$1),('utility','legacy:'||md5('synthetic company'),$1)`, [recipient]);
  await db.query(`insert into billing_customer_invoice_packages
    (id,period,company_name,recipient,rental_run_id,rental_line_index,rental_account_key,rental_invoice_no,
      utility_run_id,utility_line_index,utility_account_key,file_name,page_count,created_by,confirmed_by,confirmed_at,status)
    values ($1,'2026-10','Synthetic Company',$2,$3,0,'rental-1','ACCOUNTS-RENT-001',$4,0,'legacy:'||md5('synthetic company'),'sample.pdf',2,$5,$5,now(),'sent')`,
  [id(5), recipient, rental, utility, admin]);
}

async function addProof(db: PGlite, message: number, proof: number, hashDigit: string) {
  const hash = hashDigit.repeat(64);
  await db.query(`insert into payment_mail_messages(id,gmail_message_id,sender_email,received_at,ingestion_completed_at)
    values($1,$2,'forwarder@example.com',now(),now()) on conflict (id) do nothing`, [id(message), message.toString(16)]);
  await db.query(`insert into payment_mail_attachments(id,message_id,gmail_part_id,filename,mime_type,size_bytes,content_hash,storage_path,status)
    values($1,$2,$3,'proof.pdf','application/pdf',100,$4,$5,'ready')`, [id(proof), id(message), String(proof), hash, `payment-mail/${id(message)}/${hash}.pdf`]);
}

it('issues one signed Receipt for approved invoices and rejects repeat proof or reference without changing balances', async () => {
  const db = new PGlite();
  const verify = (message: number, proof: number, overrides: {actor?: string; email?: string; amount?: number; reference?: string; confirmed?: boolean} = {}) =>
    db.query<{receipt: {id: string; kind: string; receipt_no: string; issuer_signature: unknown; email: string; amount: number; description: string}}>(
      'select to_jsonb(verify_payment_mail($1,$2,$3,$4,$5,$6,$7,$8,$9,true)) as receipt', [
        id(message), overrides.actor ?? admin, overrides.email ?? recipient, paidOn, overrides.amount ?? 70,
        overrides.reference ?? 'TEST-REF', id(proof), JSON.stringify([
          {run_id: rental, line_index: 0, amount: 30}, {run_id: utility, line_index: 0, amount: 40},
        ]), overrides.confirmed ?? true,
      ]);

  try {
    await setup(db);
    await addProof(db, 10, 11, 'a');
    await addProof(db, 10, 12, 'b');
    await addProof(db, 20, 21, 'a');
    await addProof(db, 30, 31, 'b');
    await db.exec('set role authenticated');
    await expect(db.query('select * from payment_mail_messages')).rejects.toThrow('permission denied');
    await expect(verify(10, 11)).rejects.toThrow('permission denied');

    await db.exec('set role service_role');
    await expect(verify(10, 11, {actor: viewer})).rejects.toThrow('Admin permission required');
    await expect(verify(10, 11, {confirmed: false})).rejects.toThrow('Confirm the bank payment');
    await expect(verify(10, 11, {email: 'forwarder@example.com'})).rejects.toThrow('confirmed registered email group');
    await expect(verify(10, 11, {amount: 69})).rejects.toThrow('must equal');
    expect((await db.query('select * from official_receipts')).rows).toHaveLength(0);
    expect((await db.query('select * from billing_payment_allocations')).rows).toHaveLength(0);

    const issued = (await verify(10, 11)).rows[0].receipt;
    expect(issued).toMatchObject({kind: 'billing', email: recipient, amount: 70, issuer_signature: {strokes: [[[0, 0], [1, 1]]]}});
    expect(issued.receipt_no).toMatch(/^KLGCR\/\d{2}00001$/);
    expect(issued.description).toContain('ACCOUNTS-RENT-001');
    expect(issued.description).toContain('UTIL-001');
    expect((await verify(10, 11)).rows[0].receipt).toEqual(issued);
    await expect(verify(20, 21)).rejects.toThrow('already belongs to a verified payment');
    await expect(verify(30, 31, {reference: 'Test ref'})).rejects.toThrow('A Receipt already exists');
    expect((await db.query('select * from official_receipts')).rows).toHaveLength(1);
    expect((await db.query('select * from billing_payment_allocations')).rows).toHaveLength(2);

    // A matching attachment that wasn't chosen as the original bank proof is not itself a duplicate payment.
    expect((await verify(30, 31, {reference: 'DIFFERENT-REF'})).rows[0].receipt.id).not.toBe(issued.id);
    await expect(db.query('select reject_payment_mail($1,$2,$3)', [id(10), admin, 'Duplicate'])).rejects.toThrow('cannot be rejected');
    const rejected = await db.query('select (reject_payment_mail($1,$2,$3)).status', [id(20), admin, 'Duplicate']);
    expect(rejected.rows).toEqual([{status: 'rejected'}]);
  } finally {
    await db.close();
  }
}, 20_000);

it('collects confirmed historical balances without fabricating approval; preserves partial balances and all bank checks', async () => {
  const db = new PGlite();
  const historical = id(100);
  const verify = (message: number, proof: number, amount: number, run = historical) => db.query<{receipt: {id:string;amount:number}}>(
    'select to_jsonb(verify_payment_mail($1,$2,$3,$4,$5,$6,$7,$8,true,true)) receipt',
    [id(message),admin,recipient,paidOn,amount,'HIST-'+message,id(proof),JSON.stringify([{run_id:run,line_index:0,amount}])]);
  try {
    await setup(db);
    await db.exec(`
      alter table billing_preview_runs add column issue_date date default '2020-01-01', add column created_at timestamptz default now(), add column created_by uuid;
      alter table billing_run_approvals add column approved_at timestamptz, add column approved_by text;
      create table document_verifications(document_type text,document_id uuid,entries jsonb);
      create function public.current_role() returns text language sql as $$ select current_setting('app.role',true) $$;
      create function public.queue_document_review_push(p_type text,p_id uuid) returns void language plpgsql as $$ begin raise exception 'Historical balance must not queue invoice notifications'; end $$;
    `);
    await db.exec(readFileSync('supabase/migrations/20261207074112_historical_billing_balances.sql','utf8'));
    const insert = (run: string, provenance: unknown) => db.query(`insert into billing_preview_runs(id,kind,period,snapshot,created_by,historical_balance)
      values($1,'rental','2025-11','{"testMode":true,"lines":[{"accountId":"rental-1","name":"Synthetic Company","billNo":"","amount":450,"description":"Historical Rental November 2025"}]}',$2,$3)`,[run,admin,provenance]);
    const provenance = {confirmed_by:admin,confirmed_at:'2026-12-07T07:00:00Z',source:'Owner confirmed outstanding; synthetic fixture'};
    await expect(insert(id(101),{...provenance,source:null})).rejects.toThrow();
    await insert(historical,provenance);
    await expect(db.query('update billing_preview_runs set snapshot=\'{}\' where id=$1',[historical])).rejects.toThrow('immutable');
    await expect(db.query('delete from billing_preview_runs where id=$1',[historical])).rejects.toThrow('immutable');
    await expect(db.query('insert into billing_run_approvals(run_id,approved_by_user) values($1,$2)',[historical,james])).rejects.toThrow('separate from invoice approval');
    await expect(db.query("insert into document_verifications values('billing',$1,'[]')",[historical])).rejects.toThrow('separate from invoice approval');
    await db.query("select queue_document_review_push('billing',$1)",[historical]);
    expect((await db.query('select * from billing_run_approvals where run_id=$1',[historical])).rows).toHaveLength(0);
    await db.exec("grant select on billing_document_index to authenticated;grant insert,select on billing_preview_runs to authenticated;grant select on billing_run_approvals to authenticated;set role authenticated;set app.role='admin'");
    await expect(insert(id(102),provenance)).rejects.toThrow('confirmed Admin import');
    expect((await db.query<{approved_at:unknown;historical_balance:unknown}>('select approved_at,historical_balance from billing_document_index where run_id=$1',[historical])).rows[0]).toMatchObject({approved_at:null,historical_balance:provenance});
    await db.exec("set app.role='maintenance_staff'");
    expect((await db.query('select * from billing_document_index')).rows).toHaveLength(0);
    await db.exec('reset role');
    await addProof(db,110,111,'c');await addProof(db,120,121,'d');await addProof(db,130,131,'e');
    expect((await db.query('select * from official_receipts')).rows).toHaveLength(0);
    await db.exec('set role service_role');
    const receipt=(await verify(110,111,200)).rows[0].receipt;
    expect(receipt.amount).toBe(200);
    expect((await verify(110,111,200)).rows[0].receipt.id).toBe(receipt.id);
    await expect(verify(120,121,251)).rejects.toThrow('exceeds invoice balance');
    expect((await verify(120,121,250)).rows[0].receipt.amount).toBe(250);
    await expect(verify(130,131,1)).rejects.toThrow('exceeds invoice balance');
    expect((await db.query<{paid:number}>('select sum(amount)::int paid from billing_payment_allocations where run_id=$1',[historical])).rows[0].paid).toBe(450);
    // A plain unapproved snapshot still cannot receive money.
    await db.exec('reset role');await db.query(`insert into billing_preview_runs(id,kind,period,snapshot,created_by) select $1,kind,period,snapshot,$2 from billing_preview_runs where id=$3`,[id(150),admin,rental]);await db.exec('set role service_role');
    await expect(verify(130,131,1,id(150))).rejects.toThrow('Only approved invoices');
  } finally {await db.close();}
}, 20_000);

it('candidate Joey gate rolls back receipts and allocations until the exact authenticated reply is recorded; negative notice claims once',async()=>{
 const db=new PGlite();
 try{
   await setup(db);
   await db.exec(readFileSync('docs/payment-joey/candidate-migration.sql','utf8'));
   const verify=(m:number,p:number,amount=10)=>db.query<{receipt:{id:string}}>(
     'select to_jsonb(verify_payment_mail($1,$2,$3,$4,$5,$6,$7,$8,true,true)) receipt',
     [id(m),admin,recipient,paidOn,amount,'JOEY-TEST-'+m,id(p),JSON.stringify([{run_id:rental,line_index:0,amount}])]);
   await addProof(db,201,202,'a');await addProof(db,203,204,'b');await addProof(db,205,206,'c');await addProof(db,207,208,'d');
   // The old pending row precedes midnight MYT, the first new row is exactly on the boundary.
   await db.exec("update payment_mail_messages set received_at='2026-12-29 15:59:59.999+00' where id='"+id(207)+"';update payment_mail_messages set received_at='2026-12-29 16:00:00+00' where id='"+id(203)+"';update payment_mail_messages set received_at='2026-12-30 00:00:00+00' where id='"+id(205)+"'");
   await db.query('update payment_mail_messages set sender_email=$1',[recipient]);
   await db.exec('set role service_role');
   const historical=(await verify(201,202)).rows[0].receipt;
   expect(historical.id).toBeTruthy();
   expect((await db.query('select claim_joey_payment_job($1,$2) job',['forward',id(280)])).rows).toEqual([{job:null}]);
   await db.exec('reset role;update payment_joey_control set enabled=true;set role service_role');
   await expect(verify(203,204)).rejects.toThrow('Wait for Joey');
   expect((await db.query('select * from official_receipts')).rows).toHaveLength(1);
   expect((await db.query('select * from billing_payment_allocations')).rows).toHaveLength(1);
   const claim=(await db.query<{job:{id:string}}>('select claim_joey_payment_job($1,$2) job',['forward',id(280)])).rows[0].job;
   expect(claim.id).toBe(id(203));
   await db.query("update payment_joey_confirmations set forward_state='sent',forward_gmail_id='aaa',forward_thread_id='bbb',forward_rfc_id='<exact-a@example.com>',forward_sent_at=now() where message_id=$1",[id(203)]);
   const confirm=(m:number,gmail:string,thread:string,rfc:string,result:string)=>db.query<{ok:boolean}>('select record_joey_payment_reply($1,$2,$3,$4,$5,now()) ok',[id(m),gmail,thread,rfc,result]);
   expect((await confirm(203,'aaa1','bbb','<wrong@example.com>','received')).rows).toEqual([{ok:false}]);
   expect((await confirm(203,'aaa2','bbb','<exact-a@example.com>','not_received')).rows).toEqual([{ok:true}]);
   expect((await confirm(203,'aaa2','bbb','<exact-a@example.com>','not_received')).rows).toEqual([{ok:false}]);
   await expect(verify(203,204)).rejects.toThrow('Wait for Joey');
   expect((await db.query<{job:{id:string}}>('select claim_joey_payment_job($1,$2) job',['notice',id(281)])).rows[0].job.id).toBe(id(203));
   expect((await db.query('select claim_joey_payment_job($1,$2) job',['notice',id(282)])).rows).toEqual([{job:null}]);
   const second=(await db.query<{job:{id:string}}>('select claim_joey_payment_job($1,$2) job',['forward',id(283)])).rows[0].job;
   expect(second.id).toBe(id(205));
   await db.query("update payment_joey_confirmations set forward_state='sent',forward_gmail_id='ccc',forward_thread_id='ddd',forward_rfc_id='<exact-b@example.com>',forward_sent_at=now() where message_id=$1",[id(205)]);
   expect((await confirm(205,'ccc1','ddd','<exact-b@example.com>','received')).rows).toEqual([{ok:true}]);
   const received=(await verify(205,206)).rows[0].receipt;
   expect((await verify(205,206)).rows[0].receipt.id).toBe(received.id);
   expect((await verify(201,202)).rows[0].receipt.id).toBe(historical.id);
   expect((await db.query('select * from official_receipts')).rows).toHaveLength(2);
   expect((await db.query('select * from billing_payment_allocations')).rows).toHaveLength(2);
   expect((await db.query('select claim_joey_payment_job($1,$2) job',['forward',id(284)])).rows).toEqual([{job:null}]);
   const oldPending=(await verify(207,208)).rows[0].receipt;
   expect(oldPending.id).toBeTruthy();
   expect((await db.query('select * from payment_joey_confirmations where message_id=$1',[id(207)])).rows).toHaveLength(0);
   await db.exec('reset role;set role authenticated');
   await expect(db.query('select * from payment_joey_confirmations')).rejects.toThrow('permission denied');
   await expect(confirm(203,'aaa3','bbb','<exact-a@example.com>','received')).rejects.toThrow('permission denied');
 }finally{await db.close();}
},30000);

it('automatically reclassifies only the same sole authenticated ambiguous reply, preserves audit, and never reclaims a forward',async()=>{
 const db=new PGlite();
 try{
   await setup(db);
   await db.exec(readFileSync('supabase/migrations/20261230070944_payment_joey_confirmation_cutoff.sql','utf8'));
   for(const [m,p,h] of [[301,302,'a'],[303,304,'b'],[305,306,'c'],[307,308,'d']] as const){
     await addProof(db,m,p,h);
     await db.query('update payment_mail_messages set sender_email=$1 where id=$2',[recipient,id(m)]);
     await db.query(`insert into payment_joey_confirmations(message_id,forward_state,forward_gmail_id,forward_thread_id,forward_rfc_id,forward_attempted_at,forward_sent_at)
       values($1,'sent',$2,$3,$4,now()-interval '1 minute',now()-interval '30 seconds')`,[id(m),m.toString(16)+'a',m.toString(16)+'b','<reply-'+m+'@example.com>']);
   }
   await db.exec("update payment_joey_control set enabled=true;set role service_role");
   const at=(await db.query<{at:string}>('select now()::text at')).rows[0].at;
   const record=(m:number,gmail:string,result:string,thread=m.toString(16)+'b',rfc='<reply-'+m+'@example.com>',date=at)=>
      db.query<{ok:boolean}>('select record_joey_payment_reply($1,$2,$3,$4,$5,$6) ok',[id(m),gmail,thread,rfc,result,date]);
   const ok=async (...args:Parameters<typeof record>)=>(await record(...args)).rows[0].ok;
   for(const [m,g] of [[301,'a301'],[303,'a303'],[305,'a305'],[307,'a307']] as const)expect(await ok(m,g,'review')).toBe(true);
   // Multiple messages and an already attempted notice remain blocked, regardless of classifier changes.
   expect(await ok(305,'b305','not_received')).toBe(true);
   await db.query("update payment_joey_confirmations set notice_state='uncertain',notice_attempted_at=now() where message_id=$1",[id(307)]);
   await db.exec('reset role');
   await db.exec(readFileSync('supabase/migrations/20261230092302_joey_reply_reclassification.sql','utf8'));
   await db.exec('set role authenticated');
   await expect(record(301,'a301','received')).rejects.toThrow('permission denied');
   await expect(db.query('select * from payment_joey_replies')).rejects.toThrow('permission denied');
   await db.exec('set role service_role');
   expect(await ok(301,'a301','received','badthread')).toBe(false);
   expect(await ok(301,'a301','received','12db','<wrong@example.com>')).toBe(false);
   expect(await ok(301,'a301','review')).toBe(false);
   expect(await ok(305,'b305','received')).toBe(false);
   expect(await ok(307,'a307','received')).toBe(false);
   expect(await ok(301,'a301','received')).toBe(true);
   expect(await ok(301,'a301','received')).toBe(false);
   expect(await ok(301,'a301','not_received')).toBe(false);
   const audit=(await db.query<{result:string;reclassified_result:string;reclassified_at:unknown}>("select result,reclassified_result,reclassified_at from payment_joey_replies where gmail_id='a301'")).rows[0];
   expect(audit).toMatchObject({result:'review',reclassified_result:'received'});
   expect(audit.reclassified_at).toBeTruthy();
   expect((await db.query("select bank_state,forward_state,notice_state from payment_joey_confirmations where message_id=$1",[id(301)])).rows).toEqual([{bank_state:'received',forward_state:'sent',notice_state:'queued'}]);
   expect((await db.query('select claim_joey_payment_job($1,$2) job',['forward',id(350)])).rows).toEqual([{job:null}]);
   expect((await db.query('select claim_joey_payment_job($1,$2) job',['notice',id(351)])).rows).toEqual([{job:null}]);
   expect(await ok(303,'a303','not_received')).toBe(true);
   expect((await db.query<{job:{id:string}}>('select claim_joey_payment_job($1,$2) job',['notice',id(352)])).rows[0].job.id).toBe(id(303));
   expect(await ok(303,'a303','not_received')).toBe(false);
   expect((await db.query('select claim_joey_payment_job($1,$2) job',['notice',id(353)])).rows).toEqual([{job:null}]);
   // New contradictory evidence must still lock verification. Replaying the correction cannot unlock it.
   expect(await ok(301,'b301','not_received')).toBe(true);
   expect(await ok(301,'a301','received')).toBe(false);
   expect((await db.query('select bank_state from payment_joey_confirmations where message_id=$1',[id(301)])).rows).toEqual([{bank_state:'review'}]);
   expect((await db.query('select * from official_receipts')).rows).toHaveLength(0);
   expect((await db.query('select * from billing_payment_allocations')).rows).toHaveLength(0);
 }finally{await db.close();}
},30000);


it('claims registered alias mail for Joey, retains original primary payer, and snapshots both invoice recipients',async()=>{
 const db=new PGlite();
 try {
   await setup(db);
   await db.exec(readFileSync('supabase/migrations/20261230070944_payment_joey_confirmation_cutoff.sql','utf8'));
   await db.exec(readFileSync('supabase/migrations/20270101064000_billing_contact_additional_emails.sql','utf8'));
   const alias='alias@example.com';
   await db.query('update billing_payment_contacts set additional_emails=array[$1] where email=$2',[alias,recipient]);
   await addProof(db,501,502,'a');
   await db.query("update payment_mail_messages set sender_email=$1,suggested_company_key=$2,received_at='2026-12-31 07:35+00' where id=$3",[alias,recipient,id(501)]);
   await db.exec('update payment_joey_control set enabled=true;set role service_role');
   const job=(await db.query<{job:{id:string;sender:string}}>('select claim_joey_payment_job($1,$2) job',['forward',id(503)])).rows[0].job;
   expect(job).toMatchObject({id:id(501),sender:alias});
   expect((await db.query('select claim_joey_payment_job($1,$2) job',['forward',id(504)])).rows).toEqual([{job:null}]);
   const verify=()=>db.query('select verify_payment_mail($1,$2,$3,$4,$5,$6,$7,$8,true,true)',[id(501),admin,recipient,paidOn,10,'ALIAS-TEST',id(502),JSON.stringify([{run_id:rental,line_index:0,amount:10}])]);
   await expect(verify()).rejects.toThrow('Wait for Joey');
   expect((await db.query('select * from official_receipts')).rows).toHaveLength(0);
   await db.exec('reset role');
   const historical=(await db.query<{recipient:string;additional_recipients:string[]}>('select recipient,additional_recipients from billing_customer_invoice_packages where id=$1',[id(5)])).rows[0];
   expect(historical).toEqual({recipient,additional_recipients:[]});
   // Distinct new period with its own approved rental invoice.
   await db.query("insert into billing_preview_runs(id,kind,period,snapshot) values($1,'rental','2026-12','{}')",[id(510)]);
   await db.query('insert into billing_run_approvals(run_id,approved_by_user) values($1,$2)',[id(510),james]);
   await db.query("insert into billing_customer_invoice_packages(id,period,company_name,recipient,rental_run_id,rental_line_index,rental_account_key,file_name,page_count,created_by,status,additional_recipients) values($1,'2026-12','Synthetic Company',$2,$3,0,'rental-1','test.pdf',1,$4,'draft',array[$5])",[id(511),recipient,id(510),admin,alias]);
   await db.exec('set role service_role');
   const claim=(await db.query<{pack:{recipient:string;additional_recipients:string[]}}>('select to_jsonb(claim_billing_customer_invoice_delivery($1,$2)) pack',[id(511),admin])).rows[0].pack;
   expect(claim).toMatchObject({recipient,additional_recipients:[alias]});
 }finally{await db.close();}
},30_000);
