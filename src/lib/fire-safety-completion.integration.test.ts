// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";

const db = new PGlite();
const inspector = "00000000-0000-4000-8000-000000000001";
const admin = "00000000-0000-4000-8000-000000000002";
const exit = "ef825047-82e3-4e17-b84c-927026e9f78b";
const equipment = "7bd0f60c-ab5b-4bec-859e-e994c35761f3";
const routine = "560a561e-304f-4dd6-b72c-5b4c2f7df888";
const originalCd = ["fire-extinguisher", "exit-sign", "emergency-light"].map((report, i) => ({
  id: `existing-${report}`, report, block: "C", level: i + 1, location: "Lobby", quantity: 1, sourceCell: `B${i + 1}`,
  units: [{ id: `existing-${report}-1`, label: "Unit 1" }],
}));

async function asService() { await db.exec("reset role;set role service_role"); }
async function inspect<T = Record<string, unknown>>(query: string, args: unknown[] = []) {
  await db.exec("reset role");
  const result = await db.query<T>(query, args);
  await asService();
  return result.rows;
}
async function reject(operation: () => Promise<unknown>, message: string) {
  await db.exec("savepoint expected_failure");
  await expect(operation()).rejects.toThrow(message);
  await db.exec("rollback to savepoint expected_failure");
}
async function complete(scope: "ab" | "cd", exceptions: Record<string, string>, date = "2026-11-30") {
  const table = scope === "ab" ? "ab_fire_safety_inspections" : "flex_inspections";
  return db.query(`insert into ${table}(period,inspection_date,updated_by,inspected_by,inspected_by_name,completed_at,exceptions${scope === "cd" ? ",catalog_version" : ""})
    values('2026-11',$1,$2,$2,'Inspector',now(),$3${scope === "cd" ? ",2" : ""})`, [date, inspector, JSON.stringify(exceptions)]);
}

beforeAll(async () => {
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated,service_role;
    create table profiles(id uuid primary key,full_name text not null,role text not null,is_active boolean not null default true,deleted_at timestamptz);
    create table blocks(id smallint primary key,code text not null unique,is_active boolean not null default true);
    insert into blocks(id,code) values(1,'A'),(2,'B'),(3,'C'),(4,'D');
    insert into profiles(id,full_name,role) values('${inspector}','Inspector','maintenance_staff'),('${admin}','Admin','admin');
    grant select on profiles to authenticated,service_role;grant select on blocks to service_role;
    create type complaint_source as enum('manual','flex','google_form','cleaning','other');
    create type complaint_priority as enum('low','normal','high','urgent');
    create type complaint_status as enum('new','under_review','assigned','rejected','closed');
    create sequence complaint_number_seq;
    create table complaints(id uuid primary key default gen_random_uuid(),
      complaint_no text not null unique default('KLGCR-CMP-2026-'||lpad(nextval('complaint_number_seq')::text,4,'0')),
      source complaint_source not null,source_reference text,block_id smallint references blocks(id),room_no text not null check(btrim(room_no)<>''),
      complainant_name text,reporter_name text,category text not null check(btrim(category)<>''),description text not null check(btrim(description)<>''),
      priority complaint_priority not null default 'normal',status complaint_status not null default 'new',assigned_to uuid references profiles(id),assigned_at timestamptz);
    create unique index complaints_source_reference_unique on complaints(source_reference) where source_reference is not null;
    create table complaint_activity(id bigint generated always as identity,complaint_id uuid references complaints(id),action text not null,note text,actor_id uuid references profiles(id));
    create table app_notifications(id bigint generated always as identity,recipient_id uuid references profiles(id),type text,title text,body text,href text,entity_id uuid);
    create table maintenance_jobs(id uuid primary key,complaint_id uuid references complaints(id));
    alter table complaints enable row level security;
    create table compliance_records(id uuid primary key,title text,record_type text,frequency text,location text,
      required_evidence text[] not null default '{}',last_completed_date date,next_due_date date,status text default 'active',updated_at timestamptz default now());
    create table compliance_cycles(id uuid primary key default gen_random_uuid(),record_id uuid references compliance_records(id),
      status text not null default 'open',due_date date,original_due_date date,performed_on date,completed_at timestamptz,completed_by uuid references profiles(id),
      next_due_date date,next_effective_date date,requires_invoice boolean not null default false,required_evidence text[],notes text,
      check((status='open' and completed_at is null and completed_by is null and next_due_date is null and required_evidence is null)
        or(status='completed' and performed_on is not null and completed_at is not null and completed_by is not null and required_evidence is not null)));
    create unique index one_open_cycle on compliance_cycles(record_id) where status='open';
    grant select on compliance_records,compliance_cycles to authenticated;
    grant select,insert,update on compliance_records,compliance_cycles to service_role;
    insert into compliance_records(id,title,record_type,frequency,next_due_date) values
      ('${exit}','Emergency Exit Signage (KELUAR)','servicing','Monthly','2026-11-01'),
      ('${equipment}','Fire Extinguisher & Hose Reel Room','servicing','Monthly','2026-11-01'),
      ('${routine}','Routine Fire Fighting Inspection','servicing','Monthly','2026-09-01');
    insert into compliance_cycles(record_id,due_date,original_due_date) select id,next_due_date,next_due_date from compliance_records;
  `);
  for (const name of ["20261116045750_flex_monthly_inspections", "20261117073400_ab_fire_safety_inspections", "20260923170000_guarantee_new_complaint_notifications"]) {
    await db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
  }
  await db.query("insert into flex_inspection_catalog(id,groups) values(1,$1)", [JSON.stringify(originalCd)]);
  expect((await db.query("select has_table_privilege('service_role','complaints','INSERT') allowed")).rows).toEqual([{ allowed: false }]);
  // Apply the actual release migrations together, in their release order.
  for (const name of ["20261130085558_fire_safety_compliance_links", "20261130085616_fire_safety_inspection_defects", "20261130090002_cd_hose_reel_catalog_v2"]) {
    await db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
  }
}, 30000);
beforeEach(async () => { await db.exec("begin"); await asService(); });
afterEach(async () => { await db.exec("rollback;reset role"); });
afterAll(async () => { await db.close(); });

it("preserves existing CD equipment and adds all 45 source Hose Reels without inventing L1 Wing B", async () => {
  const groups = (await db.query<{ groups: typeof originalCd }>("select groups from flex_inspection_catalog where id=1")).rows[0].groups;
  expect(groups.slice(0, originalCd.length)).toEqual(originalCd);
  const hoses = groups.filter(g => g.report === "hose-reel");
  expect(hoses).toHaveLength(30);
  expect(hoses.filter(g => g.block === "C").reduce((n,g) => n + g.units.length,0)).toBe(22);
  expect(hoses.filter(g => g.block === "D").reduce((n,g) => n + g.units.length,0)).toBe(23);
  expect(hoses.some(g => g.level === 1 && g.location === "Wing B")).toBe(false);
});

it("links both actual checking dates while preserving each X as unassigned repair work", async () => {
  await complete("ab", { "ab-hose-reel-a-b6-1": "AB reel valve leaking" }, "2026-11-29");
  expect(await inspect("select * from fire_safety_compliance_completions")).toEqual([]);
  expect(await inspect("select count(*)::int n from complaints")).toEqual([{ n: 1 }]);
  await complete("cd", { "hose-reel-c-e6-2": "Hose cracked", "hose-reel-d-b17-1": "Nozzle missing" });
  expect(await inspect("select record_id,performed_on::text,next_due_date::text from fire_safety_compliance_completions order by record_id"))
    .toEqual([equipment,exit].sort().map(record_id => ({ record_id, performed_on: "2026-11-30", next_due_date: "2026-12-01" })));
  expect(await inspect("select status,due_date::text from compliance_cycles where record_id=$1",[routine]))
    .toEqual([{ status: "open", due_date: "2026-09-01" }]);
  expect(await inspect("select count(*)::int n from complaints where status='new' and assigned_to is null and assigned_at is null")).toEqual([{ n: 3 }]);
  expect(await inspect("select count(*)::int n from maintenance_jobs")).toEqual([{ n: 0 }]);
  expect(await inspect("select count(*)::int n from app_notifications")).toEqual([{ n: 3 }]);
  expect(await inspect("select block_code,level,location,unit_label,remark from fire_safety_inspection_defects where unit_id='hose-reel-c-e6-2'"))
    .toEqual([{ block_code: "C", level: 2, location: "Wing B", unit_label: "Unit 2", remark: "Hose cracked" }]);
  await db.exec(`reset role;set role authenticated;set request.jwt.claim.sub='${admin}'`);
  expect((await db.query("select checked_on::text,next_due_date::text from compliance_fire_safety_checking_status() order by record_id")).rows)
    .toEqual([{ checked_on: "2026-11-30", next_due_date: "2026-12-01" },{ checked_on: "2026-11-30", next_due_date: "2026-12-01" }]);
});

it("rolls a failed complaint/activity write back together with the source check and cycle settlement, then retries once", async () => {
  await complete("ab", {});
  await db.exec("reset role;revoke insert(complaint_id,action,note,actor_id) on complaint_activity from service_role");
  await asService();
  await reject(() => complete("cd", { "hose-reel-c-b5-1": "Hose leaking" }), "permission denied for table complaint_activity");
  expect(await inspect("select * from flex_inspections")).toEqual([]);
  expect(await inspect("select * from fire_safety_compliance_completions")).toEqual([]);
  expect(await inspect("select distinct scope from fire_safety_compliance_checks")).toEqual([{ scope: "ab" }]);
  expect(await inspect("select count(*)::int n from complaints")).toEqual([{ n: 0 }]);
  expect(await inspect("select count(*)::int n from app_notifications")).toEqual([{ n: 0 }]);
  await db.exec("reset role;grant insert(complaint_id,action,note,actor_id) on complaint_activity to service_role");
  await asService();
  await complete("cd", { "hose-reel-c-b5-1": "Hose leaking" });
  await reject(() => complete("cd", { "hose-reel-c-b5-1": "Hose leaking" }), "duplicate key");
  expect(await inspect("select count(*)::int n from fire_safety_compliance_completions")).toEqual([{ n: 2 }]);
  expect(await inspect("select count(*)::int n from fire_safety_inspection_defects")).toEqual([{ n: 1 }]);
  expect(await inspect("select count(*)::int n from app_notifications")).toEqual([{ n: 1 }]);
});

it("also rolls back both effects when a later trigger fails after they have run", async () => {
  await complete("ab", {});
  await db.exec(`reset role;
    create function fail_after_linked_completion() returns trigger language plpgsql as $$begin raise exception 'Later trigger failed';end$$;
    create trigger zz_after_linked_completion after insert on flex_inspections for each row execute function fail_after_linked_completion();`);
  await asService();
  await reject(() => complete("cd", { "hose-reel-c-b5-1": "Hose leaking" }), "Later trigger failed");
  expect(await inspect("select * from flex_inspections")).toEqual([]);
  expect(await inspect("select * from fire_safety_compliance_completions")).toEqual([]);
  expect(await inspect("select count(*)::int n from compliance_cycles where status='open'")).toEqual([{ n: 3 }]);
  expect(await inspect("select count(*)::int n from complaints")).toEqual([{ n: 0 }]);
  expect(await inspect("select count(*)::int n from fire_safety_inspection_defects")).toEqual([{ n: 0 }]);
  expect(await inspect("select count(*)::int n from app_notifications")).toEqual([{ n: 0 }]);
});
