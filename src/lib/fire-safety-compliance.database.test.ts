// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const exit = "ef825047-82e3-4e17-b84c-927026e9f78b";
const equipment = "7bd0f60c-ab5b-4bec-859e-e994c35761f3";
const admin = "00000000-0000-4000-8000-000000000001";
const staff = "00000000-0000-4000-8000-000000000002";
const inactive = "00000000-0000-4000-8000-000000000003";
const routine = "560a561e-304f-4dd6-b72c-5b4c2f7df888";
const migration = readFileSync("supabase/migrations/20261130085558_fire_safety_compliance_links.sql", "utf8");

async function setup(due = "2026-11-01", duplicateExit = false) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
    insert into profiles values('${admin}','admin',true,null),('${staff}','maintenance_staff',true,null),('${inactive}','maintenance_staff',false,null);
    grant select on profiles to authenticated,service_role;
    create table compliance_records(id uuid primary key,title text,record_type text,frequency text,location text,
      required_evidence text[] not null default '{}',last_completed_date date,next_due_date date,status text default 'active',updated_at timestamptz default now());
    create table compliance_cycles(id uuid primary key default gen_random_uuid(),record_id uuid references compliance_records(id),
      status text not null default 'open',due_date date,original_due_date date,performed_on date,completed_at timestamptz,completed_by uuid references profiles(id),
      next_due_date date,next_effective_date date,requires_invoice boolean not null default false,required_evidence text[],notes text,
      check((status='open' and completed_at is null and completed_by is null and next_due_date is null and required_evidence is null)
        or(status='completed' and performed_on is not null and completed_at is not null and completed_by is not null and required_evidence is not null)));
    create unique index one_open on compliance_cycles(record_id) where status='open';
    create table app_notifications(id uuid primary key,recipient_id uuid,type text,title text,body text,href text);
    grant select on compliance_records,compliance_cycles to authenticated;
    grant select,insert,update on compliance_records,compliance_cycles to service_role;
    grant insert on app_notifications to service_role;
    insert into compliance_records(id,title,record_type,frequency,next_due_date) values
      ('${exit}','Emergency Exit Signage (KELUAR)','servicing','Monthly','${due}'),
      ('${equipment}','Fire Extinguisher & Hose Reel Room','servicing','Monthly','${due}'),
      ('${routine}','Routine Fire Fighting Inspection','servicing','Monthly','${due}');
    insert into compliance_cycles(record_id,due_date,original_due_date) select id,next_due_date,next_due_date from compliance_records;
  `);
  await db.exec(readFileSync("supabase/migrations/20261116045750_flex_monthly_inspections.sql", "utf8"));
  await db.exec(`
    create table ab_fire_safety_inspections(like flex_inspections including all);
    grant select,insert,update on ab_fire_safety_inspections to service_role;
    create trigger seal_ab before update on ab_fire_safety_inspections for each row execute function enforce_flex_inspection_revision();
  `);
  await db.exec(readFileSync("supabase/migrations/20261112092300_compliance_expiry_reminders.sql", "utf8"));
  if (duplicateExit) await db.exec(`insert into compliance_records(id,title,record_type,frequency,next_due_date)
    values('00000000-0000-4000-8000-000000000099','Emergency Exit Signage (KELUAR)','servicing','Monthly','${due}')`);
  await db.exec(migration);
  await db.exec("set role service_role");
  return db;
}

async function complete(db: PGlite, scope: "ab"|"cd", period = "2026-11", date = "2026-11-29", version = 2, actor = staff) {
  const table = scope === "ab" ? "ab_fire_safety_inspections" : "flex_inspections";
  return db.query(`insert into ${table}(period,inspection_date,updated_by,inspected_by,inspected_by_name,completed_at,exceptions${scope === "cd" ? ",catalog_version" : ""})
    values($1,$2,$3,$3,'Inspector',now(),'{"unit-1":"Replace faulty item"}'${scope === "cd" ? ",$4" : ""})`,
  scope === "cd" ? [period,date,actor,version] : [period,date,actor]);
}
const summary = async (db: PGlite) => {
  await db.exec(`reset role; set role authenticated; set test.uid='${admin}'`);
  return (await db.query<Record<string,unknown>>("select * from compliance_fire_safety_checking_status()")).rows.map(row => Object.fromEntries(
    Object.entries(row).map(([key,value])=>[key,value instanceof Date ? value.toISOString().slice(0,10) : value]),
  ));
};

it("settles only the two explicit internal records after both scopes, preserves X and next monthly follow-up", async () => {
  const db = await setup();
  try {
    await complete(db,"ab");
    expect((await db.query("select * from fire_safety_compliance_completions")).rows).toEqual([]);
    expect(await summary(db)).toEqual(expect.arrayContaining([expect.objectContaining({record_id:exit,ab_checked_on:"2026-11-29",cd_checked_on:null,checked_on:null})]));
    await db.exec("reset role; set role service_role");
    await complete(db,"cd","2026-11","2026-11-30");
    const completed = (await db.query("select record_id,performed_on::text,next_due_date::text from fire_safety_compliance_completions order by record_id")).rows;
    expect(completed).toHaveLength(2);
    expect(completed).toEqual(expect.arrayContaining([expect.objectContaining({record_id:equipment,performed_on:"2026-11-30",next_due_date:"2026-12-01"})]));
    expect((await db.query("select status from compliance_cycles where record_id=$1",[routine])).rows).toEqual([{status:"open"}]);
    expect((await db.query("select exceptions from flex_inspections")).rows).toEqual([{exceptions:{"unit-1":"Replace faulty item"}}]);
    const rows = await summary(db);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({record_id:exit,checked_on:"2026-11-30",next_due_date:"2026-12-01",completed_cycle_id:expect.any(String)})]));
    const reminders = (await db.query<{record_id:string}>("select * from compliance_expiry_follow_ups()")).rows;
    expect(reminders.some(row=>row.record_id===equipment)).toBe(true); // Next month is legitimately upcoming.
    expect((await db.query("select due_date::text from compliance_cycles where record_id=$1 and status='open'",[equipment])).rows).toEqual([{due_date:"2026-12-01"}]);
  } finally { await db.close(); }
},20000);

it("requires expanded CD catalogue version 2 for equipment, while keeping old source completion immutable", async () => {
  const db = await setup();
  try {
    await complete(db,"cd","2026-11","2026-11-29",1);
    await complete(db,"ab");
    expect((await db.query("select record_id from fire_safety_compliance_completions")).rows).toEqual([{record_id:exit}]);
    expect(await summary(db)).toEqual(expect.arrayContaining([expect.objectContaining({record_id:equipment,ab_checked_on:"2026-11-29",cd_checked_on:null,checked_on:null})]));
    await db.exec("reset role; set role service_role");
    await expect(db.exec("update flex_inspections set catalog_version=2,revision=revision+1")).rejects.toThrow("completed Flex inspection cannot be changed");
  } finally { await db.close(); }
},20000);

it("does not let historical months settle a future cycle or overwrite newer checking", async () => {
  const db = await setup("2026-11-01");
  try {
    await complete(db,"ab","2026-10","2026-10-30");
    await complete(db,"cd","2026-10","2026-10-30");
    expect((await db.query("select * from fire_safety_compliance_completions")).rows).toEqual([]);
    await complete(db,"ab"); await complete(db,"cd");
    await complete(db,"ab","2026-09","2026-09-29"); await complete(db,"cd","2026-09","2026-09-29");
    expect((await db.query("select period from fire_safety_compliance_completions")).rows).toEqual([{period:"2026-11"},{period:"2026-11"}]);
    expect((await db.query("select next_due_date::text from compliance_records where id=$1",[exit])).rows).toEqual([{next_due_date:"2026-12-01"}]);
  } finally { await db.close(); }
},20000);

it("preserves the schedule day and clamps it to the next calendar month, including leap years", async () => {
  const db = await setup("2024-01-31");
  try {
    await complete(db,"cd","2024-01","2024-01-30"); await complete(db,"ab","2024-01","2024-01-31");
    expect((await db.query("select next_due_date::text from fire_safety_compliance_completions")).rows).toEqual([{next_due_date:"2024-02-29"},{next_due_date:"2024-02-29"}]);
  } finally { await db.close(); }
},20000);

it("preserves evidence and invoice requirements instead of closing a changed servicing cycle", async () => {
  const db = await setup();
  try {
    await db.exec(`update compliance_records set required_evidence=array['service_report'] where id='${exit}';
      update compliance_cycles set requires_invoice=true where record_id='${equipment}';`);
    await complete(db,"ab");await complete(db,"cd");
    expect((await db.query("select * from fire_safety_compliance_completions")).rows).toEqual([]);
    expect((await db.query("select count(*)::int n from compliance_cycles where status='open'")).rows).toEqual([{n:3}]);
  } finally { await db.close(); }
},20000);

it("rejects inactive actors and rolls all new dependent writes back when completion fails", async () => {
  const db = await setup();
  try {
    await expect(complete(db,"ab","2026-11","2026-11-29",2,inactive)).rejects.toThrow("Active inspection staff account required");
    expect((await db.query("select * from fire_safety_compliance_checks")).rows).toEqual([]);
    await complete(db,"ab");
    await db.exec(`reset role; create function fail_dependent_completion() returns trigger language plpgsql as $$ begin raise exception 'Dependent defect failed'; end $$;
      create trigger zz_test_failure after insert on flex_inspections for each row execute function fail_dependent_completion(); set role service_role;`);
    await expect(complete(db,"cd")).rejects.toThrow("Dependent defect failed");
    expect((await db.query("select * from flex_inspections")).rows).toEqual([]);
    expect((await db.query("select * from fire_safety_compliance_completions")).rows).toEqual([]);
    expect((await db.query("select distinct scope from fire_safety_compliance_checks")).rows).toEqual([{scope:"ab"}]);
    expect((await db.query("select count(*)::int n from compliance_cycles where status='open'")).rows).toEqual([{n:3}]);
  } finally { await db.close(); }
},20000);

it("keeps source checks and linking writes inaccessible to browser roles, and summary visible only to active admins", async () => {
  const db = await setup();
  try {
    await complete(db,"ab");
    await db.exec(`reset role;set role authenticated;set test.uid='${staff}'`);
    expect((await db.query("select * from compliance_fire_safety_checking_status()")).rows).toEqual([]);
    await expect(db.exec("update fire_safety_compliance_links set enabled=false")).rejects.toThrow("permission denied");
    await expect(db.exec("insert into fire_safety_compliance_checks(record_id) values(null)")).rejects.toThrow("permission denied");
    await expect(db.exec("select * from flex_inspections")).rejects.toThrow("permission denied");
    await db.exec(`set test.uid='${admin}'`);
    expect((await db.query("select * from compliance_fire_safety_checking_status()")).rows).toHaveLength(2);
    await db.exec("reset role;set role anon");
    await expect(db.query("select * from compliance_fire_safety_checking_status()")).rejects.toThrow("permission denied");
  } finally { await db.close(); }
},20000);


it("rejects a completion date outside the report month without advancing any compliance cycle", async () => {
  const db = await setup();
  try {
    await expect(complete(db,"ab","2026-11","2026-10-30")).rejects.toThrow("within the report month");
    expect((await db.query("select * from fire_safety_compliance_checks")).rows).toEqual([]);
    expect((await db.query("select * from ab_fire_safety_inspections")).rows).toEqual([]);
  } finally { await db.close(); }
},20000);


it("leaves ambiguous exact-title matches unlinked instead of choosing a record by generated ID", async () => {
  const db = await setup("2026-11-01",true);
  try {
    expect((await db.query("select record_id from fire_safety_compliance_links")).rows).toEqual([{record_id:equipment}]);
    await complete(db,"ab");await complete(db,"cd");
    expect((await db.query("select status from compliance_cycles where record_id=$1",[exit])).rows).toEqual([{status:"open"}]);
  } finally { await db.close(); }
},20000);
