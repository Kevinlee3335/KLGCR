// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

type ActivityRow = Record<string, string | null>;
type Page = { rows: ActivityRow[]; page: number; total: number };
const METRICS = ["new_complaints", "intake_today", "kiv_complaints", "tenant_not_available", "today_jobs", "in_progress", "pending_material", "under_monitoring", "completed_today", "today_appointments"];
const FIELDS = ["reference","block","location","category","status","staff","priority","submitted_at","scheduled_for","appointment_at","assigned_at","started_at","completed_at"].sort();

it("scopes all dashboard detail lists to Google Form and A/B, matches existing counts exactly, and exposes only safe read-only fields", async () => {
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
      create table public.profiles(id integer primary key,full_name text, email text);
      create table public.complaints(id integer primary key,complaint_no text,block_id smallint,room_no text,category text,priority text,status text,submitted_at timestamptz,assigned_at timestamptz,assigned_to int,description text,complainant_name text,complainant_contact text);
      create table public.maintenance_jobs(
        id integer primary key,job_no text,block_id smallint,room_no text,category text,description text,
        assigned_to int,priority text,status text,assigned_at timestamptz,started_at timestamptz,completed_at timestamptz,
        checkout_date date,scheduled_for date,created_at timestamptz default now()
      );
      create table public.appointments(id integer primary key,job_id int,status text,appointment_date date,appointment_time time,assigned_staff int,remarks text,no_show_remarks text);
      insert into blocks values (1,'A'),(2,'B'),(3,'C'),(4,'D');
      insert into profiles values (1,'Abdullah','PRIVATE EMAIL'),(2,'Faiz','PRIVATE EMAIL'),(3,'C STAFF','PRIVATE EMAIL');
      insert into complaints (id,complaint_no,block_id,room_no,category,priority,status,submitted_at,assigned_at,assigned_to,description,complainant_name,complainant_contact) values
        (1,'KLGCR-CMP-2026-0001',1,'A101','Door','normal','new',now(),null,null,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (2,'KLGCR-CMP-2026-0002',2,'B 102','BATHROOM','high','kiv',now(),now(),2,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (3,'KLGCR-CMP-2026-0003',1,'Corridor · Lv8-B','corridor · lighting','normal','closed',now(),now(),1,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (4,'KLGCR-CMP-2026-0004',1,'Mailbox PRIVATE LOCATION','PRIVATE CATEGORY','normal','rejected',((now() at time zone 'Asia/Kuala_Lumpur')::date::timestamp at time zone 'Asia/Kuala_Lumpur'),null,null,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (5,'KLGCR-CMP-2026-0005',1,'A103','Room','normal','new',((now() at time zone 'Asia/Kuala_Lumpur')::date::timestamp at time zone 'Asia/Kuala_Lumpur')-interval '1 microsecond',null,null,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (6,'KLGCR-CMP-2026-0006',2,'B104','Room','normal','closed',(((now() at time zone 'Asia/Kuala_Lumpur')::date+1)::timestamp at time zone 'Asia/Kuala_Lumpur'),null,null,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (7,'KLGCR-CMP-2026-0007',3,'C101','Other','normal','new',now(),null,3,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (8,'KLGCR-CMP-2026-0008',4,'D101','Other','normal','kiv',now(),null,3,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (9,'KLGCR-CMP-2026-0009',null,'A101','Other','normal','new',now(),null,3,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (10,'PRIVATE REFERENCE',1,'C666','PRIVATE CATEGORY','urgent','new',now(),null,null,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (11,'KLGCR-CMP-2026-0011',2,'Level 3 · Wing A','Fire Safety','normal','new',now(),null,null,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (12,'KLGCR-CMP-2026-0012',1,'level 6-wing b','Fire Safety','normal','new',now(),null,null,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (13,'KLGCR-CMP-2026-0013',1,'Level 4 · Wing C','Fire Safety','normal','new',now(),null,null,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (14,'KLGCR-CMP-2026-0014',2,'Level 4 · Wing A · C666','Fire Safety','normal','new',now(),null,null,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (15,'KLGCR-CMP-2026-0015',3,'Level 3 · Wing A','Fire Safety','normal','new',now(),null,null,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT'),
        (16,'KLGCR-CMP-2026-0016',4,'Level 6 · Wing B','Fire Safety','normal','new',now(),null,null,'PRIVATE DESCRIPTION','PRIVATE NAME','PRIVATE CONTACT');
      insert into maintenance_jobs(id,job_no,block_id,room_no,category,description,assigned_to,priority,status,assigned_at,started_at,completed_at,scheduled_for) values
        (1,'KLGCR-JOB-2026-0001',1,'A101','Bathroom','PRIVATE DESCRIPTION',1,'normal','completed',now(),now(),now(),(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (2,'KLGCR-JOB-2026-0002',1,'102','Electrical','PRIVATE DESCRIPTION',1,'high','in_progress',now(),now(),null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (3,'KLGCR-JOB-2026-0003',2,'ROOM 606','Air Conditioning','PRIVATE DESCRIPTION',2,'normal','pending_material',now(),null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (4,'KLGCR-JOB-2026-0004',2,'Bathroom · 222','Plumbing','PRIVATE DESCRIPTION',2,'urgent','under_monitoring',now(),null,null,null),
        (5,'KLGCR-JOB-2026-0005',1,'Corridor · A112','Common Area','PRIVATE DESCRIPTION',1,'normal','assigned',now(),null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (6,'KLGCR-JOB-2026-0006',3,'C101','Room Maintenance','PRIVATE DESCRIPTION',3,'normal','in_progress',now(),now(),null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (7,'KLGCR-JOB-2026-0007',4,'D101','Room Maintenance','PRIVATE DESCRIPTION',3,'normal','completed',now(),now(),now(),null),
        (8,'KLGCR-JOB-2026-0008',2,'B101','Room Maintenance','PRIVATE DESCRIPTION',2,'normal','completed',now(),now(),now()-interval '1 day',null),
        (9,'KLGCR-JOB-2026-0009',1,'B422','Electrical','PRIVATE DESCRIPTION',1,'normal','cancelled',now(),null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (10,'KLGCR-JOB-2026-0010',2,'B601','Common Area','PRIVATE DESCRIPTION',2,'normal','assigned',now(),null,null,null),
        (11,'KLGCR-JOB-2026-0011',4,'D101','Room Maintenance','PRIVATE DESCRIPTION',3,'normal','assigned',now(),null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (12,'KLGCR-JOB-2026-0012',null,'A101','Room Maintenance','PRIVATE DESCRIPTION',3,'normal','in_progress',now(),now(),null,null),
        (13,'JOB-2026-0013',2,'B208','Floor','PRIVATE DESCRIPTION',2,'normal','waiting_checkout',now(),null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (14,'KLGCR-JOB-2026-0014',2,'B209','Furniture','PRIVATE DESCRIPTION',2,'normal','completed',now(),now(),((now() at time zone 'Asia/Kuala_Lumpur')::date::timestamp at time zone 'Asia/Kuala_Lumpur')-interval '1 microsecond',null);
      insert into appointments values
        (1,2,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date,'08:00',1,'PRIVATE REMARKS','PRIVATE REMARKS'),
        (2,2,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date,'09:30',1,'PRIVATE REMARKS','PRIVATE REMARKS'),
        (3,3,'pending_confirmation',(now() at time zone 'Asia/Kuala_Lumpur')::date,'10:00',2,'PRIVATE REMARKS','PRIVATE REMARKS'),
        (4,4,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date,'10:00',2,'PRIVATE REMARKS','PRIVATE REMARKS'),
        (5,4,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'09:00',2,'PRIVATE REMARKS','PRIVATE REMARKS'),
        (6,6,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'10:00',3,'PRIVATE REMARKS','PRIVATE REMARKS'),
        (7,1,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date,'10:00',1,'PRIVATE REMARKS','PRIVATE REMARKS'),
        (8,3,'rescheduled',(now() at time zone 'Asia/Kuala_Lumpur')::date,'11:00',2,'PRIVATE REMARKS','PRIVATE REMARKS'),
        (9,10,'completed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'12:00',1,'PRIVATE REMARKS','PRIVATE REMARKS'),
        (10,9,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date,'10:00',1,'PRIVATE REMARKS','PRIVATE REMARKS'),
        (11,13,'cancelled',(now() at time zone 'Asia/Kuala_Lumpur')::date,'10:00',2,'PRIVATE REMARKS','PRIVATE REMARKS'),
        (12,13,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date+1,'10:00',2,'PRIVATE REMARKS','PRIVATE REMARKS');
      alter table complaints add column source text default 'google_form';
      alter table maintenance_jobs add column complaint_id int;
      alter table appointments add column complaint_id int;
      create table public.fire_safety_inspection_defects(complaint_id integer unique);
      update maintenance_jobs set complaint_id=case block_id when 1 then 1 when 2 then 2 when 3 then 7 when 4 then 8 end;
      update appointments a set complaint_id=j.complaint_id from maintenance_jobs j where j.id=a.job_id;
      insert into complaints(id,complaint_no,block_id,room_no,category,priority,status,submitted_at,source) values
        (17,'KLGCR-CMP-2026-0017',1,'A107','Door','normal','new',now(),'manual'),
        (18,'KLGCR-CMP-2026-0018',2,'B108','Fire Safety','normal','new',now(),'flex'),
        (19,'KLGCR-CMP-2026-0019',1,'A109','Fire Safety','normal','new',now(),'google_form'),
        (20,'KLGCR-CMP-2026-0020',2,'B110','Door','normal','kiv',now(),'cleaning'),
        (21,'KLGCR-CMP-2026-0021',1,'A111','Door','normal','closed',now(),'other');
      insert into fire_safety_inspection_defects values(18),(19);
      insert into maintenance_jobs(id,job_no,complaint_id,block_id,room_no,category,assigned_to,priority,status,scheduled_for,completed_at) values
        (17,'KLGCR-JOB-2026-0017',17,1,'A107','Door',3,'normal','in_progress',(now() at time zone 'Asia/Kuala_Lumpur')::date,null),
        (18,'KLGCR-JOB-2026-0018',18,2,'B108','Fire Safety',3,'normal','pending_material',null,null),
        (19,'KLGCR-JOB-2026-0019',19,1,'A109','Fire Safety',3,'normal','under_monitoring',null,null),
        (20,'KLGCR-JOB-2026-0020',20,2,'B110','Door',3,'normal','completed',null,now()),
        (21,'KLGCR-JOB-2026-0021',null,1,'A111','Door',3,'normal','in_progress',null,null),
        (22,'KLGCR-JOB-2026-0022',7,1,'A112','Door',3,'normal','assigned',(now() at time zone 'Asia/Kuala_Lumpur')::date,null);
      insert into appointments(id,job_id,complaint_id,status,appointment_date,appointment_time,assigned_staff) values
        (17,17,17,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'08:00',3),
        (18,2,7,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'08:00',3),
        (19,3,1,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'09:00',3);
    `);
    for (const filename of ["20261215070002_utmspace_operational_views", "20261215075148_utmspace_activity", "20261215075825_utmspace_activity_level_wing", "20261216035000_utmspace_google_form_scope","20261223074504_job_kiv_utmspace"]) {
      await db.exec(readFileSync(`supabase/migrations/${filename}.sql`, "utf8"));
    }
    expect((await db.query("select utmspace_activity_category('FIRE SAFETY') fire,utmspace_activity_category('WINDOW') window_category,utmspace_activity_category('Bathroom · Door Knob') bathroom_door,utmspace_activity_category('Cleaner Common Area Report') cleaner,utmspace_activity_location('B','B123','Cleaner Common Area Report') common_location")).rows).toEqual([{fire:"Fire Safety",window_category:"Window",bathroom_door:"Door",cleaner:"Cleaning",common_location:"Common area"}]);
    expect((await db.query("select utmspace_activity_location('A','LEVEL 8 - WING B','Fire Safety') safe,utmspace_activity_location('B','Level 3 Wing A','Fire Safety') plain,utmspace_activity_location('A','Level 9 · Wing A','Fire Safety') invalid_level,utmspace_activity_location('B','Level 3 · Wing D','Fire Safety') invalid_wing,utmspace_activity_location('A','Level 3 · Wing A · D101','Fire Safety') injection,utmspace_activity_location('C','Level 3 · Wing A','Fire Safety') block_c,utmspace_activity_location('D','Level 3 · Wing B','Fire Safety') block_d")).rows).toEqual([{safe:"Level 8 · Wing B",plain:"Level 3 · Wing A",invalid_level:"Location withheld",invalid_wing:"Location withheld",injection:"Location withheld",block_c:"Location withheld",block_d:"Location withheld"}]);
    const read = async (metric: string | null, page = 1) => (await db.query<{ result: Page }>("select utmspace_activity($1,$2) result", [metric, page])).rows[0].result;
    const assertParity = async () => {
      const metrics = (await db.query<Record<string,number|string>>("select * from utmspace_operational_metrics()")).rows[0];
      for (const metric of METRICS) {
        const detail = await read(metric);
        expect(detail.total,metric).toBe(Number(metrics[metric]));
        expect(detail.page,metric).toBe(1);
        expect(detail.rows.length,metric).toBe(Math.min(50,detail.total));
        for (const row of detail.rows) {
          expect(Object.keys(row).sort()).toEqual(FIELDS);
          expect(row.block).toMatch(/^[AB]$/);
          expect(row.location).toMatch(new RegExp(`^(?:${row.block}[0-9]{3,4}(?:-[A-Z0-9]{1,3})?|Level [1-8] · Wing [AB]|Common area|Location withheld)$`));
          expect(row.reference).toMatch(/^(?:(?:KLGCR-)?(?:CMP|JOB)-[0-9]{4}-[0-9]{4,8}|Reference withheld)$/);
        }
        expect(JSON.stringify(detail)).not.toMatch(/PRIVATE|C STAFF|C101|C666|D101|B422|Corridor|KLGCR-(CMP|JOB)-2026-00(17|18|19|20|21|22)/);
      }
    };
    await db.exec("set role authenticated;set test.viewer='inactive'");
    for (const metric of METRICS) await expect(read(metric)).rejects.toThrow(/viewer access required/);
    await db.exec("set test.viewer='legacy'");
    await expect(read("new_complaints")).rejects.toThrow(/viewer access required/);
    await db.exec("set test.viewer='active'");
    await assertParity();
    expect((await read("new_complaints")).total).toBe(7);
    expect((await read("new_complaints")).rows).toEqual(expect.arrayContaining([
      expect.objectContaining({reference:"Reference withheld",location:"Location withheld",category:"Other",status:"new"}),
      expect.objectContaining({reference:"KLGCR-CMP-2026-0001",location:"A101",category:"Door",status:"new"}),
      expect.objectContaining({reference:"KLGCR-CMP-2026-0011",block:"B",location:"Level 3 · Wing A",category:"Fire Safety",status:"new"}),
      expect.objectContaining({reference:"KLGCR-CMP-2026-0012",block:"A",location:"Level 6 · Wing B",category:"Fire Safety",status:"new"}),
      expect.objectContaining({reference:"KLGCR-CMP-2026-0013",location:"Location withheld",category:"Fire Safety"}),
      expect.objectContaining({reference:"KLGCR-CMP-2026-0014",location:"Location withheld",category:"Fire Safety"}),
    ]));
    const intake = await read("intake_today");
    expect(intake.total).toBe(9);
    expect(intake.rows).toEqual(expect.arrayContaining([expect.objectContaining({status:"closed",category:"Lighting",location:"Common area"}),expect.objectContaining({status:"rejected",category:"Other",location:"Location withheld"})]));
    const noShow = await read("tenant_not_available");
    expect(noShow.total).toBe(1);
    expect(noShow.rows[0]).toMatchObject({reference:"KLGCR-JOB-2026-0002",status:"no_show",location:"A102",staff:"Abdullah"});
    expect(new Date(noShow.rows[0].appointment_at!).toISOString()).toMatch(/T01:30:00\.000Z$/);
    expect((await read("today_jobs")).rows).toEqual(expect.arrayContaining([expect.objectContaining({reference:"KLGCR-JOB-2026-0005",status:"assigned",location:"Common area"}),expect.objectContaining({reference:"JOB-2026-0013",status:"waiting_checkout",location:"B208"})]));
    expect((await read("completed_today")).total).toBe(1);
    const todayAppointments = await read("today_appointments");
    expect(todayAppointments.total).toBe(4);
    expect(todayAppointments.rows.map(r=>r.reference)).toEqual(["KLGCR-JOB-2026-0004","KLGCR-JOB-2026-0003","KLGCR-JOB-2026-0003","KLGCR-JOB-2026-0010"]);
    expect(todayAppointments.rows[3]).toMatchObject({status:"completed",location:"Common area",staff:"Abdullah"});
    for (const metric of [null,"A","C","D","completion_photos","new_complaints;drop table complaints"]) await expect(read(metric)).rejects.toThrow(/Invalid UTMSPACE activity metric/);
    await expect(db.query("select public.utmspace_activity_category('Other')")).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.utmspace_activity_location('C','C101','Door')")).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.utmspace_activity_reference('PRIVATE','job')")).rejects.toThrow(/permission denied/);
    // Live state transitions and repeated pages must continue matching the headline metrics.
    await db.exec(`reset role;update complaints set status='assigned' where id=1;
      update maintenance_jobs set status='completed',completed_at=now() where id=2;
      update appointments set status='cancelled' where id=3;
      insert into complaints(id,complaint_no,block_id,room_no,category,priority,status,submitted_at)
      select n,'KLGCR-CMP-2026-'||lpad(n::text,4,'0'),1,'A106','Door','normal','new',now() from generate_series(100,160)n;
      set role authenticated;`);
    await assertParity();
    const first = await read("new_complaints"), second = await read("new_complaints",2), third = await read("new_complaints",3);
    expect(first.total).toBe(67);expect(first.rows).toHaveLength(50);expect(second.rows).toHaveLength(17);expect(third.rows).toHaveLength(0);
    expect(new Set([...first.rows,...second.rows].map(r=>r.reference)).size).toBe(67);
    expect(await read("tenant_not_available")).toMatchObject({total:0,rows:[]});
    await db.exec("reset role;update maintenance_jobs set status='kiv' where id=3;set role authenticated;set test.viewer='active'");
    await assertParity();
    expect((await read("today_jobs")).rows.some(row=>row.reference==="KLGCR-JOB-2026-0003")).toBe(false);
    const held = (await db.query<{result:Page}>("select utmspace_maintenance_jobs(p_status=>'kiv') result")).rows[0].result;
    expect(held.total).toBe(1);
    expect(held.rows[0]).toMatchObject({job_no:"KLGCR-JOB-2026-0003",status:"kiv"});
    await db.exec("reset role;set role service_role");
    await expect(read("new_complaints")).rejects.toThrow(/permission denied/);
    await db.exec("reset role;set role anon");
    await expect(read("new_complaints")).rejects.toThrow(/permission denied/);
  } finally { await db.close(); }
}, 120000);
