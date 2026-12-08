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
    grant usage on schema auth to authenticated,service_role;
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
      ('${routine}','Routine Fire Fighting Inspection for 4 Blocks','servicing','Monthly','${due}');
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
  await db.exec(readFileSync("supabase/migrations/20261202083656_fire_safety_scope_follow_ups.sql", "utf8"));
  await db.exec("alter table compliance_cycles add column scheduled_on date");
  await db.exec(readFileSync("supabase/migrations/20261208051234_scheduled_compliance_follow_up.sql", "utf8"));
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


async function items(db: PGlite, day = "2026-11-30") {
  return (await db.query<{record_id:string,title:string,location:string}>("select * from compliance_follow_up_items($1)",[day])).rows;
}

it("splits every covered internal item into AB/CD and removes only the completed group", async () => {
  const db=await setup();
  try {
    expect(await items(db)).toHaveLength(6);
    await complete(db,"ab");
    const pending=await items(db);
    expect(pending).toHaveLength(3);
    expect(pending.every(row=>row.location==="Block C & D" && row.title.endsWith("— CD"))).toBe(true);
    await complete(db,"cd");
    expect(await items(db)).toEqual([]);
    expect((await db.query("select * from fire_safety_compliance_completions")).rows).toHaveLength(3);
    expect(await items(db,"2026-12-01")).toHaveLength(6);
    expect((await db.query<{body:string}>("select * from compliance_expiry_summary('2026-12-01')")).rows[0].body).toContain("6 records need follow-up");
  } finally {await db.close();}
},20000);

it("a completed CD alone hides CD without waiting for AB; drafts never count", async () => {
  const db=await setup();
  try {
    await db.exec(`insert into ab_fire_safety_inspections(period,inspection_date,updated_by) values('2026-11','2026-11-29','${staff}')`);
    expect(await items(db)).toHaveLength(6);
    await complete(db,"cd");
    expect((await items(db)).map(x=>x.location)).toEqual(["Block A & B","Block A & B","Block A & B"]);
    expect((await db.query<{body:string}>("select * from compliance_expiry_summary('2026-11-30')")).rows[0].body).toContain("3 records need follow-up");
  } finally {await db.close();}
},20000);

it("keeps supplier evidence and invoice follow-ups even when both checklists are complete", async () => {
  const db=await setup();
  try {
    await db.exec(`update compliance_records set required_evidence=array['service_report'] where id='${exit}';
      update compliance_cycles set requires_invoice=true where record_id='${equipment}'`);
    await complete(db,"ab");await complete(db,"cd");
    const pending=await items(db);
    expect(pending).toHaveLength(2);
    expect(pending.map(x=>x.record_id).sort()).toEqual([exit,equipment].sort());
    expect(pending.every(x=>!x.title.includes('—'))).toBe(true);
  } finally {await db.close();}
},20000);

it("does not accept old CD hose-reel coverage or prior months for this month's follow-up", async () => {
  const db=await setup();
  try {
    await complete(db,"cd","2026-11","2026-11-29",1);
    await complete(db,"ab");
    expect((await items(db)).map(x=>x.record_id).sort()).toEqual([equipment,routine].sort());
    expect(await items(db,"2026-12-01")).toHaveLength(6);
    const status=await summary(db);
    const current=(await db.query<{period:string}>("select to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM') period")).rows[0].period;
    expect(status.every(x=>x.period===current)).toBe(true);
    if(current!=="2026-11") expect(status.every(x=>x.ab_checked_on===null && x.cd_checked_on===null)).toBe(true);
  } finally {await db.close();}
},20000);

it("reconciles genuine pre-existing completions without inventing source or cycle history", async () => {
  const db=await setup();
  try {
    await complete(db,"cd");
    await db.exec("reset role;delete from fire_safety_compliance_checks;delete from fire_safety_compliance_links where record_id='"+routine+"'");
    await db.exec(readFileSync("supabase/migrations/20261202083656_fire_safety_scope_follow_ups.sql","utf8"));
    await db.exec("set role service_role");
    expect(await items(db)).toHaveLength(3);
    expect((await db.query("select * from fire_safety_compliance_completions")).rows).toHaveLength(0);
    expect((await db.query("select * from ab_fire_safety_inspections")).rows).toHaveLength(0);
  } finally {await db.close();}
},20000);

it("denies anonymous reads and keeps per-scope completion writes service-only", async () => {
  const db=await setup();
  try {
    await db.exec(`reset role;set role authenticated;set test.uid='${staff}'`);
    expect((await db.query("select * from compliance_expiry_follow_ups()")).rows).toEqual([]);
    expect((await db.query("select * from compliance_follow_up_items('2026-11-30')")).rows).toHaveLength(0);
    expect((await db.query("select * from compliance_fire_safety_checking_status()")).rows).toEqual([]);
    await expect(db.exec("insert into fire_safety_compliance_checks(record_id) values(null)")).rejects.toThrow("permission denied");
    await db.exec("reset role;set role anon");
    await expect(db.exec("select * from compliance_follow_up_items('2026-11-30')")).rejects.toThrow("permission denied");
  } finally {await db.close();}
},20000);


it("uses independent scheduled dates, restores original due on cancellation, and preserves block checking filters", async () => {
  const db=await setup('2026-12-01');
  try {
    await db.exec(`update compliance_records set required_evidence=array['service_report'] where id in ('${exit}','${equipment}');
      update compliance_cycles set scheduled_on='2026-12-18' where record_id='${exit}';
      update compliance_cycles set scheduled_on='2026-12-19' where record_id='${equipment}'`);
    const query=async(day:string)=>(await db.query<{record_id:string,stage:string,days_remaining:number}>("select * from compliance_follow_up_items($1)",[day])).rows.filter(x=>x.record_id!==routine);
    expect(await query('2026-12-08')).toEqual([]);
    expect(await query('2026-12-17')).toEqual(expect.arrayContaining([
      expect.objectContaining({record_id:exit,stage:'scheduled',days_remaining:1}),
      expect.objectContaining({record_id:equipment,stage:'scheduled',days_remaining:2}),
    ]));
    expect(await query('2026-12-18')).toEqual(expect.arrayContaining([
      expect.objectContaining({record_id:exit,stage:'scheduled_overdue',days_remaining:0}),
      expect.objectContaining({record_id:equipment,stage:'scheduled',days_remaining:1}),
    ]));
    const summary=(await db.query<{body:string}>("select * from compliance_expiry_summary('2026-12-18')")).rows[0].body;
    expect(summary).toContain('3 overdue'); // two unscheduled block checks plus today's visit
    expect(summary).not.toContain('due today');
    await db.exec(`update compliance_cycles set scheduled_on=null where record_id='${exit}'`);
    expect(await query('2026-12-18')).toContainEqual(expect.objectContaining({record_id:exit,days_remaining:-17,stage:'daily'}));
    expect((await db.query("select distinct due_date::text from compliance_cycles")).rows).toEqual([{due_date:'2026-12-01'}]);
    // Ending one scheduled cycle removes only its own follow-up.
    await db.exec(`update compliance_cycles set status='completed',performed_on='2026-12-18',completed_at=now(),completed_by='${admin}',required_evidence='{}' where record_id='${exit}'`);
    expect((await query('2026-12-19')).map(x=>x.record_id)).toEqual([equipment]);
  } finally {await db.close();}
},20000);
