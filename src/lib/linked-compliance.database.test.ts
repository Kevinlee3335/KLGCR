// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const fikri = 'a21286a7-56fd-48e4-9571-ffeacf825692';
const kevin = '7a40e00f-2e95-4c27-83d9-0f7dba788b77';
const james = 'eeab5f04-30c3-42bd-a095-58e56c814358';
const worker = '11111111-1111-4111-8111-111111111111';
const legacy = '33333333-3333-4333-8333-333333333333';
const invoice = '44444444-4444-4444-8444-444444444444';
const oldestInvoiceEmail = '1234567890abcde1';
const newestInvoiceEmail = '1234567890abcde2';
const unrelatedEmail = '1234567890abcde3';
const hash = 'a'.repeat(64);

let db: PGlite;

async function saveRecord(values: Record<string, unknown>, id: string | null = null) {
  const { rows } = await db.query<{ id: string }>(
    'select public.save_compliance_record($1, $2, $3::jsonb) as id', [kevin, id, JSON.stringify(values)],
  );
  return rows[0].id;
}

async function openCycle(id: string) {
  const { rows } = await db.query<{ id: string; due_date: string | null; original_due_date: string | null }>(
    "select id, due_date::text, original_due_date::text from public.compliance_cycles where record_id = $1 and status = 'open'", [id],
  );
  return rows[0];
}

async function attachUpload(cycleId: string, kind: string) {
  const path = `${cycleId}/${hash}.pdf`;
  await db.exec('reset role');
  await db.query("insert into storage.objects(bucket_id,name) values('compliance-documents',$1)", [path]);
  await db.exec('set role service_role');
  const { rows } = await db.query<{ id: string }>(
    'select public.attach_compliance_document($1,$2,$3,null,$4,$5,$6,100) id',
    [kevin, cycleId, kind, path, `${kind}.pdf`, hash],
  );
  return rows[0].id;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create table public.profiles(id uuid primary key, full_name text, username text, role text, is_active boolean default true, deleted_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid', true), '')::uuid$$;
    create function public.is_management() returns boolean language sql stable as $$select current_setting('test.management', true) = 'true'$$;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    create table public.app_notifications(id uuid primary key, recipient_id uuid, type text, title text, body text, href text, entity_id uuid, read_at timestamptz);
    create function public.current_role() returns text language sql as $$select 'admin'::text$$;
    create function public.is_admin() returns boolean language sql as $$select true$$;
    create table public.user_e_signatures(user_id uuid primary key, signature jsonb);
    create table public.billing_preview_runs(id uuid primary key default gen_random_uuid(), kind text, period text, snapshot jsonb not null);
    create table public.gym_monthly_approvals(id uuid primary key, kind text, month date, approved_at timestamptz, notified_at timestamptz);
    grant select on public.billing_preview_runs, public.gym_monthly_approvals to service_role;
    grant update on public.gym_monthly_approvals to service_role;
    alter table storage.objects enable row level security;
    create table public.compliance_records(
      id uuid primary key default gen_random_uuid(), record_type text not null check(record_type in ('servicing','certificate_license')),
      title text not null, provider text, reference_no text, last_completed_date date, next_due_date date not null,
      status text not null default 'active' check(status in ('active','renewal_in_progress','expired','completed')),
      notes text, created_by uuid not null references public.profiles(id), created_at timestamptz default now(), updated_at timestamptz default now(),
      frequency text, contact_name text, contact_phone text, contact_email text
    );
    alter table public.compliance_records enable row level security;
    grant usage on schema auth, storage to authenticated, service_role;
    grant select on public.profiles to service_role;
    grant select, insert, update on public.app_notifications to service_role;
    grant all on public.compliance_records to authenticated;
    grant select on storage.objects to authenticated, service_role;
    create policy management_read on public.compliance_records for select to authenticated using(public.is_management());
    create policy legacy_write on public.compliance_records for update to authenticated using(true) with check(true);
    insert into public.profiles(id,username,role) values
      ('${fikri}','fikri','admin'), ('${kevin}','kevinlee3335','admin'), ('${james}','james','admin'), ('${worker}','staff','staff');
    update public.profiles set full_name = username;
    insert into public.user_e_signatures select id, '{"strokes":[[[0,0],[1,1]]]}'::jsonb from public.profiles;
    insert into public.compliance_records(id,record_type,title,provider,last_completed_date,next_due_date,created_by)
      values ('${legacy}','certificate_license','Legacy certificate','Supplier','2024-12-01','2025-12-01','${kevin}');
  `);
  for (const migration of [
    '20261027051233_supplier_mail_archive',
    '20261112075230_supplier_mail_sender_registry',
    '20261112092258_linked_compliance_cycles',
    '20261120044325_compliance_cycle_schedule',
  ]) await db.exec(readFileSync(`supabase/migrations/${migration}.sql`, 'utf8'));
  for (const migration of [
    '20261028043048_billing_run_james_approval_signatures',
    '20261102074000_sequential_document_verification',
    '20261102085949_document_review_phone_notifications',
    '20261112092305_compliance_document_review_alerts',
    '20261113050205_unifi_invoice_review',
    '20261113063516_archive_historical_unifi_invoices',
    '20261113070208_unifi_invoice_delivery',
  ]) await db.exec(readFileSync(`supabase/migrations/${migration}.sql`, 'utf8'));
  await db.exec(`
    insert into public.unifi_invoices (id,period,source,source_message_id,file_name,content_hash,size_bytes)
    values
      ('90000000-0000-4000-8000-000000000001','2026-11','webmail','roundcube:inbox:55','Archived.pdf',repeat('c',64),100),
      ('90000000-0000-4000-8000-000000000002','2026-11','webmail','<new@unifi.test>','New.pdf',repeat('d',64),100),
      ('90000000-0000-4000-8000-000000000003','2026-11','manual',null,'Partly verified.pdf',repeat('e',64),100);
    update public.unifi_invoices set review_stage = 'archived' where source_message_id = 'roundcube:inbox:55';
    select public.advance_unifi_invoice_review('90000000-0000-4000-8000-000000000003','fikri','${fikri}');
  `);
  await db.exec(readFileSync('supabase/migrations/20261113071407_parallel_document_verification.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261112092302_compliance_approval_delivery.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261201053000_supplier_quotation_single_verification.sql', 'utf8'));
  await db.exec(`
    insert into public.supplier_mail_documents(id,company,content_hash,file_name,folder,storage_path,size_bytes)
      values('${invoice}','sigma',repeat('b',64),'Invoice.pdf','Invoice','sigma/invoice.pdf',100);
    insert into public.supplier_emails(id,company,sender,subject,received_at) values
      ('${oldestInvoiceEmail}','sigma','first@sigmamy.com','Invoice','2025-11-15T09:00:00+08'),
      ('${newestInvoiceEmail}','sigma','second@sigmamy.com','Invoice','2025-11-15T11:00:00+08'),
      ('${unrelatedEmail}','mfe','mfetsb@gmail.com','Other email','2025-11-15T12:00:00+08');
    insert into public.supplier_mail_attachments(message_id,part_id,file_name,document_id) values
      ('${oldestInvoiceEmail}','1','Invoice.pdf','${invoice}'),
      ('${newestInvoiceEmail}','1','Invoice.pdf','${invoice}');
    set role service_role;
  `);
}, 20_000);

afterAll(async () => { await db?.close(); });

describe('linked compliance renewal', () => {
  it('preserves the old record and due date while keeping direct browser writes and staff reads private', async () => {
    expect(await openCycle(legacy)).toMatchObject({ due_date: '2025-12-01', original_due_date: '2025-12-01' });
    expect((await db.query('select last_completed_date::text,required_evidence from public.compliance_records where id = $1', [legacy])).rows[0])
      .toEqual({ last_completed_date: '2024-12-01', required_evidence: ['certificate'] });

    await db.exec("reset role; set role authenticated; set test.management = 'false'");
    try {
      expect((await db.query('select * from public.compliance_cycles')).rows).toHaveLength(0);
      expect((await db.query('select * from public.compliance_cycle_documents')).rows).toHaveLength(0);
      await db.exec("set test.management = 'true'");
      expect((await db.query('select * from public.compliance_cycles')).rows).toHaveLength(1);
      await expect(db.query("update public.compliance_records set status = 'completed' where id = $1", [legacy])).rejects.toThrow('permission denied');
      await expect(db.query('select public.complete_compliance_cycle($1,$2,null,null,null,null)', [kevin, (await openCycle(legacy)).id])).rejects.toThrow('permission denied');
    } finally { await db.exec('reset role; set role service_role'); }
  });

  it('keeps actual return date, exact email evidence and approved invoice together through renewal', async () => {
    const id = await saveRecord({ record_type: 'certificate_license', title: 'Block D extinguishers', next_due_date: '2025-10-27',
      supplier_key: 'sigma', required_evidence: ['invoice', 'certificate'] });
    const cycle = await openCycle(id);
    await saveRecord({ next_due_date: '2025-10-28' }, id);
    expect(await openCycle(id)).toMatchObject({ id: cycle.id, original_due_date: '2025-10-27', due_date: '2025-10-28' });

    await db.query('select public.update_compliance_cycle_progress($1,$2,$3,$4)', [kevin, cycle.id, '2025-11-15', 'Returned by supplier']);
    const complete = () => db.query<{ next: string }>('select public.complete_compliance_cycle($1,$2,null,$3,null,null) next', [kevin, cycle.id, '2026-10-28']);
    await expect(complete()).rejects.toThrow('certificate, invoice');
    const attachMail = (source: string) => db.query<{ id: string }>(
      "select public.attach_compliance_document($1,$2,'invoice',$3,null,null,null,null,$4) id", [kevin, cycle.id, invoice, source],
    );
    await expect(attachMail(unrelatedEmail)).rejects.toThrow('Original supplier email not found');
    const attachment = (await attachMail(oldestInvoiceEmail)).rows[0].id;
    expect((await attachMail(newestInvoiceEmail)).rows[0].id).toBe(attachment);
    expect((await db.query('select source,source_message_id,storage_path from public.compliance_cycle_documents where id = $1', [attachment])).rows[0])
      .toEqual({ source: 'supplier_email', source_message_id: oldestInvoiceEmail, storage_path: 'sigma/invoice.pdf' });
    const alerts = (await db.query<{ id: string; recipient_id: string; href: string }>(
      'select id, recipient_id, href from public.app_notifications where entity_id = $1 order by recipient_id', [attachment],
    )).rows;
    expect(alerts).toEqual([kevin, fikri].map(recipient_id => ({
      id: expect.any(String), recipient_id, href: '/admin/cert-servicing/records/' + id + '?focusCycle=' + cycle.id + '#document-' + attachment,
    })));

    await attachUpload(cycle.id, 'certificate');
    await expect(complete()).rejects.toThrow('invoice');
    const advance = (actor: string, stage: string) => db.query<{ stage: string }>('select public.advance_compliance_document_review($1,$2,$3) stage', [actor, attachment, stage]);
    await expect(advance(james, 'fikri')).rejects.toThrow('another reviewer');
    await expect(advance(james, 'james')).rejects.toThrow('stage has changed');
    expect((await advance(kevin, 'kevin')).rows[0].stage).toBe('fikri');
    expect((await db.query('select public.claim_compliance_review_push($1,gen_random_uuid()) as claimed', [alerts[0].id])).rows[0])
      .toEqual({ claimed: false });
    expect((await advance(kevin, 'kevin')).rows[0].stage).toBe('fikri');
    expect((await advance(fikri, 'fikri')).rows[0].stage).toBe('james');
    expect((await advance(james, 'james')).rows[0].stage).toBe('approved');
    expect((await db.query('select recipient_id from public.document_review_push_outbox where document_id = $1 order by stage', [attachment])).rows)
      .toEqual([fikri, kevin, james].map(recipient_id => ({ recipient_id })));

    const next = (await complete()).rows[0].next;
    expect(await openCycle(id)).toMatchObject({ id: next, due_date: '2026-10-28' });
    expect((await db.query('select status,performed_on::text,due_date::text,next_due_date::text,notes,required_evidence from public.compliance_cycles where id = $1', [cycle.id])).rows[0])
      .toEqual({ status: 'completed', performed_on: '2025-11-15', due_date: '2025-10-28', next_due_date: '2026-10-28', notes: 'Returned by supplier', required_evidence: ['certificate','invoice'] });
    await expect(complete()).rejects.toThrow('already completed');
    await expect(attachMail(oldestInvoiceEmail)).rejects.toThrow('closed');
  });

  it('requires a signed agreement and accepts a service report after the two verifications only', async () => {
    await expect(saveRecord({ record_type: 'agreement', title: 'Contract', required_evidence: [] })).rejects.toThrow('signed agreement');
    const agreement = await saveRecord({ record_type: 'agreement', title: 'Contract' });
    const contract = await openCycle(agreement);
    expect(contract.due_date).toBeNull();
    const complete = (cycle: string) => db.query('select public.complete_compliance_cycle($1,$2,$3,null,null,null)', [kevin, cycle, '2025-11-01']);
    await expect(complete(contract.id)).rejects.toThrow('agreement');
    await expect(db.query("select public.attach_compliance_document($1,$2,'agreement',null,$3,'signed.pdf',$4,100)",
      [kevin, contract.id, `${contract.id}/${hash}.pdf`, hash])).rejects.toThrow('Upload a valid PDF');
    await attachUpload(contract.id, 'agreement');
    await complete(contract.id);
    expect(await openCycle(agreement)).toBeUndefined();

    const service = await saveRecord({ record_type: 'servicing', title: 'Lift service', supplier_key: 'sigma' });
    const cycle = await openCycle(service);
    const report = await attachUpload(cycle.id, 'service_report');
    await expect(complete(cycle.id)).rejects.toThrow('service_report');
    await expect(db.query("select public.advance_compliance_document_review($1,$2,'fikri')", [worker, report])).rejects.toThrow('another reviewer');
    await db.query("select public.advance_compliance_document_review($1,$2,'fikri')", [fikri, report]);
    expect((await db.query<{ stage: string }>("select public.advance_compliance_document_review($1,$2,'kevin') stage", [kevin, report])).rows[0].stage).toBe('verified');
    await expect(db.query("select public.advance_compliance_document_review($1,$2,'james')", [james, report])).rejects.toThrow('stage has changed');
    await complete(cycle.id);
  });

  it('requires an invoice for a billed service cycle without changing the next cycle requirements', async () => {
    const service = await saveRecord({ record_type: 'servicing', title: 'Billed lift repair', supplier_key: 'sigma' });
    const cycle = await openCycle(service);
    const report = await attachUpload(cycle.id, 'service_report');
    const advance = (actor: string, document: string, stage: string) => db.query(
      'select public.advance_compliance_document_review($1,$2,$3)', [actor, document, stage],
    );
    await advance(fikri, report, 'fikri');
    await advance(kevin, report, 'kevin');
    await db.query('select public.update_compliance_cycle_progress($1,$2,$3,$4,true)', [kevin, cycle.id, '2025-11-01', 'Billed repair']);

    const complete = () => db.query<{ next: string }>(
      "select public.complete_compliance_cycle($1,$2,null,'2026-11-01',null,null) next", [kevin, cycle.id],
    );
    await expect(complete()).rejects.toThrow('Required documents are missing or awaiting review: invoice');
    expect((await openCycle(service)).id).toBe(cycle.id);

    const attached = (await db.query<{ id: string }>(
      "select public.attach_compliance_document($1,$2,'invoice',$3,null,null,null,null) id", [kevin, cycle.id, invoice],
    )).rows[0].id;
    await advance(fikri, attached, 'fikri');
    await advance(kevin, attached, 'kevin');
    await advance(james, attached, 'james');
    const next = (await complete()).rows[0].next;
    expect((await db.query('select requires_invoice,required_evidence from public.compliance_cycles where id = $1', [cycle.id])).rows[0])
      .toEqual({ requires_invoice: true, required_evidence: ['service_report','invoice'] });
    expect((await db.query('select requires_invoice,required_evidence from public.compliance_cycles where id = $1', [next])).rows[0])
      .toEqual({ requires_invoice: false, required_evidence: null });
    expect((await db.query('select required_evidence from public.compliance_records where id = $1', [service])).rows[0])
      .toEqual({ required_evidence: ['service_report'] });
  });
});

describe('verification in either order', () => {
  it('preserves archived TM Unifi invoices and existing signatures, and accepts Kevin first on a pending invoice', async () => {
    const archivedId = '90000000-0000-4000-8000-000000000001';
    const pendingId = '90000000-0000-4000-8000-000000000002';
    const partlyVerifiedId = '90000000-0000-4000-8000-000000000003';
    const getStage = async (id: string) => (await db.query<{ review_stage: string }>(
      'select review_stage from public.unifi_invoices where id = $1', [id],
    )).rows[0].review_stage;
    const advance = (id: string, stage: string, actor: string) => db.query<{ stage: string }>(
      'select public.advance_unifi_invoice_review($1,$2,$3) stage', [id, stage, actor],
    );
    const events = async (id: string) => (await db.query<{ id: string; recipient_id: string }>(
      "select id, recipient_id from public.document_review_push_outbox where document_type = 'unifi_invoice' and document_id = $1 order by stage", [id],
    )).rows;

    expect(await getStage(archivedId)).toBe('archived');
    await expect(advance(archivedId, 'kevin', kevin)).rejects.toThrow('stage has changed');
    expect((await events(archivedId)).map(event => event.recipient_id)).toEqual([fikri]);
    expect(await getStage(partlyVerifiedId)).toBe('kevin');
    expect((await advance(partlyVerifiedId, 'kevin', kevin)).rows[0].stage).toBe('james');

    expect(await getStage(pendingId)).toBe('verification');
    const [fikriNotice, kevinNotice] = await events(pendingId);
    expect([fikriNotice.recipient_id, kevinNotice.recipient_id]).toEqual([fikri, kevin]);
    await expect(advance(pendingId, 'james', james)).rejects.toThrow('stage has changed');
    expect((await advance(pendingId, 'kevin', kevin)).rows[0].stage).toBe('fikri');
    expect((await db.query(
      'select public.claim_unifi_invoice_review_push($1,gen_random_uuid()) claimed', [kevinNotice.id],
    )).rows).toEqual([{ claimed: false }]);
    expect((await db.query(
      'select public.claim_unifi_invoice_review_push($1,gen_random_uuid()) claimed', [fikriNotice.id],
    )).rows).toEqual([{ claimed: true }]);
    await expect(advance(pendingId, 'james', james)).rejects.toThrow('stage has changed');
    expect((await advance(pendingId, 'fikri', fikri)).rows[0].stage).toBe('james');
    const deliveries = async () => (await db.query(
      'select status from public.unifi_invoice_delivery where invoice_id = $1', [pendingId],
    )).rows;
    expect(await deliveries()).toEqual([]);
    expect((await advance(pendingId, 'james', james)).rows[0].stage).toBe('approved');
    expect(await deliveries()).toEqual([{ status: 'pending' }]);
    expect((await events(pendingId)).map(event => event.recipient_id)).toEqual([fikri, kevin, james]);
  });

  it('requires both distinct signatures for signed billing packs and Gym reports', async () => {
    const ids = ['90000000-0000-4000-8000-000000000004', '90000000-0000-4000-8000-000000000005'];
    await db.exec(`reset role;
      insert into public.billing_preview_runs(id,kind,period,snapshot)
      values ('${ids[0]}','utility','2026-11','{"lines":[{"amount":10}]}');
      insert into public.gym_monthly_approvals(id,kind,month)
      values ('${ids[1]}','committee','2026-11-01');
      grant usage on schema auth to authenticated;
      grant select on public.profiles, public.user_e_signatures, public.billing_preview_runs to authenticated;
    `);
    try {
      for (const [index, type] of ['billing', 'gym'].entries()) {
        const id = ids[index];
        const events = async () => (await db.query<{ recipient_id: string }>(
          'select recipient_id from public.document_review_push_outbox where document_id = $1 order by stage', [id],
        )).rows.map(event => event.recipient_id);
        const signed = (actor: string) => db.transaction(async tx => {
          await tx.exec(`set local role authenticated; set local test.uid = '${actor}';`);
          return (await tx.query<{ audit: {user_id:string}[] }>(
            'select public.verify_document($1,$2) audit', [type,id],
          )).rows[0].audit.map(entry => entry.user_id);
        });
        const approve = () => type === 'billing'
          ? db.transaction(async tx => {
              await tx.exec(`set local role authenticated; set local test.uid = '${james}';`);
              return tx.query('select public.approve_billing_run($1)', [id]);
            })
          : db.query('update public.gym_monthly_approvals set approved_at = now() where id = $1', [id]);

        expect(await events()).toEqual([fikri, kevin]);
        await expect(approve()).rejects.toThrow('must verify');
        await expect(signed(james)).rejects.toThrow('Only Fikri or Kevin');
        expect(await signed(kevin)).toEqual([kevin]);
        expect(await signed(kevin)).toEqual([kevin]);
        expect(await events()).toEqual([fikri, kevin]);
        await expect(approve()).rejects.toThrow('must verify');
        expect(await signed(fikri)).toEqual([kevin, fikri]);
        expect(await events()).toEqual([fikri, kevin, james]);
        await approve();
      }

      await Promise.all([
        db.query("select public.record_gym_report_reviewer_notice($1, 'kevinlee3335', '2026-11-13T06:05:00Z')", [ids[1]]),
        db.query("select public.record_gym_report_reviewer_notice($1, 'fikri', '2026-11-13T06:00:00Z')", [ids[1]]),
      ]);
      expect((await db.query(`
        select (reviewer_notices->>'fikri')::timestamptz = '2026-11-13T06:00:00Z' as fikri,
          (reviewer_notices->>'kevinlee3335')::timestamptz = '2026-11-13T06:05:00Z' as kevin
        from public.gym_monthly_approvals where id = $1
      `, [ids[1]])).rows).toEqual([{ fikri: true, kevin: true }]);
    } finally {
      await db.exec('reset role; set role service_role');
    }
  });
});

describe('compliance cycle schedules', () => {
  it('keeps plans and change history independent of due dates and actual work', async () => {
    const record = await saveRecord({record_type:'servicing',title:'Scheduled fogging',next_due_date:'2026-11-01'});
    const cycle = await openCycle(record);
    const schedule = (date: string | null, time: string | null = null, notes: string | null = null, actor=kevin, owner=record) =>
      db.query('select public.schedule_compliance_cycle($1,$2,$3,$4,$5,$6)',[actor,owner,cycle.id,date,time,notes]);
    await expect(schedule('2026-11-25',null,null,worker)).rejects.toThrow('Admin account required');
    await expect(schedule('2026-11-25',null,null,kevin,legacy)).rejects.toThrow('unavailable');
    await db.exec('reset role; set role authenticated');
    await expect(schedule('2026-11-25')).rejects.toThrow('permission denied');
    await db.exec('reset role; set role service_role');
    await schedule('2026-11-25','09:30','Confirmed');
    await schedule('2026-11-25','09:30','Confirmed');
    await schedule('2026-11-26');
    await schedule(null);
    const state=(await db.query<{schedule_history:{action:string}[]}>('select *,due_date::text as due,performed_on::text as actual from public.compliance_cycles where id=$1',[cycle.id])).rows[0];
    expect(state).toMatchObject({scheduled_on:null,scheduled_time:null,schedule_notes:null,status:'open',due:'2026-11-01',actual:null});
    expect(state.schedule_history.map(change=>change.action)).toEqual(['scheduled','rescheduled','cancelled']);
    await schedule('2025-11-01');
    await db.query('select public.update_compliance_cycle_progress($1,$2,$3,null)',[kevin,cycle.id,'2025-11-01']);
    await expect(schedule('2026-11-27')).rejects.toThrow('Work is already recorded');
    const report=await attachUpload(cycle.id,'service_report');
    await db.query("select public.advance_compliance_document_review($1,$2,'fikri')",[fikri,report]);
    await db.query("select public.advance_compliance_document_review($1,$2,'kevin')",[kevin,report]);
    await db.query("select public.complete_compliance_cycle($1,$2,null,'2027-11-01',null,null)",[kevin,cycle.id]);
    expect((await db.query('select scheduled_on::text as planned,status from public.compliance_cycles where id=$1',[cycle.id])).rows[0])
      .toEqual({planned:'2025-11-01',status:'completed'});
    expect((await db.query("select scheduled_on,schedule_history from public.compliance_cycles where record_id=$1 and status='open'",[record])).rows[0])
      .toEqual({scheduled_on:null,schedule_history:[]});
    await expect(schedule('2026-11-27')).rejects.toThrow('closed');
  });
});


describe('supplier quotation email review',()=>{
 let sequence=0;
 async function quote(){
  sequence++;
  const id=`80000000-0000-4000-8000-${String(sequence).padStart(12,'0')}`;
  const email=`1234567890abc${String(sequence).padStart(3,'0')}`;
  await db.exec('reset role');
  await db.query("insert into supplier_mail_documents(id,company,content_hash,file_name,folder,storage_path,size_bytes) values($1,'mfe',$2,'Quotation.pdf','Quotation',$3,100)",[id,String(sequence).padStart(64,'0'),`mfe/${id}.pdf`]);
  await db.query("insert into supplier_emails(id,company,sender,subject,received_at) values($1,'mfe','mfetsb@gmail.com','Quotation',now())",[email]);
  await db.query("insert into supplier_mail_attachments(message_id,part_id,file_name,document_id) values($1,'1','Quotation.pdf',$2)",[email,id]);
  await db.exec('set role service_role');return {id,email};
 }
 async function review(actor:string,q:{id:string;email:string},action='verify'){
  return (await db.query<{id:string}>('select review_supplier_quotation($1,$2,$3,$4) id',[actor,q.id,q.email,action])).rows[0].id;
 }
 it.each([fikri,kevin])('accepts one verifier, queues only James, and sends nothing until James approves (%s)',async actor=>{
  const q=await quote();
  expect((await db.query('select id from compliance_cycle_documents where supplier_document_id=$1',[q.id])).rows).toHaveLength(0);
  await expect(review(james,q,'approve')).rejects.toThrow('Verification is required');
  await expect(review(worker,q)).rejects.toThrow('Admin account');
  const id=await review(actor,q);
  const row=(await db.query<{cycle_id:string|null;review_stage:string;fikri_verified_at:string|null;kevin_verified_at:string|null}>('select * from compliance_cycle_documents where id=$1',[id])).rows[0];
  expect(row.cycle_id).toBeNull();expect(row.review_stage).toBe('james');
  expect(Boolean(row.fikri_verified_at)).toBe(actor===fikri);expect(Boolean(row.kevin_verified_at)).toBe(actor===kevin);
  expect((await db.query('select recipient_id from document_review_push_outbox where document_id=$1',[id])).rows).toEqual([{recipient_id:james}]);
  expect((await db.query('select * from compliance_document_delivery where document_id=$1',[id])).rows).toHaveLength(0);
  expect(await review(actor===fikri?kevin:fikri,q)).toBe(id);
  await expect(review(kevin,q,'approve')).rejects.toThrow('Not the assigned reviewer');
  await expect(review(james,q,'verify')).rejects.toThrow('Not the assigned reviewer');
  expect(await review(james,q,'approve')).toBe(id);expect(await review(james,q,'approve')).toBe(id);
  expect((await db.query<{review_stage:string}>('select review_stage from compliance_cycle_documents where id=$1',[id])).rows[0].review_stage).toBe('approved');
  expect((await db.query('select status from compliance_document_delivery where document_id=$1',[id])).rows).toEqual([{status:'pending'}]);
 });
 it('keeps old and revised PDFs separate and rejects unrelated message provenance',async()=>{
  const old=await quote(),revised=await quote();
  await expect(review(kevin,{id:revised.id,email:old.email})).rejects.toThrow('does not match');
  const id=await review(kevin,revised);
  expect((await db.query('select id from compliance_cycle_documents where supplier_document_id=$1',[old.id])).rows).toHaveLength(0);
  expect((await db.query<{source_message_id:string}>('select source_message_id from compliance_cycle_documents where id=$1',[id])).rows[0].source_message_id).toBe(revised.email);
 });
 it('does not allow a non-quotation or browser role to enter the review flow',async()=>{
  const q=await quote();await db.exec('reset role');
  await db.query("update supplier_mail_documents set folder='Invoice' where id=$1",[q.id]);await db.exec('set role service_role');
  await expect(review(kevin,q)).rejects.toThrow('archived supplier quotation');
  await db.exec('set role authenticated');
  await expect(review(kevin,q)).rejects.toThrow('permission denied');await db.exec('set role service_role');
 });
});


it('splits Pest Control atomically, keeps CD history and audits each independent schedule', async () => {
  await db.exec('reset role');
  await db.exec('set role service_role');
  const source=await saveRecord({record_type:'servicing',title:'Pest Control Activity',provider:'K Hotel',frequency:'Monthly',next_due_date:'2026-12-01',required_evidence:[],notes:'Done on 03/11/2026 (C & D) – CISLIN'});
  const cycle=await openCycle(source);
  await db.query("update compliance_records set last_completed_date='2026-11-03' where id=$1",[source]);
  await db.query("select schedule_compliance_cycle($1,$2,$3,'2026-12-18',null,null)",[kevin,source,cycle.id]);
  const operation=readFileSync('scripts/ops/split-pest-control-blocks.sql','utf8');
  // Stale schedules must not create even one new row.
  await db.query("update compliance_cycles set scheduled_on='2026-12-20' where id=$1",[cycle.id]);
  await expect(db.exec(operation)).rejects.toThrow('Source changed');
  expect((await db.query("select id from compliance_records where title like 'Pest Control Activity — Block%'")).rows).toEqual([]);
  await db.query("update compliance_cycles set scheduled_on='2026-12-18' where id=$1",[cycle.id]);
  await db.exec(operation);
  const records=(await db.query<{id:string,title:string,last_completed_date:string|null}>("select id,title,last_completed_date::text from compliance_records where title like 'Pest Control Activity — Block%' order by title")).rows;
  expect(records).toHaveLength(2);
  expect(records[0]).toMatchObject({title:'Pest Control Activity — Block AB',last_completed_date:null});
  expect(records[1]).toMatchObject({id:source,title:'Pest Control Activity — Block CD',last_completed_date:'2026-11-03'});
  expect((await db.query("select id,scheduled_on::text,jsonb_array_length(schedule_history) entries from compliance_cycles where id=$1",[cycle.id])).rows[0]).toEqual({id:cycle.id,scheduled_on:'2026-12-19',entries:2});
  await expect(db.exec(operation)).rejects.toThrow('already exists');
  expect((await db.query("select id from compliance_records where title like 'Pest Control Activity — Block%'")).rows).toHaveLength(2);
});
