// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { defectOptions } from "./maintenance-defect-options";

type Activity = { rows: {reference:string}[] };
type Detail = Record<string, unknown> | null;
const contexts = ["new_complaints","intake_today","kiv_complaints","tenant_not_available","today_jobs","in_progress","pending_material","under_monitoring","completed_today","today_appointments"] as const;
const keys = ["kind","reference","block","location","category","status","priority","staff","submitted_at","assigned_at","scheduled_for","started_at","completed_at","defect_summary","linked_complaint","linked_jobs","appointments"].sort();

it("resolves each live UTMSPACE row by exact canonical reference, Google Form provenance, bounded context and immutable safe defect projection", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role; create role authenticator;
      alter role authenticator set pgrst.db_pre_request='public.check_checkout_summary_request';
      create function public.is_utmspace_viewer() returns boolean language sql stable as
      $$ select current_setting('test.viewer',true) = 'active' $$;
      create function public.is_utmspace_identity() returns boolean language sql stable as
      $$ select current_setting('test.viewer',true) in ('active','inactive') $$;
      create function public.is_checkout_summary_viewer() returns boolean language sql stable as
      $$ select current_setting('test.viewer',true) = 'legacy' $$;
      create table public.blocks(id smallint primary key,code text);
      create table public.profiles(id integer primary key,full_name text,email text);
      create table public.complaints(id integer primary key,complaint_no text,block_id smallint,room_no text,category text,priority text,status text,submitted_at timestamptz,assigned_at timestamptz,assigned_to int,description text,complainant_name text,complainant_contact text,photo_url text);
      create table public.maintenance_jobs(id integer primary key,job_no text,complaint_id int,block_id smallint,room_no text,category text,description text,assigned_to int,priority text,status text,assigned_at timestamptz,started_at timestamptz,completed_at timestamptz,checkout_date date,scheduled_for date,created_at timestamptz default now(),action_taken text,monitoring_note text);
      create table public.appointments(id integer primary key,complaint_id int,job_id int,status text,appointment_date date,appointment_time time,assigned_staff int,remarks text,no_show_remarks text);
      create table public.fire_safety_inspection_defects(complaint_id integer unique,scope text,block_code text,report text,remark text);
      insert into blocks values (1,'A'),(2,'B'),(3,'C'),(4,'D');
      insert into profiles values(1,'Abdullah','PRIVATE_EMAIL'),(2,'Faiz','PRIVATE_EMAIL'),(3,'C STAFF','PRIVATE_EMAIL');
      insert into complaints values
        (1,'KLGCR-CMP-2026-0001',1,'A326','Room Maintenance','normal','new',now(),null,null,'Door Handle Loose','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (2,'KLGCR-CMP-2026-0002',2,'B210','Bathroom','high','kiv',now(),null,null,'Room — Other — Other (PRIVATE_NOTE)','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (3,'KLGCR-CMP-2026-0003',2,'Level 3 · Wing A','Fire Safety','normal','new',now(),null,null,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (4,'KLGCR-CMP-2026-0004',1,'A326','Door','normal','assigned',now(),now(),1,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (5,'KLGCR-CMP-2026-0005',3,'C326','Door','normal','new',now(),now(),3,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (6,'KLGCR-CMP-2026-0006',4,'D326','Door','normal','kiv',now(),now(),3,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (7,'KLGCR-CMP-2026-0007',null,'A326','Door','normal','new',now(),null,null,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (8,'KLGCR-CMP-2026-0008',1,'Corridor · Level 3','Common Area','normal','closed',now()-interval '2 days',now(),1,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (9,'CMP-2026-0009',1,'A326','Room Maintenance','normal','assigned',now(),now(),1,'Room — Door Closer — Loose (PRIVATE_NOTE)','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (10,'KLGCR-CMP-2026-0010',2,'B214','Fire Safety','normal','new',now(),null,null,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO');
      insert into fire_safety_inspection_defects values(3,'ab','B','hose-reel','PRIVATE_REMARK'),(10,'cd','C','exit-sign','PRIVATE_REMARK');
      insert into maintenance_jobs(id,job_no,complaint_id,block_id,room_no,category,description,assigned_to,priority,status,assigned_at,started_at,completed_at,scheduled_for,action_taken,monitoring_note) values
        (1,'KLGCR-JOB-2026-0001',1,1,'A326','Room Maintenance','Room — Door Closer — Loose (PRIVATE_NOTE)',1,'normal','assigned',now(),null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (2,'KLGCR-JOB-2026-0002',4,1,'A326','Electrical','Room — Ceiling Fan — Shaking',1,'high','in_progress',now(),now(),null,(now() at time zone 'Asia/Kuala_Lumpur')::date,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (3,'KLGCR-JOB-2026-0003',2,2,'B210','Plumbing','Bathroom — Pipe — Leaking',2,'normal','pending_material',now(),null,null,null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (4,'KLGCR-JOB-2026-0004',2,2,'B210','Bathroom','Bathroom — Door Knob — PRIVATE_INJECTION (PRIVATE_NOTE)',2,'normal','under_monitoring',now(),now(),null,null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (5,'KLGCR-JOB-2026-0005',4,1,'A326','Electrical','Room — Switch / Socket — Burnt',1,'normal','completed',now(),now(),now(),null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (6,'KLGCR-JOB-2026-0006',5,3,'C326','Door','PRIVATE_DESCRIPTION',3,'normal','in_progress',now(),now(),null,(now() at time zone 'Asia/Kuala_Lumpur')::date,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (7,'KLGCR-JOB-2026-0007',6,4,'D326','Door','PRIVATE_DESCRIPTION',3,'normal','assigned',now(),null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (8,'KLGCR-JOB-2026-0008',8,1,'Corridor · A326','Common Area','Common Area — Lighting — Not Working',1,'normal','in_progress',now(),now(),null,null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (9,'KLGCR-JOB-2026-0009',9,1,'A326','Room Maintenance','Room — Door Closer — Loose and PRIVATE_INJECTION',1,'normal','completed',now()-interval '4 days',now()-interval '3 days',now()-interval '2 days',null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (10,'KLGCR-JOB-2026-0010',7,null,'A326','Room Maintenance','PRIVATE_DESCRIPTION',1,'normal','in_progress',now(),null,null,null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (11,'JOB-2026-0011',1,1,'A326','Room Maintenance','Room — Air Conditioning — Leaking',1,'normal','assigned',now(),null,null,null,'PRIVATE_ACTION','PRIVATE_NOTE');
      insert into appointments values
        (1,4,2,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date,'08:00',1,'PRIVATE_REMARK','PRIVATE_REMARK'),
        (2,4,2,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date,'09:30',1,'PRIVATE_REMARK','PRIVATE_REMARK'),
        (3,2,3,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'10:00',2,'PRIVATE_REMARK','PRIVATE_REMARK'),
        (4,2,3,'rescheduled',(now() at time zone 'Asia/Kuala_Lumpur')::date,'11:00',2,'PRIVATE_REMARK','PRIVATE_REMARK'),
        (5,5,6,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'10:00',3,'PRIVATE_REMARK','PRIVATE_REMARK');
      alter table complaints add column source text default 'google_form';
      update complaints set source='flex' where id=3;
      insert into complaints(id,complaint_no,block_id,room_no,category,priority,status,submitted_at,source,description) values
        (30,'KLGCR-CMP-2026-0030',1,'A329','Fire Safety','normal','new',now(),'google_form','Door Handle Loose'),
        (31,'KLGCR-CMP-2026-0031',1,'A329','Door','normal','new',now(),'manual','PRIVATE MANUAL'),
        (32,'KLGCR-CMP-2026-0032',2,'B210','Bathroom','normal','kiv',now(),'cleaning','PRIVATE CLEANER'),
        (33,'KLGCR-CMP-2026-0033',1,'A329','Electrical','normal','new',now(),null,'PRIVATE UNKNOWN'),
        (34,'KLGCR-CMP-2026-0034',2,'B210','Room Maintenance','normal','closed',now(),'other','PRIVATE OTHER');
      insert into maintenance_jobs(id,job_no,complaint_id,block_id,room_no,category,description,assigned_to,priority,status,assigned_at,started_at,completed_at,scheduled_for) values
        (30,'KLGCR-JOB-2026-0030',3,2,'B210','Fire Safety','PRIVATE_FIRE',3,'normal','in_progress',now(),now(),null,null),
        (31,'KLGCR-JOB-2026-0031',31,1,'A329','Door','PRIVATE_MANUAL',3,'normal','assigned',now(),null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (32,'KLGCR-JOB-2026-0032',32,2,'B210','Bathroom','PRIVATE_CLEANER',3,'normal','pending_material',now(),null,null,null),
        (33,'KLGCR-JOB-2026-0033',33,1,'A329','Electrical','PRIVATE_UNKNOWN',3,'normal','under_monitoring',now(),now(),null,null),
        (34,'KLGCR-JOB-2026-0034',34,2,'B210','Room Maintenance','PRIVATE_OTHER',3,'normal','completed',now(),now(),now(),null),
        (35,'KLGCR-JOB-2026-0035',null,2,'B210','Room Maintenance','PRIVATE_ORPHAN',3,'normal','in_progress',now(),now(),null,null);
      insert into appointments values
        (30,31,31,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'08:00',3,'PRIVATE_REMARK','PRIVATE_REMARK'),
        (31,31,2,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'09:00',3,'PRIVATE_REMARK','PRIVATE_REMARK');
    `);
    for (const migration of ["20261215070002_utmspace_operational_views","20261215075148_utmspace_activity","20261215075825_utmspace_activity_level_wing","20261215083000_utmspace_defect_detail","20261216035000_utmspace_google_form_scope"]) {
      await db.exec(readFileSync(`supabase/migrations/${migration}.sql`,"utf8"));
    }
    // Assert that every current approved non-Other picker triple matches the
    // immutable SQL taxonomy, while its free note is never returned.
    const catalog=Object.entries(defectOptions).flatMap(([area,items])=>Object.entries(items)
      .filter(([item])=>item!=="Other").flatMap(([item,issues])=>(issues as readonly string[]).filter(issue=>issue!=="Other")
        .map(issue=>`${area} — ${item} — ${issue}`)));
    const catalogResults=await db.query<{summary:string}>("select public.utmspace_defect_summary(value || ' (PRIVATE_NOTE)',null) summary from jsonb_array_elements_text($1::jsonb) value",[JSON.stringify(catalog)]);
    expect(catalogResults.rows.map(r=>r.summary)).toEqual(catalog);
    const injectionCases=await db.query<{summary:string|null}>("select public.utmspace_defect_summary(value,null) summary from jsonb_array_elements_text($1::jsonb) value",[JSON.stringify([
      "Room — Door Closer — Other (PRIVATE_NOTE)",
      "Room — Door Closer — PRIVATE_ISSUE (PRIVATE_NOTE)",
      "Room — PRIVATE_ITEM — Loose",
      "Room — Other — Other (PRIVATE_NOTE)",
      "Room — Door Closer — ",
      "Room — Door Closer — PRIVATE_ISSUE — PRIVATE_EXTRA",
      "Room — Door Closer — (PRIVATE_NOTE)",
      "PRIVATE_PREFIX Room — Door Closer — Other",
    ])]);
    expect(injectionCases.rows.map(r=>r.summary)).toEqual(["Room — Door Closer","Room — Door Closer",null,null,null,null,null,null]);
    const read = async (kind:string|null,ref:string|null,context:string|null) => (await db.query<{result:Detail}>("select utmspace_defect_detail($1,$2,$3) result",[kind,ref,context])).rows[0].result;
    const safe = (detail:Detail) => {
      expect(detail).not.toBeNull();
      expect(Object.keys(detail!).sort()).toEqual(keys);
      expect(detail!.block).toMatch(/^[AB]$/);
      expect(JSON.stringify(detail)).not.toMatch(/PRIVATE|C STAFF|C326|D326|C[0-9]{3}|D[0-9]{3}/);
    };
    await db.exec("set role authenticated;set test.viewer='inactive'");
    await expect(read("complaint","KLGCR-CMP-2026-0001","new_complaints")).rejects.toThrow(/viewer access required/);
    await db.exec("set test.viewer='legacy'");
    await expect(read("complaint","KLGCR-CMP-2026-0001","new_complaints")).rejects.toThrow(/viewer access required/);
    await db.exec("set test.viewer='admin'");
    await expect(read("complaint","KLGCR-CMP-2026-0001","new_complaints")).rejects.toThrow(/viewer access required/);
    await db.exec("set test.viewer='active'");
    for (const context of contexts) {
      const page=(await db.query<{result:Activity}>("select utmspace_activity($1,1) result",[context])).rows[0].result;
      expect(page.rows.length,context).toBeGreaterThan(0);
      const kind = ["new_complaints","intake_today","kiv_complaints"].includes(context) ? "complaint" : "job";
      for (const row of page.rows) {
        const detail=await read(kind,row.reference,context);
        safe(detail);
        expect(detail!.reference).toBe(row.reference);
      }
    }
    const complaint=await read("complaint","KLGCR-CMP-2026-0001","new_complaints");
    expect(complaint).toMatchObject({kind:"complaint",location:"A326",defect_summary:"Door Handle — Loose",linked_complaint:null,appointments:[],linked_jobs:[
      expect.objectContaining({reference:"JOB-2026-0011",defect_summary:"Room — Air Conditioning — Leaking"}),
      expect.objectContaining({reference:"KLGCR-JOB-2026-0001",defect_summary:"Room — Door Closer — Loose"}),
    ]});
    expect(await read("complaint","KLGCR-CMP-2026-0030","new_complaints")).toMatchObject({location:"A329",category:"Fire Safety",defect_summary:"Door Handle — Loose"});
    for (const ref of ["KLGCR-CMP-2026-0003","KLGCR-CMP-2026-0010","KLGCR-CMP-2026-0031","KLGCR-CMP-2026-0032","KLGCR-CMP-2026-0033","KLGCR-CMP-2026-0034"]) {
      for (const context of ["new_complaints","intake_today","kiv_complaints"])
        expect(await read("complaint",ref,context)).toBeNull();
    }
    for (const ref of ["KLGCR-JOB-2026-0030","KLGCR-JOB-2026-0031","KLGCR-JOB-2026-0032","KLGCR-JOB-2026-0033","KLGCR-JOB-2026-0034","KLGCR-JOB-2026-0035"]) {
      for (const context of ["maintenance_jobs",...contexts.filter(c=>!["new_complaints","intake_today","kiv_complaints"].includes(c))])
        expect(await read("job",ref,context)).toBeNull();
    }
    const job=await read("job","KLGCR-JOB-2026-0001","maintenance_jobs");
    safe(job);
    expect(job).toMatchObject({kind:"job",location:"A326",defect_summary:"Room — Door Closer — Loose",linked_jobs:[],linked_complaint:{reference:"KLGCR-CMP-2026-0001",defect_summary:"Door Handle — Loose"}});
    expect(await read("job","KLGCR-JOB-2026-0002","maintenance_jobs")).toMatchObject({location:"A326",defect_summary:"Room — Ceiling Fan — Shaking",linked_complaint:{reference:"KLGCR-CMP-2026-0004"}});
    expect(await read("job","KLGCR-JOB-2026-0004","under_monitoring")).toMatchObject({defect_summary:"Bathroom — Door Knob"});
    expect(await read("job","KLGCR-JOB-2026-0009","maintenance_jobs")).toMatchObject({defect_summary:"Room — Door Closer",status:"completed"});
    const noShow=await read("job","KLGCR-JOB-2026-0002","tenant_not_available");
    expect(noShow).toMatchObject({status:"in_progress",appointments:[{status:"no_show",staff:"Abdullah",appointment_at:expect.any(String)}]});
    expect(new Date((noShow!.appointments as {appointment_at:string}[])[0].appointment_at).toISOString()).toMatch(/T01:30:00/);
    const visitDetails=await read("job","KLGCR-JOB-2026-0003","today_appointments");
    expect(visitDetails).toMatchObject({status:"pending_material",appointments:[
      {status:"confirmed",staff:"Faiz",appointment_at:expect.any(String)},
      {status:"rescheduled",staff:"Faiz",appointment_at:expect.any(String)},
    ]});
    expect((visitDetails!.appointments as {appointment_at:string}[]).map(a=>new Date(a.appointment_at).toISOString().slice(11,19))).toEqual(["02:00:00","03:00:00"]);
    expect(await read("job","KLGCR-JOB-2026-0008","in_progress")).toMatchObject({location:"Common area"});
    expect(await read("job","KLGCR-JOB-2026-0008","maintenance_jobs")).toBeNull();
    for (const ref of ["KLGCR-CMP-2026-0005","KLGCR-CMP-2026-0006","KLGCR-CMP-2026-0007","KLGCR-CMP-2026-9999"]) {
      expect(await read("complaint",ref,"intake_today")).toBeNull();
    }
    for(const ref of ["KLGCR-JOB-2026-0006","KLGCR-JOB-2026-0007","KLGCR-JOB-2026-0010","KLGCR-JOB-2026-9999"]) {
      expect(await read("job",ref,"maintenance_jobs")).toBeNull();
      expect(await read("job",ref,"in_progress")).toBeNull();
    }
    expect(await read("complaint","KLGCR-CMP-2026-0004","new_complaints")).toBeNull();
    expect(await read("complaint","KLGCR-CMP-2026-0008","intake_today")).toBeNull();
    expect(await read("job","KLGCR-JOB-2026-0009","completed_today")).toBeNull();
    expect(await read("job","KLGCR-JOB-2026-0003","tenant_not_available")).toBeNull();
    for(const [kind,ref,context] of [
      ["job","KLGCR-CMP-2026-0001","maintenance_jobs"],
      ["complaint","KLGCR-CMP-2026-0001","maintenance_jobs"],
      ["job","KLGCR-JOB-2026-0001","new_complaints"],
      ["complaint","PRIVATE_REFERENCE","new_complaints"],
      ["complaint","Reference withheld","new_complaints"],
      ["job","KLGCR-JOB-2026-0001","evil"],
      ["job",null,"maintenance_jobs"],[null,"KLGCR-JOB-2026-0001","maintenance_jobs"],
    ]) await expect(read(kind,ref,context)).rejects.toThrow(/Invalid UTMSPACE defect reference or context/);
    await expect(db.query("select utmspace_defect_summary('PRIVATE_NOTE','hose-reel')")).rejects.toThrow(/permission denied/);
    await expect(db.query("select * from complaints")).rejects.toThrow(/permission denied/);
    await expect(db.query("update maintenance_jobs set action_taken='changed'")).rejects.toThrow(/permission denied/);

    // A/B record referring across blocks is not permission to disclose a C/D
    // parent or its appointment. A complaint cannot disclose C/D or unrelated jobs.
    await db.exec(`reset role;
      insert into maintenance_jobs(id,job_no,complaint_id,block_id,room_no,category,description,assigned_to,priority,status,assigned_at)
        values (12,'KLGCR-JOB-2026-0012',5,1,'A326','Door','Room — Door Handle — Loose',1,'normal','in_progress',now()),
        (13,'KLGCR-JOB-2026-0013',1,3,'C326','Door','PRIVATE_DESCRIPTION',3,'normal','assigned',now());
      insert into appointments values(6,5,12,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'12:00',3,'PRIVATE_REMARK','PRIVATE_REMARK'),
        (7,5,1,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'13:00',3,'PRIVATE_REMARK','PRIVATE_REMARK');
      set role authenticated;`);
    expect(await read("job","KLGCR-JOB-2026-0012","in_progress")).toBeNull();
    expect(await read("job","KLGCR-JOB-2026-0012","today_appointments")).toBeNull();
    expect(await read("job","KLGCR-JOB-2026-0001","today_appointments")).toBeNull();
    const still=await read("complaint","KLGCR-CMP-2026-0001","new_complaints"); safe(still);
    expect(still!.linked_jobs).toHaveLength(2);
    // Duplicate reference must fail closed globally (production has unique
    // constraints; fixture intentionally permits an anomaly).
    await db.exec(`reset role;
      insert into complaints(id,complaint_no,block_id,status) values(11,'KLGCR-CMP-2026-0001',3,'new');
      insert into maintenance_jobs(id,job_no,complaint_id,block_id,status) values(14,'KLGCR-JOB-2026-0002',5,3,'in_progress');
      update complaints set status='assigned' where id=3;
      update maintenance_jobs set status='completed',completed_at=now() where id=8;
      set role authenticated;`);
    expect(await read("complaint","KLGCR-CMP-2026-0001","new_complaints")).toBeNull();
    expect(await read("job","KLGCR-JOB-2026-0002","maintenance_jobs")).toBeNull();
    expect(await read("complaint","KLGCR-CMP-2026-0003","new_complaints")).toBeNull();
    expect(await read("complaint","KLGCR-CMP-2026-0003","intake_today")).toBeNull();
    expect(await read("job","KLGCR-JOB-2026-0008","in_progress")).toBeNull();
    expect(await read("job","KLGCR-JOB-2026-0008","completed_today")).toMatchObject({status:"completed"});
    await db.exec("reset role;set role anon");
    await expect(read("job","KLGCR-JOB-2026-0001","maintenance_jobs")).rejects.toThrow(/permission denied/);
    await db.exec("reset role;set role service_role");
    await expect(read("job","KLGCR-JOB-2026-0001","maintenance_jobs")).rejects.toThrow(/permission denied/);
  } finally { await db.close(); }
},120000);
