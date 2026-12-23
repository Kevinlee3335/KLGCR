// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

const db = new PGlite();
const query = "select * from admin_dashboard_metrics(date '2026-12-14')";

beforeAll(async () => {
  const dir = "supabase/migrations";
  const file = readdirSync(dir).find(name => name.endsWith("_admin_dashboard_metrics.sql"))!;
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create function public.is_management() returns boolean language sql as $$
      select current_setting('test.app_role', true) in ('admin', 'management_viewer')
    $$;
    create table blocks (id int primary key, visible boolean);
    create table complaints (status text, submitted_at timestamptz, block_id int, visible boolean);
    create table maintenance_jobs (status text, scheduled_for date, completed_at timestamptz, visible boolean);
    create table appointments (status text, appointment_date date, visible boolean);
    create table inventory_items (balance_qty numeric, reorder_level numeric, is_active boolean, visible boolean);
    insert into blocks values (1, true), (2, false);
    insert into complaints values
      ('new',      '2026-12-13 15:59:59+00', 1, true),
      ('closed',   '2026-12-13 16:00:00+00', 1, true),
      ('kiv',      '2026-12-14 15:59:59+00', 1, true),
      ('rejected', '2026-12-14 09:00:00+00', 1, true),
      ('new',      '2026-12-14 16:00:00+00', 1, true),
      ('new',      '2026-12-14 10:00:00+00', 2, true),
      ('kiv',      '2026-12-14 11:00:00+00', 1, false);
    insert into maintenance_jobs values
      ('assigned', '2026-12-14', null, true),
      ('in_progress', '2026-12-13', null, true),
      ('pending_material', '2026-12-14', null, true),
      ('under_monitoring', null, null, true),
      ('waiting_checkout', '2026-12-14', null, true),
      ('cancelled', '2026-12-14', null, true),
      ('completed', '2026-12-14', '2026-12-13 16:00:00+00', true),
      ('completed', '2026-12-14', '2026-12-14 16:00:00+00', true),
      ('completed', null, '2026-09-26 16:00:00+00', true),
      ('completed', null, '2026-09-26 15:59:59+00', true),
      ('completed', null, '2026-12-14 10:00:00+00', false);
    insert into appointments values
      ('confirmed', '2026-12-14', true), ('cancelled', '2026-12-14', true),
      ('no_show', '2026-12-14', true), ('confirmed', '2026-12-14', false),
      ('pending_confirmation', '2026-12-13', true);
    insert into inventory_items values
      (0, 2, true, true), (-1, 1, true, true), (2, 2, true, true),
      (0, 2, true, false), (0, 2, false, true);
    insert into inventory_items select 1, 3, true, true from generate_series(1, 1001);
    grant select on all tables in schema public to authenticated;
  `);
  for (const table of ["blocks", "complaints", "maintenance_jobs", "appointments", "inventory_items"]) {
    await db.exec(`alter table ${table} enable row level security;
      create policy visible_rows on ${table} for select to authenticated using (visible);`);
  }
  await db.exec(readFileSync(`${dir}/${file}`, "utf8"));
  await db.exec(`
    alter table blocks add column code text default 'A';
    alter table complaints add column id int generated always as identity;
    alter table complaints add column assigned_at timestamptz;
    alter table maintenance_jobs add column id int generated always as identity;
    alter table maintenance_jobs add column complaint_id int;
    alter table maintenance_jobs add column assigned_at timestamptz;
    insert into maintenance_jobs(status,scheduled_for,completed_at,visible) values ('kiv','2026-12-14',null,true),('kiv','2026-12-14',null,false);
  `);
  await db.exec(readFileSync(`${dir}/20261223074502_job_kiv_dashboard.sql`, "utf8"));
}, 30_000);

afterAll(async () => { await db.close(); });

it.each(["admin", "management_viewer"])("uses the Malaysia day and all visible records for %s", async role => {
  await db.exec(`set role authenticated; set test.app_role = '${role}';`);
  const { rows } = await db.query(query);
  expect(rows).toEqual([{
    new_complaints: 3, kiv_complaints: 1, intake_today: 3,
    today_tasks: 3, completed_today: 1, completion_photos: 3,
    assigned: 1, in_progress: 1, pending_material: 1, under_monitoring: 1,
    completed: 4, waiting_checkout: 1, today_appointments: 1,
    out_of_stock: 2, near_reorder: 1002, kiv_jobs: 1,
  }]);
});

it("denies anonymous calls and returns no aggregate row to non-management roles", async () => {
  await db.exec("set role anon");
  await expect(db.query(query)).rejects.toThrow(/permission denied/);
  for (const role of ["maintenance_staff", "cleaner", "checkout_viewer", "gym_patrol"]) {
    await db.exec(`set role authenticated; set test.app_role = '${role}';`);
    expect((await db.query(query)).rows).toEqual([]);
  }
});
