// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { loadAbInspectionGroups } from "./ab-inspection-catalog";

const db = new PGlite();
const inspector = "00000000-0000-4000-8000-000000000001";
const admin = "00000000-0000-4000-8000-000000000002";
const migration = readFileSync("supabase/migrations/20261130085616_fire_safety_inspection_defects.sql", "utf8");
const cdGroups = ["fire-extinguisher", "exit-sign", "emergency-light", "hose-reel"].map((report, i) => ({
  id: `cd-${report}`, report, block: i % 2 ? "D" : "C", level: i + 1,
  location: `Corridor Wing ${i % 2 ? "B" : "A"}`, sourceCell: `B${i + 1}`, quantity: 1,
  units: [{ id: `cd-${report}-unit`, label: `Unit ${i + 1}` }],
}));

async function asService(actor: string | null = null) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor ?? ""]);
  await db.exec("set role service_role");
}

async function rejected(operation: () => Promise<unknown>, message: string) {
  await db.exec("savepoint rejected");
  await expect(operation()).rejects.toThrow(message);
  await db.exec("rollback to savepoint rejected");
}

// Assertions inspect full rows as the isolated database owner; the application
// completion itself always runs with the migration's narrower service grants.
async function inspect<T>(sql: string) {
  await db.exec("reset role");
  const result = await db.query<T>(sql);
  await db.exec("set role service_role");
  return result;
}

async function complete(scope: "ab" | "cd", exceptions: Record<string, string>, period = "2026-11") {
  const table = scope === "ab" ? "ab_fire_safety_inspections" : "flex_inspections";
  return db.query(`insert into public.${table}(period,inspection_date,updated_by,inspected_by,inspected_by_name,completed_at,exceptions)
    values($1,'2026-11-30',$2,$2,'Inspector',now(),$3)`, [period, inspector, JSON.stringify(exceptions)]);
}

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to service_role;
    grant execute on function auth.uid() to service_role;
    create table profiles(id uuid primary key,full_name text not null,role text not null,is_active boolean not null default true,deleted_at timestamptz);
    create table blocks(id smallint primary key,code text not null unique,is_active boolean not null default true);
    insert into blocks(id,code) values(1,'A'),(2,'B'),(3,'C'),(4,'D');
    insert into profiles(id,full_name,role) values('${inspector}','Inspector','maintenance_staff'),('${admin}','Admin','admin');
    create type complaint_source as enum('manual','flex','google_form','cleaning','other');
    create type complaint_priority as enum('low','normal','high','urgent');
    create type complaint_status as enum('new','under_review','assigned','rejected','closed');
    create sequence complaint_number_seq;
    create table complaints(id uuid primary key default gen_random_uuid(),
      complaint_no text not null unique default('KLGCR-CMP-2026-'||lpad(nextval('complaint_number_seq')::text,4,'0')),
      source complaint_source not null,source_reference text,block_id smallint references blocks(id),room_no text not null check(btrim(room_no)<>''),
      complainant_name text,reporter_name text,category text not null check(btrim(category)<>''),description text not null check(btrim(description)<>''),
      priority complaint_priority not null default 'normal',status complaint_status not null default 'new',
      assigned_to uuid references profiles(id),assigned_at timestamptz);
    create unique index complaints_source_reference_unique on complaints(source_reference) where source_reference is not null;
    create table complaint_activity(id bigint generated always as identity,complaint_id uuid references complaints(id),action text not null,note text,actor_id uuid references profiles(id));
    create table app_notifications(id bigint generated always as identity,recipient_id uuid references profiles(id),type text,title text,body text,href text,entity_id uuid);
    create table maintenance_jobs(id uuid primary key,complaint_id uuid references complaints(id));
    alter table complaints enable row level security;
    grant select on profiles,blocks to service_role;
    grant select on app_notifications,maintenance_jobs to service_role;
  `);
  for (const name of ["20261116045750_flex_monthly_inspections", "20261117073400_ab_fire_safety_inspections", "20260923170000_guarantee_new_complaint_notifications"]) {
    await db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
  }
  await db.query("insert into flex_inspection_catalog(id,groups) values(1,$1)", [JSON.stringify(cdGroups)]);
  // Match the live preflight: none of these existing intake privileges exist.
  expect((await inspect("select has_table_privilege('service_role','complaints','INSERT') allowed")).rows).toEqual([{ allowed: false }]);
  expect((await inspect("select has_table_privilege('service_role','complaint_activity','INSERT') allowed")).rows).toEqual([{ allowed: false }]);
  expect((await inspect("select has_sequence_privilege('service_role','complaint_number_seq','USAGE') allowed")).rows).toEqual([{ allowed: false }]);
  await db.exec("reset role");
  await db.exec(migration);
}, 30000);

beforeEach(async () => { await db.exec("begin"); await asService(); });
afterEach(async () => { await db.exec("rollback;reset role"); });
afterAll(async () => { await db.close(); });

it("seeds every AB unit from the approved catalog exactly, including shared external locations", async () => {
  const actual = (await db.query("select * from fire_safety_inspection_ab_units order by unit_id")).rows;
  const expected = loadAbInspectionGroups().flatMap(g => g.units.map(u => ({ unit_id: u.id, report: g.report,
    block_code: g.block, level: g.level, location: g.location, unit_label: u.label, source_cell: g.sourceCell })))
    .sort((a, b) => a.unit_id.localeCompare(b.unit_id));
  expect(actual).toEqual(expected);
  expect(actual).toHaveLength(391);
});

it("creates no defect, notification or job for drafts or an all-tick completed inspection", async () => {
  await db.query("insert into flex_inspections(period,inspection_date,updated_by,exceptions) values('2026-11','2026-11-30',$1,'{\"unknown-draft\":\"\"}')", [inspector]);
  await complete("ab", {});
  expect((await inspect("select * from fire_safety_inspection_defects")).rows).toEqual([]);
  expect((await inspect("select * from complaints")).rows).toEqual([]);
  expect((await inspect("select * from app_notifications")).rows).toEqual([]);
});

it("creates separate unassigned intakes for each AB X, preserving original location, wording and source", async () => {
  const units = (await db.query<{ unit_id: string; block_code: string; location: string }>("select unit_id,block_code,location from fire_safety_inspection_ab_units where report='hose-reel' and block_code='A' limit 1")).rows;
  const other = (await db.query<{ unit_id: string; location: string }>("select unit_id,location from fire_safety_inspection_ab_units where block_code='Other' limit 1")).rows[0];
  const faults = { [units[0].unit_id]: "Hose leaking; repair or replace after assessment.", [other.unit_id]: "Safety pin missing" };
  await complete("ab", faults);
  const rows = (await inspect<{ id: string; source_reference: string; assigned_to: string | null; assigned_at: string | null; status: string; room_no: string; block_id: number | null; description: string; complaint_no: string }>("select * from complaints order by source_reference")).rows;
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row).toMatchObject({ status: "new", assigned_to: null, assigned_at: null });
    expect(row.complaint_no).toMatch(/^KLGCR-CMP-2026-/);
    expect(row.source_reference).toMatch(/^fire-inspection:ab:2026-11:/);
  }
  expect(rows.find(r => r.block_id === 1)?.description).toContain(faults[units[0].unit_id]);
  expect(rows.find(r => r.block_id === null)?.room_no).toContain(other.location);
  expect(rows.find(r => r.block_id === null)?.room_no).toMatch(/^(Bungalow XA3\/X3|Gymnasium) · /);
  expect((await inspect("select * from maintenance_jobs")).rows).toEqual([]);
  expect((await inspect("select remark,created_by from fire_safety_inspection_defects order by unit_id")).rows)
    .toEqual(Object.entries(faults).sort(([a], [b]) => a.localeCompare(b)).map(([, remark]) => ({ remark, created_by: inspector })));
  expect((await inspect("select recipient_id,type from app_notifications")).rows)
    .toEqual([{ recipient_id: admin, type: "complaint_created" }, { recipient_id: admin, type: "complaint_created" }]);
});

it("completes a CD draft into four independent defect forms, including Hose Reel, with no auto-assignment", async () => {
  await db.query("insert into flex_inspections(period,inspection_date,updated_by) values('2026-11','2026-11-30',$1)", [inspector]);
  const exceptions = Object.fromEntries(cdGroups.map(g => [g.units[0].id, `${g.report} needs attention`]));
  await db.query(`update flex_inspections set revision=revision+1,inspection_date='2026-11-30',updated_by=$1,inspected_by=$1,
    inspected_by_name='Inspector',completed_at=now(),exceptions=$2 where period='2026-11' and revision=1 and completed_at is null`, [inspector, JSON.stringify(exceptions)]);
  const rows = (await db.query("select report,block_code,level,location,unit_label,remark from fire_safety_inspection_defects order by report")).rows;
  expect(rows).toEqual(cdGroups.map(g => ({ report: g.report, block_code: g.block, level: g.level,
    location: g.location, unit_label: g.units[0].label, remark: exceptions[g.units[0].id] })).sort((a,b) => a.report.localeCompare(b.report)));
  expect((await inspect("select count(*)::integer n from complaints where status='new' and assigned_to is null")).rows).toEqual([{ n: 4 }]);
  expect((await inspect("select * from maintenance_jobs")).rows).toEqual([]);
});

it("rejects unknown X metadata and rolls back earlier X intakes and the completion in the same statement", async () => {
  const exceptions = { "cd-exit-sign-unit": "First valid defect", "zz-unknown-unit": "Unknown equipment" };
  await rejected(() => complete("cd", exceptions), "Unknown or ambiguous");
  expect((await inspect("select * from complaints")).rows).toEqual([]);
  expect((await inspect("select * from fire_safety_inspection_defects")).rows).toEqual([]);
  expect((await inspect("select * from flex_inspections")).rows).toEqual([]);
  expect((await inspect("select * from app_notifications")).rows).toEqual([]);
});

it("leaves the draft and all notifications intact on a downstream failure, then retries exactly once", async () => {
  await db.query("insert into flex_inspections(period,inspection_date,updated_by) values('2026-11','2026-11-30',$1)", [inspector]);
  await db.exec("reset role;revoke insert(complaint_id,action,note,actor_id) on complaint_activity from service_role");
  await asService();
  const submit = () => db.query(`update flex_inspections set revision=revision+1,updated_by=$1,inspected_by=$1,
    inspected_by_name='Inspector',completed_at=now(),exceptions='{"cd-hose-reel-unit":"Hose leaking"}'
    where period='2026-11' and revision=1 and completed_at is null returning period`, [inspector]);
  await rejected(submit, "permission denied for table complaint_activity");
  expect((await inspect("select revision,completed_at,exceptions from flex_inspections")).rows)
    .toEqual([{ revision: 1, completed_at: null, exceptions: {} }]);
  expect((await inspect("select * from complaints")).rows).toEqual([]);
  expect((await inspect("select * from app_notifications")).rows).toEqual([]);
  expect((await inspect("select * from fire_safety_inspection_defects")).rows).toEqual([]);
  await db.exec("reset role;grant insert(complaint_id,action,note,actor_id) on complaint_activity to service_role");
  await asService();
  expect((await submit()).rows).toEqual([{ period: "2026-11" }]);
  expect((await submit()).rows).toEqual([]);
  expect((await inspect("select count(*)::integer n from fire_safety_inspection_defects")).rows).toEqual([{ n: 1 }]);
  expect((await inspect("select count(*)::integer n from app_notifications")).rows).toEqual([{ n: 1 }]);
});

it("fails closed for duplicated CD equipment ids, missing blocks and invalid scope metadata", async () => {
  await db.exec("reset role");
  await db.query("update flex_inspection_catalog set groups=$1 where id=1", [JSON.stringify([...cdGroups, cdGroups[0]])]);
  await asService();
  await rejected(() => complete("cd", { "cd-fire-extinguisher-unit": "Fault" }), "Unknown or ambiguous");
  await db.exec("reset role");
  await db.query("update flex_inspection_catalog set groups=$1 where id=1", [JSON.stringify(cdGroups)]);
  await db.exec("update blocks set is_active=false where code='C'");
  await asService();
  await rejected(() => complete("cd", { "cd-fire-extinguisher-unit": "Fault" }), "block is unavailable");
  await db.exec("reset role;update blocks set is_active=true");
  await db.query("update flex_inspection_catalog set groups=$1 where id=1", [JSON.stringify([{ ...cdGroups[0], block: "A" }])]);
  await asService();
  await rejected(() => complete("cd", { "cd-fire-extinguisher-unit": "Fault" }), "different inspection scope");
});

it("validates the active inspector and prevents an authenticated identity mismatch even through a service connection", async () => {
  await db.exec("reset role;update profiles set is_active=false where role='maintenance_staff'");
  await asService();
  await rejected(() => complete("cd", {}), "active fire safety inspector");
  await db.exec("reset role;update profiles set is_active=true");
  await asService(admin);
  await rejected(() => complete("cd", {}), "does not match the current actor");
});

it("does not duplicate completed X forms and keeps provenance when intake text is edited", async () => {
  await complete("cd", { "cd-hose-reel-unit": "Original hose defect" });
  await rejected(() => complete("cd", { "cd-hose-reel-unit": "Original hose defect" }), "duplicate key");
  await rejected(() => db.query("update flex_inspections set revision=revision+1 where period='2026-11'"), "completed Flex inspection cannot be changed");
  await db.exec("reset role;update complaints set description='Admin review: hose requires replacement';set role service_role");
  expect((await inspect("select remark from fire_safety_inspection_defects")).rows).toEqual([{ remark: "Original hose defect" }]);
  expect((await inspect("select count(*)::integer n from complaints")).rows).toEqual([{ n: 1 }]);
  await db.exec("reset role");
  await rejected(() => db.exec("delete from complaints"), "foreign key constraint");
  await asService();
});

it("rolls back a source-reference collision without adopting an unrelated complaint", async () => {
  await db.exec(`insert into complaints(source,source_reference,room_no,category,description)
    values('manual','fire-inspection:cd:2026-11:cd-hose-reel-unit','Other','Other','Unrelated manually entered complaint')`);
  await rejected(() => complete("cd", { "cd-hose-reel-unit": "Fault" }), "duplicate key");
  expect((await inspect("select * from flex_inspections")).rows).toEqual([]);
  expect((await inspect("select * from fire_safety_inspection_defects")).rows).toEqual([]);
  expect((await inspect("select description from complaints")).rows).toEqual([{ description: "Unrelated manually entered complaint" }]);
});

it("keeps source metadata private and immutable through grants and RLS", async () => {
  await db.exec("reset role;set role authenticated");
  await rejected(() => db.query("select * from fire_safety_inspection_defects"), "permission denied");
  await rejected(() => db.query("select * from fire_safety_inspection_ab_units"), "permission denied");
  await rejected(() => db.query("select * from flex_inspections"), "permission denied");
  await asService();
  expect((await db.query("select id,complaint_no,status from complaints")).rows).toEqual([]);
  await rejected(() => db.query("select description from complaints"), "permission denied");
  await rejected(() => db.exec("update complaints set status='closed'"), "permission denied");
  await rejected(() => db.exec("delete from complaints"), "permission denied");
  await rejected(() => db.exec("delete from fire_safety_inspection_defects"), "permission denied");
  await rejected(() => db.exec("update fire_safety_inspection_ab_units set location='Forged'"), "permission denied");
  const functions = (await db.query("select prosecdef from pg_proc where proname='create_fire_safety_inspection_defects'")).rows;
  expect(functions).toEqual([{ prosecdef: false }]);
});
