// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const db = new PGlite();
const superAdmin = '00000000-0000-4000-8000-000000000001';
const staff = '00000000-0000-4000-8000-000000000002';
const admin = '00000000-0000-4000-8000-000000000003';
const complaint = '00000000-0000-4000-8000-000000000011';
const job = '00000000-0000-4000-8000-000000000012';
const appointment = '00000000-0000-4000-8000-000000000013';
const sibling = '00000000-0000-4000-8000-000000000014';
const photo = `${job}/completion/00000000-0000-4000-8000-000000000015.jpg`;
const migration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, 'utf8');

async function asUser(id: string) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  await db.exec('set role authenticated');
}
const change = (status: string, reason = 'Reason for requested status') => db.query<{ change: { old_status: string; new_status: string } }>('select super_admin_update_maintenance_job($1,$2,$3) as change',[job,status,reason]);
async function reject(promise: () => Promise<unknown>, error: string) {
  await db.exec('savepoint before_reject');
  try { await expect(promise()).rejects.toThrow(error); }
  finally { await db.exec('rollback to savepoint before_reject; release savepoint before_reject'); }
}
async function snapshot() {
  const { rows } = await db.query<{ preserved: Record<string, unknown>; status: string; kiv_previous_status: string | null; kiv_started_at: Date | null; kiv_note: string | null }>(`select to_jsonb(j)-array['updated_at','status','kiv_previous_status','kiv_started_at','kiv_note'] preserved,
    status::text,kiv_previous_status::text,kiv_started_at,kiv_note from maintenance_jobs j where id=$1`, [job]);
  return rows[0];
}

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;`);
  for (const name of ['202608240001_phase1_foundation','202608260001_phase2_complaints_jobs','202608270001_phase3_staff_job_workflow','202609010001_phase4_material_inventory']) {
    await db.exec(migration(name).replace(/^create extension.*;$/gm, ''));
  }
  // Minimal related records in the shapes required by the actual workflow SQL;
  // this is only an isolated local fixture, not the hosted production schema.
  await db.exec(`
    create table public.appointments(id uuid primary key, complaint_id uuid, job_id uuid, appointment_date date,
      appointment_time time, status text, created_at timestamptz default now());
    alter table public.maintenance_jobs add column scheduled_for date, add column work_state text default 'standard';
    alter table public.maintenance_jobs drop constraint maintenance_jobs_complaint_id_key;
    create table public.maintenance_job_photos(id uuid primary key default gen_random_uuid(),job_id uuid,storage_path text,uploaded_by uuid);
    alter table public.material_request_items add column other_item_name text;
    create table public.super_admin_audit(actor_id uuid,operation text,entity_type text,entity_id uuid,previous_data jsonb,new_data jsonb,reason text);
    create function public.is_super_admin() returns boolean language sql stable security definer set search_path='' as $$select public.is_admin() and auth.uid()='${superAdmin}'::uuid$$;
    grant select on public.appointments,public.maintenance_job_photos to authenticated;
    grant insert,update,delete on public.appointments to authenticated;
  `);
  for (const name of ['20261003045000_maintenance_team_report_visibility','20261003124500_sync_complaint_completion_status','20261113050433_maintenance_material_completion_approval','202609120001_tenant_not_available','20261124083520_waiting_checkout_job_status','20261124083746_maintenance_checkout_deferral','20261223074500_job_kiv_status','20261223074501_job_kiv_workflow']) {
    await db.exec(migration(name));
  }
  await db.query("insert into auth.users(id,email) values($1,'superadmin@example.test'),($2,'worker@example.test'),($3,'admin@example.test')", [superAdmin, staff, admin]);
  await db.query("update profiles set role='admin' where id in ($1,$2)", [superAdmin, admin]);
  await db.query('insert into profile_blocks(profile_id,block_id) values($1,1)',[staff]);
  await db.query("insert into complaints(id,block_id,room_no,category,description,status) values($1,1,'A110','Plumbing','Leak','assigned')", [complaint]);
  await db.query(`insert into maintenance_jobs(id,complaint_id,block_id,room_no,category,description,priority,assigned_to,status,
    started_at,action_taken,monitoring_note,monitoring_started_at,monitoring_review_at,pending_material_note,scheduled_for,checkout_date,checkout_note,work_state)
    values($1,$2,1,'A110','Plumbing','Leak','normal',$3,'pending_material','2026-11-01T03:00:00Z','Existing action',
    'Existing observation','2026-11-02T03:00:00Z','2026-11-05T03:00:00Z','Existing material note','2026-11-04','2026-11-06','Existing checkout note','appointment')`, [job,complaint,staff]);
  await db.query("insert into appointments(id,complaint_id,job_id,appointment_date,appointment_time,status) values($1,$2,$3,'2026-11-04','13:00','confirmed')", [appointment, complaint, job]);
  await db.query("insert into maintenance_job_photos(job_id,storage_path,uploaded_by) values($1,$2,$3)", [job,photo,staff]);
  await db.query("insert into material_requests(job_id,requested_by,note) values($1,$2,'Existing request')", [job,staff]);
}, 45000);

beforeEach(async () => { await db.exec('begin'); });
afterEach(async () => { await db.exec('rollback; reset role'); });
afterAll(async () => { await db.close(); });

describe('Audited Maintenance Job KIV', () => {
  it.each(['assigned','in_progress','pending_material','under_monitoring','waiting_checkout'])(
    'holds and resumes %s exactly, preserving dates, notes, materials, appointment and evidence', async status => {
      await db.query('update maintenance_jobs set status=$2::job_status where id=$1', [job,status]);
      const before = await snapshot();
      await asUser(superAdmin);
      expect((await change('kiv', '  Awaiting management decision  ')).rows[0].change).toMatchObject({old_status:status,new_status:'kiv'});
      const held = await snapshot();
      expect(held).toMatchObject({status:'kiv',kiv_previous_status:status,kiv_note:'Awaiting management decision',preserved:before.preserved});
      expect(held.kiv_started_at).not.toBeNull();
      expect((await change('resume_kiv', 'Approved to continue')).rows[0].change).toMatchObject({old_status:'kiv',new_status:status});
      expect(await snapshot()).toEqual(before);
      await db.exec('reset role');
      expect((await db.query('select status from complaints')).rows).toEqual([{status:'assigned'}]);
      expect((await db.query('select status from appointments')).rows).toEqual([{status:'confirmed'}]);
      expect((await db.query('select status,note from material_requests')).rows).toEqual([{status:'pending',note:'Existing request'}]);
      expect((await db.query('select storage_path from maintenance_job_photos')).rows).toEqual([{storage_path:photo}]);
      expect((await db.query('select previous_status,new_status,note,changed_by from job_status_history order by id')).rows).toEqual([
        {previous_status:status,new_status:'kiv',note:'Super Admin: Awaiting management decision',changed_by:superAdmin},
        {previous_status:'kiv',new_status:status,note:'Super Admin: Approved to continue',changed_by:superAdmin},
      ]);
      expect((await db.query('select reason,previous_data->>\'status\' as prior,new_data->>\'status\' as next from super_admin_audit order by ctid')).rows).toEqual([
        {reason:'Awaiting management decision',prior:status,next:'kiv'}, {reason:'Approved to continue',prior:'kiv',next:status},
      ]);
    });

  it('rejects unauthorized, missing-note, terminal and direct status changes without audit or business mutations', async () => {
    await asUser(admin);
    await reject(() => change('kiv'), 'Super Admin');
    await reject(() => db.query("update maintenance_jobs set status='kiv',kiv_previous_status='pending_material',kiv_started_at=now(),kiv_note='crafted' where id=$1", [job]), 'Super Admin KIV workflow');
    await asUser(staff);
    await reject(() => change('kiv'), 'Super Admin');
    await asUser(superAdmin);
    await reject(() => change('kiv',' '), 'Reason');
    await reject(() => change('resume_kiv'), 'Only a held');
    await db.exec('reset role');
    for(const terminal of ['completed','cancelled']) {
      await db.query('update maintenance_jobs set status=$2::job_status where id=$1',[job,terminal]);
      await asUser(superAdmin);
      await reject(() => change('kiv'), 'Only open');
      await db.exec('reset role');
    }
    await db.query("update maintenance_jobs set status='pending_material' where id=$1",[job]);
    await asUser(superAdmin);
    await change('kiv');
    await reject(() => change('kiv'), 'already has');
    await reject(() => change('in_progress'), 'Resume KIV');
    await reject(() => change('completed'), 'Resume KIV');
    await reject(() => db.query('select super_admin_wait_for_checkout($1,$2,$3)',[job,'2099-01-01','New date']), 'Resume KIV');
    await reject(() => db.query("update maintenance_jobs set kiv_note='crafted' where id=$1",[job]), 'Super Admin KIV workflow');
    await reject(() => db.query("update maintenance_jobs set assigned_to=$2 where id=$1",[job,admin]), 'Resume KIV');
    await reject(() => db.query("update maintenance_jobs set scheduled_for='2099-01-02' where id=$1",[job]), 'Resume KIV');
    await reject(() => db.query("update appointments set appointment_date='2099-01-02' where id=$1",[appointment]), 'Resume KIV');
    await reject(() => db.query("delete from appointments where id=$1",[appointment]), 'Resume KIV');
    await reject(() => db.query("update maintenance_jobs set status='assigned',kiv_previous_status=null,kiv_started_at=null,kiv_note=null where id=$1",[job]), 'Super Admin KIV workflow');
    await db.exec('reset role');
    expect((await snapshot()).status).toBe('kiv');
    expect((await db.query('select * from super_admin_audit')).rows).toHaveLength(1);
    expect((await db.query('select * from job_status_history')).rows).toHaveLength(1);
  });

  it('blocks staff RPCs while held even with crafted requests, and restores ordinary workflow on resume', async () => {
    await asUser(superAdmin); await change('kiv');
    await asUser(staff);
    await reject(() => db.query('select start_assigned_job($1,true)',[job]), 'cannot be started');
    await reject(() => db.query('select resume_assigned_job($1)',[job]), 'cannot be resumed');
    await reject(() => db.query("select set_job_pending_material($1,'More parts')",[job]), 'cannot be set pending material');
    await reject(() => db.query("select monitor_assigned_job($1,'observe')",[job]), 'cannot be monitored');
    await reject(() => db.query("select create_material_request($1,'More parts',$2)",[job,JSON.stringify([{other_item_name:'Seal',qty:1}])]), 'not allowed');
    await reject(() => db.query('select has_pending_job_material_approval($1)',[job]), 'cannot be completed');
    await reject(() => db.query("select complete_assigned_job($1,'Repaired')",[job]), 'cannot be completed');
    await reject(() => db.query("select complete_assigned_job($1,'Repaired',$2::text[])",[job,[photo]]), 'cannot be completed');
    await reject(() => db.query("select mark_tenant_not_available($1,'No answer')",[job]), 'not assigned to you');
    expect((await snapshot()).status).toBe('kiv');
    await asUser(superAdmin); await change('resume_kiv');
    await asUser(staff);
    await db.query('select resume_assigned_job($1)',[job]);
    expect((await snapshot()).status).toBe('in_progress');
    await db.query("select mark_tenant_not_available($1,'No answer')",[job]);
    await db.exec('reset role');
    expect((await db.query('select status from appointments')).rows).toEqual([{status:'no_show'}]);
    expect((await db.query('select * from maintenance_job_photos')).rows).toHaveLength(1);
    expect((await db.query('select * from material_requests')).rows).toHaveLength(1);
  });

  it('does not close the linked complaint when another defect is completed during KIV', async () => {
    await db.query("insert into maintenance_jobs(id,complaint_id,block_id,room_no,category,description,priority,assigned_to,status) values($1,$2,1,'A110','Electrical','Light','normal',$3,'in_progress')", [sibling,complaint,staff]);
    await asUser(superAdmin); await change('kiv');
    await asUser(staff);
    await db.query("select complete_assigned_job($1,'Lamp replaced')",[sibling]);
    await db.exec('reset role');
    expect((await db.query('select status from complaints')).rows).toEqual([{status:'assigned'}]);
    expect((await snapshot()).status).toBe('kiv');
  });
});
