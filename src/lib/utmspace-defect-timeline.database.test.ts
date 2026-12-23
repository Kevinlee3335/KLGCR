// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

type Event = {event:string;status:string|null;timestamp:string;actor_name:string|null;assigned_to_name:string|null;previous_assignee_name:string|null};
type Timeline = {kind:string;reference:string;block:string;current_status:string;events:Event[]};
const contextKeys = ["new_complaints","intake_today","kiv_complaints","tenant_not_available","today_jobs","in_progress","pending_material","under_monitoring","completed_today","today_appointments"] as const;
const iso=(value:string)=>new Date(value).toISOString();

it("returns only the actual exact-record complaint/job status chronology under the existing live A/B Defect Form authorization", async()=>{
  const db=new PGlite();
  try {
    await db.exec(`
      create role anon;create role authenticated;create role service_role;create role authenticator;
      alter role authenticator set pgrst.db_pre_request='public.check_checkout_summary_request';
      create function public.is_utmspace_viewer() returns boolean language sql stable as
        $$select current_setting('test.viewer',true)='active'$$;
      create function public.is_utmspace_identity() returns boolean language sql stable as
        $$select current_setting('test.viewer',true) in ('active','inactive','deleted')$$;
      create function public.is_checkout_summary_viewer() returns boolean language sql stable as
        $$select current_setting('test.viewer',true)='legacy'$$;
      create table public.blocks(id smallint primary key,code text);
      create table public.profiles(id integer primary key,full_name text,email text,role text);
      create table public.complaints(id integer primary key,complaint_no text,block_id smallint,room_no text,category text,
        priority text,status text,submitted_at timestamptz,reviewed_at timestamptz,assigned_at timestamptz,assigned_to int,description text,
        complainant_name text,complainant_contact text,photo_url text,source text default 'google_form',reviewed_by int);
      create table public.maintenance_jobs(id integer primary key,job_no text,complaint_id int,block_id smallint,room_no text,
        category text,description text,assigned_to int,priority text,status text,assigned_at timestamptz,started_at timestamptz,
        completed_at timestamptz,monitoring_started_at timestamptz,checkout_date date,scheduled_for date,created_at timestamptz default now(),
        updated_at timestamptz default now(),action_taken text,monitoring_note text);
      create table public.appointments(id integer primary key,complaint_id int,job_id int,status text,appointment_date date,
        appointment_time time,assigned_staff int,remarks text,no_show_remarks text,attended_at timestamptz,created_at timestamptz,created_by int,attended_by int);
      create table public.fire_safety_inspection_defects(complaint_id int unique,scope text,block_code text,report text,remark text);
      create table public.complaint_activity(id bigint primary key,complaint_id int,action text,note text,actor_id int,created_at timestamptz);
      create table public.job_status_history(id bigint primary key,job_id int,previous_status text,new_status text,note text,changed_by int,created_at timestamptz);
      create table public.job_assignment_history(id integer primary key,job_id int,previous_staff int,assigned_staff int,changed_by int,reason text,created_at timestamptz);
      insert into blocks values(1,'A'),(2,'B'),(3,'C'),(4,'D');
      insert into profiles values(1,'Kevin Lee','PRIVATE_EMAIL','admin'),(2,'Abdullah','PRIVATE_EMAIL','maintenance_staff'),
        (3,'PRIVATE_CD','PRIVATE_EMAIL','maintenance_staff'),(4,'Faiz','PRIVATE_EMAIL','maintenance_staff'),
        (5,'Resident Private','PRIVATE_EMAIL','utmspace_viewer'),(6,'PRIVATE_EMAIL@example.test','PRIVATE_EMAIL','admin');
      insert into complaints(id,complaint_no,block_id,room_no,category,priority,status,submitted_at,reviewed_at,assigned_at,assigned_to,description,complainant_name,complainant_contact,photo_url) values
        (1,'KLGCR-CMP-2026-0001',1,'A509','Room Maintenance','normal','assigned',now()-interval '5 hours',now()-interval '4 hours',now()-interval '3 hours',1,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (2,'KLGCR-CMP-2026-0002',1,'A509','Room Maintenance','normal','new',now(),null,null,null,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (3,'KLGCR-CMP-2026-0003',2,'Level 3 · Wing A','Fire Safety','normal','kiv',now()-interval '8 hours',now()-interval '2 hours',null,null,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (4,'KLGCR-CMP-2026-0004',3,'C509','Room Maintenance','normal','new','2000-01-01T01:00:00Z',null,null,3,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (5,'KLGCR-CMP-2026-0005',4,'D509','Room Maintenance','normal','new',now(),null,null,3,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (6,'KLGCR-CMP-2026-0006',2,'B210','Room Maintenance','normal','assigned',now()-interval '4 hours',now()-interval '3 hours',now()-interval '2 hours',2,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (7,'KLGCR-CMP-2026-0007',1,'Corridor · Level 3','Common Area','normal','closed',now()-interval '5 days',null,null,1,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (8,'KLGCR-CMP-2026-0008',1,'A222','Room Maintenance','normal','rejected',now(),now(),null,null,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (13,'KLGCR-CMP-2026-0013',2,'B222','Room Maintenance','normal','kiv',now()-interval '8 hours',now()-interval '2 hours',null,null,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (14,'KLGCR-CMP-2026-0014',1,'A223','Room Maintenance','normal','new',now(),null,null,null,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO'),
        (15,'KLGCR-CMP-2026-0015',1,'A224','Room Maintenance','normal','new',now(),null,null,null,'PRIVATE_DESCRIPTION','PRIVATE_NAME','PRIVATE_CONTACT','PRIVATE_PHOTO');
      update complaints set reviewed_at=assigned_at,reviewed_by=1 where id=1;
      update complaints set reviewed_by=6 where id=8;
      update complaints set source='manual' where id=14;
      update complaints set source='flex' where id=15;
      insert into complaint_activity values
        (1,2,'PRIVATE_ACTION','PRIVATE_NOTE',1,'2001-01-01T01:00:00Z'),
        (2,3,'Fire safety inspection defect','PRIVATE_NOTE',1,now()-interval '8 hours'),
        (3,13,'Status changed to Under Review','PRIVATE_NOTE',1,now()-interval '6 hours'),
        (4,13,'Under Review Note Added','PRIVATE_NOTE',1,now()-interval '5 hours'),
        (5,13,'Status changed to KIV','PRIVATE_NOTE',1,now()-interval '3 hours'),
        (6,13,'KIV Note Added','PRIVATE_NOTE',1,now()-interval '2 hours'),
        (7,13,'Inspection photo attached','PRIVATE_URL',1,now()-interval '1 hour'),
        (8,13,'Status changed to PRIVATE_INJECTION','PRIVATE_NOTE',1,'2002-01-01T01:00:00Z'),
        (9,4,'Status changed to Under Review','PRIVATE_CD_HISTORY',3,'2000-01-01T02:00:00Z'),
        (10,8,'Status changed to Rejected','PRIVATE_NOTE',6,now());
      insert into fire_safety_inspection_defects values(3,'ab','B','hose-reel','PRIVATE_REMARK');
      insert into maintenance_jobs(id,job_no,complaint_id,block_id,room_no,category,description,assigned_to,priority,status,assigned_at,started_at,completed_at,monitoring_started_at,scheduled_for,action_taken,monitoring_note) values
        (1,'KLGCR-JOB-2026-0410',1,1,'A509','Room Maintenance','PRIVATE_DESCRIPTION',2,'normal','completed',now()-interval '3 hours',now()-interval '2 hours',now(),null,null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (2,'KLGCR-JOB-2026-0412',1,1,'A509','Room Maintenance','PRIVATE_DESCRIPTION',2,'normal','pending_material',now()-interval '2 hours',now()-interval '100 minutes',null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (3,'KLGCR-JOB-2026-0413',6,2,'B210','Room Maintenance','PRIVATE_DESCRIPTION',2,'normal','completed',now()-interval '4 days',now()-interval '3 days',now()-interval '1 day',now()-interval '2 days',null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (4,'KLGCR-JOB-2026-0414',6,2,'B210','Room Maintenance','PRIVATE_DESCRIPTION',2,'normal','assigned',now()-interval '1 hour',null,null,null,null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (5,'KLGCR-JOB-2026-0415',6,2,'B210','Room Maintenance','PRIVATE_DESCRIPTION',2,'normal','under_monitoring',now()-interval '3 hours',now()-interval '2 hours',null,now()-interval '1 hour',null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (6,'KLGCR-JOB-2026-0416',4,1,'A509','Room Maintenance','PRIVATE_DESCRIPTION',1,'normal','in_progress',now()-interval '1 hour',now()-interval '30 minutes',null,null,null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (7,'KLGCR-JOB-2026-0417',4,3,'C509','Room Maintenance','PRIVATE_DESCRIPTION',3,'normal','in_progress',now(),now(),null,null,null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (8,'KLGCR-JOB-2026-0418',5,4,'D509','Room Maintenance','PRIVATE_DESCRIPTION',3,'normal','assigned',now(),null,null,null,null,'PRIVATE_ACTION','PRIVATE_NOTE'),
        (9,'KLGCR-JOB-2026-0419',7,1,'Corridor · Level 3','Common Area','PRIVATE_DESCRIPTION',1,'normal','in_progress',now(),now(),null,null,null,'PRIVATE_ACTION','PRIVATE_NOTE');
      insert into job_status_history values
        (1,1,'assigned','in_progress','PRIVATE_NOTE',4,now()-interval '2 hours'),
        (2,1,'in_progress','pending_material','PRIVATE_NOTE',4,now()-interval '90 minutes'),
        (3,1,'pending_material','in_progress','PRIVATE_NOTE',2,now()-interval '60 minutes'),
        (4,1,'in_progress','completed','PRIVATE_NOTE',1,now()),
        (5,2,'assigned','in_progress','PRIVATE_NOTE',1,now()-interval '100 minutes'),
        (6,2,'in_progress','completed','PRIVATE_NOTE',1,now()-interval '80 minutes'),
        (7,2,'completed','in_progress','PRIVATE_NOTE',1,now()-interval '60 minutes'),
        (8,2,'in_progress','pending_material','PRIVATE_NOTE',1,now()-interval '20 minutes'),
        (9,5,'assigned','in_progress','PRIVATE_NOTE',2,now()-interval '2 hours'),
        (10,5,'in_progress','under_monitoring','PRIVATE_NOTE',2,now()-interval '1 hour'),
        (11,5,'under_monitoring','under_monitoring','PRIVATE_NOTE',5,now()-interval '10 minutes'),
        (12,7,'assigned','in_progress','PRIVATE_CD_HISTORY',3,'2000-01-01T03:00:00Z'),
        (13,1,'in_progress','PRIVATE_STATUS','PRIVATE_NOTE',1,'2003-01-01T01:00:00Z');
      insert into job_assignment_history values
        (1,1,4,2,1,'PRIVATE_REASON',now()-interval '70 minutes'),
        (2,7,3,3,3,'PRIVATE_CD_HISTORY','2000-01-01T04:00:00Z');
      insert into appointments(id,complaint_id,job_id,status,appointment_date,appointment_time,assigned_staff,remarks,no_show_remarks,attended_at) values
        (1,1,2,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date-1,'08:00',1,'PRIVATE_NOTE','PRIVATE_NOTE',now()-interval '20 hours'),
        (2,1,2,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date-1,'09:00',1,'PRIVATE_NOTE','PRIVATE_NOTE',null),
        (3,6,4,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'10:00',2,'PRIVATE_NOTE','PRIVATE_NOTE',null),
        (4,4,6,'confirmed','2000-01-01','10:00',3,'PRIVATE_CD_HISTORY','PRIVATE_NOTE','2000-01-01T05:00:00Z'),
        (5,4,1,'cancelled','2000-01-01','09:00',3,'PRIVATE_CD_HISTORY','PRIVATE_NOTE','2000-01-01T06:00:00Z'),
        (6,6,4,'cancelled',(now() at time zone 'Asia/Kuala_Lumpur')::date-2,'09:00',2,'PRIVATE_NOTE','PRIVATE_NOTE',null),
        (7,6,4,'rescheduled',(now() at time zone 'Asia/Kuala_Lumpur')::date-1,'09:00',2,'PRIVATE_NOTE','PRIVATE_NOTE',null);
      update appointments set created_at=now()-interval '25 hours',created_by=1,attended_by=2 where id=1;
      insert into complaints(id,complaint_no,block_id,room_no,category,priority,status,submitted_at,assigned_at) values
        (9,'KLGCR-CMP-2026-0009',1,'A201','Room Maintenance','normal','closed',now(),now()),
        (10,'KLGCR-CMP-2026-0010',1,'A202','Room Maintenance','normal','closed',now(),now()),
        (11,'KLGCR-CMP-2026-0011',1,'A203','Room Maintenance','normal','closed',now(),now()),
        (12,'KLGCR-CMP-2026-0012',1,'A204','Room Maintenance','normal','closed',now(),now()),
        (16,'KLGCR-CMP-2026-0016',1,'A205','Room Maintenance','normal','assigned',now(),now());
      update complaints set reviewed_at=assigned_at,reviewed_by=1 where id=16;
      insert into maintenance_jobs(id,job_no,complaint_id,block_id,room_no,category,priority,status,assigned_at,completed_at) values
        (10,'KLGCR-JOB-2026-0420',9,1,'A201','Room Maintenance','normal','completed',now()-interval '1 hour',now()-interval '20 minutes'),
        (11,'KLGCR-JOB-2026-0421',9,1,'A201','Room Maintenance','normal','completed',now()-interval '1 hour',now()-interval '10 minutes'),
        (12,'KLGCR-JOB-2026-0422',10,1,'A202','Room Maintenance','normal','completed',now()-interval '1 hour',now()),
        (13,'KLGCR-JOB-2026-0423',10,3,'C509','Room Maintenance','normal','completed',now()-interval '1 hour','2000-01-01T07:00:00Z'),
        (14,'KLGCR-JOB-2026-0424',11,1,'A203','Room Maintenance','normal','completed',now()-interval '1 hour',null),
        (15,'KLGCR-JOB-2026-0425',12,1,'A204','Room Maintenance','normal','in_progress',now()-interval '1 hour',null),
        (16,'KLGCR-JOB-2026-0426',14,1,'A223','Room Maintenance','normal','in_progress',now()-interval '1 hour',null),
        (17,'KLGCR-JOB-2026-0427',15,1,'A224','Room Maintenance','normal','in_progress',now()-interval '1 hour',null),
        (18,'KLGCR-JOB-2026-0428',3,2,'B222','Room Maintenance','normal','in_progress',now()-interval '1 hour',null),
        (19,'KLGCR-JOB-2026-0429',16,1,'A205','Room Maintenance','normal','assigned',now(),null);
      update maintenance_jobs set assigned_to=4 where id=19;
      insert into appointments(id,complaint_id,job_id,status,appointment_date,appointment_time,assigned_staff,created_at,created_by)
        values(8,14,16,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'12:00',2,now(),1);
      -- Original imported start/monitoring dates coexist with later reopen /
      -- monitoring-update history; do not omit their actual timestamps.
      insert into job_status_history values
        (14,3,'completed','in_progress','PRIVATE_NOTE',2,now()-interval '1 day 12 hours'),
        (15,3,'under_monitoring','under_monitoring','PRIVATE_NOTE',2,now()-interval '1 day 11 hours');

    `);
    for(const migration of ["20261215070002_utmspace_operational_views","20261215075148_utmspace_activity","20261215075825_utmspace_activity_level_wing","20261215083000_utmspace_defect_detail","20261215090000_utmspace_defect_timeline","20261216035000_utmspace_google_form_scope","20261216035001_utmspace_timeline_staff_name","20261216035002_utmspace_defect_timeline_staff","20261223074504_job_kiv_utmspace"])
      await db.exec(readFileSync(`supabase/migrations/${migration}.sql`,"utf8"));
    const exactHistory=(await db.query<{status:string,timestamp:Date}>("select new_status status,created_at timestamp from job_status_history where job_id=1 and new_status<>'PRIVATE_STATUS' order by created_at,id")).rows;
    const fallbackTimes=(await db.query<{assigned_at:Date,started_at:Date,monitoring_started_at:Date,completed_at:Date}>("select assigned_at,started_at,monitoring_started_at,completed_at from maintenance_jobs where id=3")).rows[0];
    const closedMilestone=(await db.query<{latest:Date}>("select max(completed_at) latest from maintenance_jobs where complaint_id=9")).rows[0].latest;
    const read=async(kind:string|null,ref:string|null,context:string|null)=>(await db.query<{result:Timeline|null}>("select utmspace_defect_timeline($1,$2,$3) result",[kind,ref,context])).rows[0].result;
    const safe=(value:Timeline|null)=>{
      expect(value).not.toBeNull();
      expect(Object.keys(value!).sort()).toEqual(["block","current_status","events","kind","reference"]);
      expect(value!.block).toMatch(/^[AB]$/);
      expect(JSON.stringify(value)).not.toMatch(/PRIVATE|Resident Private|2000-01-01|2001-01-01|2002-01-01|2003-01-01|C509|D509/);
      for (const event of value!.events) {
        expect(Object.keys(event).sort()).toEqual(["actor_name","assigned_to_name","event","previous_assignee_name","status","timestamp"]);
        expect(Number.isFinite(Date.parse(event.timestamp))).toBe(true);
      }
      expect(value!.events.map(e=>Date.parse(e.timestamp))).toEqual(value!.events.map(e=>Date.parse(e.timestamp)).sort((a,b)=>a-b));
    };
    expect((await db.query("select public.utmspace_timeline_staff_name('A/L Abdullah','maintenance_staff') safe,public.utmspace_timeline_staff_name('Resident Private','utmspace_viewer') resident,public.utmspace_timeline_staff_name('name@example.test','admin') email,public.utmspace_timeline_staff_name('0123456789','admin') phone")).rows)
      .toEqual([{safe:"A/L Abdullah",resident:null,email:null,phone:null}]);
    await db.exec("set role authenticated;set test.viewer='active'");
    for(const context of contextKeys) {
      const page=(await db.query<{result:{rows:{reference:string}[]}}>("select utmspace_activity($1,1) result",[context])).rows[0].result;
      expect(page.rows.length,context).toBeGreaterThan(0);
      const kind=["new_complaints","intake_today","kiv_complaints"].includes(context)?"complaint":"job";
      for(const row of page.rows) {
        const timeline=await read(kind,row.reference,context); safe(timeline);
        expect(timeline).toMatchObject({kind,reference:row.reference});
      }
    }
    const complaint=await read("complaint","KLGCR-CMP-2026-0013","kiv_complaints");
    expect(complaint!.events.map(e=>[e.event,e.status])).toEqual([
      ["complaint_submitted",null],
      ["complaint_status_changed","under_review"],["complaint_status_updated","under_review"],
      ["complaint_status_changed","kiv"],["complaint_status_updated","kiv"],
    ]);
    safe(complaint);
    expect(complaint!.events.map(e=>e.actor_name)).toEqual([null,"Kevin Lee","Kevin Lee","Kevin Lee","Kevin Lee"]);
    expect(await read("complaint","KLGCR-CMP-2026-0003","kiv_complaints")).toBeNull();
    expect(await read("complaint","KLGCR-CMP-2026-0014","new_complaints")).toBeNull();
    expect(await read("complaint","KLGCR-CMP-2026-0015","intake_today")).toBeNull();
    expect(await read("job","KLGCR-JOB-2026-0426","today_appointments")).toBeNull();
    for(const ref of ["KLGCR-JOB-2026-0426","KLGCR-JOB-2026-0427","KLGCR-JOB-2026-0428"])
      expect(await read("job",ref,"in_progress")).toBeNull();
    expect(await read("complaint","KLGCR-CMP-2026-0002","new_complaints")).toMatchObject({current_status:"new",events:[{event:"complaint_submitted",status:null}]});
    const rejected=await read("complaint","KLGCR-CMP-2026-0008","intake_today");
    expect(rejected!.events.map(e=>e.event)).toEqual(["complaint_submitted","complaint_status_changed"]);
    expect(rejected!.events.find(e=>e.event==="complaint_status_changed")!.actor_name).toBeNull();
    const initial=await read("complaint","KLGCR-CMP-2026-0016","intake_today");
    safe(initial);
    expect(initial!.events.find(e=>e.event==="complaint_assigned")).toMatchObject({
      actor_name:"Kevin Lee",assigned_to_name:"Faiz",previous_assignee_name:null});
    // The source is recorded, never disclose a reviewer-contact field.
    expect(await db.query("select has_function_privilege('authenticated','public.utmspace_timeline_staff_name(text,text)','execute') allowed")).toMatchObject({rows:[{allowed:false}]});
    await expect(db.query("select public.utmspace_timeline_staff_name('Kevin Lee','admin')")).rejects.toThrow(/permission denied/);

    const closed=await read("complaint","KLGCR-CMP-2026-0009","intake_today");
    expect(closed!.current_status).toBe("closed");
    const allCompleted=closed!.events.find(e=>e.event==="all_linked_jobs_completed");
    expect(allCompleted).toMatchObject({status:null});
    expect(iso(allCompleted!.timestamp)).toBe(closedMilestone.toISOString());
    for(const ref of ["KLGCR-CMP-2026-0010","KLGCR-CMP-2026-0011","KLGCR-CMP-2026-0012"]) {
      const result=await read("complaint",ref,"intake_today");
      safe(result);
      expect(result!.current_status).toBe("closed");
      expect(result!.events.some(e=>e.event==="all_linked_jobs_completed")).toBe(false);
    }

    const completed=await read("job","KLGCR-JOB-2026-0410","maintenance_jobs");
    safe(completed);
    expect(completed!.current_status).toBe("completed");
    expect(completed!.events.filter(e=>e.event==="job_status_changed").map(e=>({status:e.status,timestamp:iso(e.timestamp)})))
      .toEqual(exactHistory.map(e=>({status:e.status,timestamp:e.timestamp.toISOString()})));
    expect(completed!.events.filter(e=>e.event==="job_started"||e.event==="job_completed")).toEqual([]);
    expect(completed!.events.filter(e=>e.event==="job_transferred")).toHaveLength(1);
    expect(completed!.events.find(e=>e.event==="complaint_reviewed")).toMatchObject({actor_name:"Kevin Lee"});
    expect(completed!.events.find(e=>e.event==="complaint_submitted")).toMatchObject({actor_name:null,assigned_to_name:null});
    expect(completed!.events.find(e=>e.event==="job_assigned")).toMatchObject({actor_name:"Kevin Lee",assigned_to_name:"Faiz",previous_assignee_name:null});
    expect(completed!.events.find(e=>e.event==="job_transferred")).toMatchObject({actor_name:"Kevin Lee",assigned_to_name:"Abdullah",previous_assignee_name:"Faiz"});
    expect(completed!.events.filter(e=>e.event==="job_status_changed").map(e=>e.actor_name)).toEqual(["Faiz","Faiz","Abdullah","Kevin Lee"]);
    expect(completed!.events.filter(e=>e.event.startsWith("appointment_"))).toEqual([]);
    expect(completed!.events.slice(0,3).map(e=>e.event)).toEqual(["complaint_submitted","complaint_reviewed","job_assigned"]);

    const reopened=await read("job","KLGCR-JOB-2026-0412","pending_material");
    expect(reopened!.current_status).toBe("pending_material");
    // A separate job assigned later must not take the prior Admin review as its assigner.
    expect(reopened!.events.find(e=>e.event==="job_assigned")).toMatchObject({actor_name:null,assigned_to_name:"Abdullah"});
    expect(reopened!.events.find(e=>e.event==="appointment_created")).toMatchObject({actor_name:"Kevin Lee",assigned_to_name:null});
    expect(reopened!.events.filter(e=>e.event==="appointment_scheduled").every(e=>e.actor_name===null&&e.assigned_to_name===null)).toBe(true);
    expect(reopened!.events.find(e=>e.event==="appointment_no_show")).toMatchObject({actor_name:"Abdullah"});
    expect(reopened!.events.filter(e=>e.event==="job_status_changed").map(e=>e.status)).toEqual(["in_progress","completed","in_progress","pending_material"]);
    expect(reopened!.events.filter(e=>e.event==="appointment_scheduled")).toHaveLength(2);
    expect(reopened!.events.filter(e=>e.event==="appointment_scheduled").every(e=>e.status===null)).toBe(true);
    expect(reopened!.events.filter(e=>e.event==="appointment_no_show")).toHaveLength(1);
    expect(reopened!.events.find(e=>e.event==="appointment_no_show")!.status).toBe("no_show");
    expect(await read("job","KLGCR-JOB-2026-0412","tenant_not_available")).toEqual(reopened);

    const legacy=await read("job","KLGCR-JOB-2026-0413","maintenance_jobs");
    for(const [event,col] of [["job_assigned","assigned_at"],["job_started","started_at"],["job_monitoring","monitoring_started_at"],["job_completed","completed_at"]] as const) {
      expect(iso(legacy!.events.find(e=>e.event===event)!.timestamp)).toBe(fallbackTimes[col].toISOString());
      expect(legacy!.events.find(e=>e.event===event)!.actor_name).toBeNull();
    }
    const assigned=await read("job","KLGCR-JOB-2026-0414","maintenance_jobs");
    expect(assigned!.events.some(e=>e.event==="job_started"||e.event==="job_completed"||e.event==="appointment_no_show")).toBe(false);
    expect(assigned!.events.filter(e=>e.event.startsWith("appointment_")).map(e=>[e.event,e.status])).toEqual([
      ["appointment_cancelled_schedule",null],["appointment_rescheduled_schedule",null],["appointment_scheduled",null],
    ]);
    expect((await read("job","KLGCR-JOB-2026-0415","under_monitoring"))!.events.filter(e=>e.status==="under_monitoring").map(e=>e.event))
      .toEqual(["job_status_changed","job_status_updated"]);
    const monitoring=await read("job","KLGCR-JOB-2026-0415","under_monitoring");
    expect(monitoring!.events.find(e=>e.event==="job_status_updated")!.actor_name).toBeNull();

    // Cross-parent / block appointments, C/D and unknown/duplicate identities fail closed.
    const mismatched=await read("job","KLGCR-JOB-2026-0416","in_progress");
    expect(mismatched).toBeNull();
    for(const ref of ["KLGCR-JOB-2026-0417","KLGCR-JOB-2026-0418","KLGCR-JOB-2026-0419","KLGCR-JOB-2026-9999"])
      expect(await read("job",ref,"maintenance_jobs")).toBeNull();
    expect(await read("job","KLGCR-JOB-2026-0419","in_progress")).not.toBeNull();
    expect(await read("complaint","KLGCR-CMP-2026-0004","new_complaints")).toBeNull();
    expect(await read("complaint","KLGCR-CMP-2026-0005","intake_today")).toBeNull();
    expect(await read("job","KLGCR-JOB-2026-0410","pending_material")).toBeNull();
    expect(await read("complaint","KLGCR-CMP-2026-0003","new_complaints")).toBeNull();
    await expect(read("job","KLGCR-CMP-2026-0002","maintenance_jobs")).rejects.toThrow(/Invalid UTMSPACE/);
    await expect(read("job","KLGCR-JOB-2026-0410","new_complaints")).rejects.toThrow(/Invalid UTMSPACE/);
    await expect(read("complaint","PRIVATE_REF","new_complaints")).rejects.toThrow(/Invalid UTMSPACE/);
    await expect(db.query("select * from complaint_activity")).rejects.toThrow(/permission denied/);
    await expect(db.query("select * from job_status_history")).rejects.toThrow(/permission denied/);
    await expect(db.query("select * from job_assignment_history")).rejects.toThrow(/permission denied/);
    await db.exec(`reset role;
      update maintenance_jobs set status='kiv' where id=2;
      insert into job_status_history values(90,2,'pending_material','kiv','PRIVATE_NOTE',2,now());
      set role authenticated;set test.viewer='active'`);
    const held = await read("job","KLGCR-JOB-2026-0412","maintenance_jobs");
    expect(held).toMatchObject({current_status:"kiv"});
    expect(held!.events).toEqual(expect.arrayContaining([expect.objectContaining({event:"job_status_changed",status:"kiv"})]));
    expect(JSON.stringify(held)).not.toContain("PRIVATE_NOTE");
    expect(await read("job","KLGCR-JOB-2026-0412","pending_material")).toBeNull();
    for(const state of ["inactive","deleted","legacy","admin"]) {
      await db.exec(`set test.viewer='${state}'`);
      await expect(read("job","KLGCR-JOB-2026-0410","maintenance_jobs")).rejects.toThrow(/viewer access required/);
    }
    await db.exec("reset role;set role anon");
    await expect(read("job","KLGCR-JOB-2026-0410","maintenance_jobs")).rejects.toThrow(/permission denied/);
    await db.exec("reset role;set role service_role");
    await expect(read("job","KLGCR-JOB-2026-0410","maintenance_jobs")).rejects.toThrow(/permission denied/);
    await db.exec(`reset role;
      insert into maintenance_jobs(id,job_no,complaint_id,block_id,status) values(20,'KLGCR-JOB-2026-0410',4,3,'completed');
      update complaints set status='assigned' where id=2;
      update maintenance_jobs set status='completed',completed_at=now() where id=2;
      set role authenticated;set test.viewer='active'`);
    expect(await read("job","KLGCR-JOB-2026-0410","maintenance_jobs")).toBeNull();
    expect(await read("complaint","KLGCR-CMP-2026-0002","new_complaints")).toBeNull();
    expect(await read("job","KLGCR-JOB-2026-0412","pending_material")).toBeNull();
    expect((await read("job","KLGCR-JOB-2026-0412","completed_today"))!.current_status).toBe("completed");
  } finally {await db.close();}
},120000);
