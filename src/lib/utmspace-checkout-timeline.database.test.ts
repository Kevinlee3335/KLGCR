// @vitest-environment node
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {expect,it} from "vitest";
import {checkoutResponsibilityFixture} from "@/test/checkout-responsibility-fixture";
import {checkedUtmspaceCheckoutTimeline,type UtmspaceCheckoutTimeline} from "./utmspace-checkout-timeline";

const migration=(name:string)=>readFileSync(`supabase/migrations/${name}.sql`,"utf8");
const uid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const room=(n:number)=>`10000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const ref=(n:number)=>`KLGCR-COR-${String(n).padStart(8,"0")}`;
const install=[
  "20261123081202_checkout_batches_reports",
  "20261130074555_checkout_cleaning_only_routing",
  "20261201041750_checkout_cleaning_only_eleven_categories",
  "20261201044444_checkout_furniture_responsibility_scope",
  "20261201044808_checkout_responsibility_workflow_scope",
  "20261201163000_checkout_cleaner_handover_gate",
  "20261203044313_checkout_cobwebs_and_confirmed_translations",
  "20261203050348_checkout_statistics_materialized_rows",
  "20261203051333_checkout_statistics_materialized_aggregates",
];
it("projects scoped timeline and all defect register rows, preserves actual status/evidence and rejects other roles",async()=>{
  const db=new PGlite();
  try {
    await db.exec(checkoutResponsibilityFixture);
    await db.exec("create role service_role bypassrls; set time zone 'UTC';");
    for(const name of install) await db.exec(migration(name));
    const views=migration("20261215070002_utmspace_operational_views");
    await db.exec(views.slice(views.indexOf("create function public.utmspace_room_number"),views.indexOf("create function public.utmspace_operational_metrics")));
    await db.exec(`
      set app.uid='${uid(1)}';
      create table app_notifications(recipient_id uuid,type text,title text,entity_id uuid,created_at timestamptz);
      insert into profiles(id,full_name,role,username,is_active,deleted_at) values
       ('${uid(11)}','UTMSPACE01','utmspace_viewer','utmspace01',true,null),
       ('${uid(12)}','UTMSPACE02','utmspace_viewer','utmspace02',true,null),
       ('${uid(13)}','Disabled','utmspace_viewer','disabled',false,null),
       ('${uid(14)}','Deleted','utmspace_viewer','deleted',true,now()),
       ('${uid(15)}','Old summary','checkout_viewer','utmspace',true,null);
      create function public.is_utmspace_viewer() returns boolean language sql stable security definer set search_path='' as $$
        select exists (select 1 from public.profiles where id=auth.uid() and role='utmspace_viewer' and is_active and deleted_at is null)
      $$;
      insert into checkout_rooms(id,reference_no,block_id,room_no,status,utmspace_defects,assigned_to,cleaner_id,created_at,ready_at,deleted_at) values
       ('${room(1)}','${ref(1)}',1,'A101','ready_for_occupancy','Private description','${uid(5)}','${uid(3)}','2026-12-01 10:00+08','2026-12-03 10:00+08',null),
       ('${room(2)}','${ref(2)}',2,'B202','cleaning','No repair',null,'${uid(3)}','2026-12-01 10:00+08',null,null),
       ('${room(3)}','${ref(3)}',1,'A103','second_inspection','No repair',null,null,'2026-12-01 10:00+08',null,null),
       ('${room(4)}','${ref(4)}',3,'C301','rectification','Private CD',null,null,'2026-12-01 10:00+08',null,null),
       ('${room(5)}','${ref(5)}',4,'D301','cleaning','Private CD',null,'${uid(3)}','2026-12-01 10:00+08',null,null),
       ('${room(6)}','${ref(6)}',1,'A301','second_inspection','Archived private',null,null,'2026-12-01 10:00+08',null,null),
       ('${room(7)}','${ref(7)}',2,'B301','rectification','Deleted private',null,null,'2026-12-01 10:00+08',null,now()),
       ('${room(8)}','${ref(8)}',1,'A305','rectification','Repair','${uid(5)}',null,'2026-12-01 10:00+08',null,null),
       ('${room(9)}','${ref(9)}',1,'A306','ready_for_occupancy','No date',null,'${uid(3)}','2026-12-01 10:00+08',null,null);
      alter table checkout_rooms disable trigger guard_checkout_batch;
      update checkout_rooms set batch_archived_at=now() where id='${room(6)}';
      alter table checkout_rooms enable trigger guard_checkout_batch;
      insert into checkout_defects(checkout_room_id,description,status,rectified_at,rectified_by) values
       ('${room(1)}','Sink leaking','rectified','2026-12-02 11:00+08','${uid(5)}'),
       ('${room(1)}','Wall damp','rectified','2026-12-02 11:00+08','${uid(5)}'),
       ('${room(1)}','Private person at private@example.test phone 0123456789','rectified','2026-12-02 11:00+08','${uid(5)}'),
       ('${room(1)}','Floor dirty','open',null,null),
       ('${room(1)}','No Defect','open',null,null),
       ('${room(2)}','Floor dirty','open',null,null),
       ('${room(2)}','Curtain dirty','rectified',null,'${uid(3)}'),
       ('${room(4)}','Window broken','open',null,null),
       ('${room(5)}','Door broken','open',null,null),
       ('${room(6)}','Window broken','open',null,null),
       ('${room(7)}','Power Socket broken','open',null,null),
       ('${room(8)}','Sink leaking','open',null,null),
       ('${room(8)}','Ceiling moldy','open',null,null);
      -- Actual A101 wardrobe ownership from the approved catalogue. Editable
      -- metadata title and original action are intentionally malicious.
      insert into checkout_defects(checkout_room_id,description,source,status,utmspace_pdf_source)
      values ('${room(1)}','Wardrobe moldy','utmspace','open','{"originalItem":"Almari","title":"Private person at private@example.test","originalAction":"Do not disclose","sourceId":"DF-2026-99999"}');
      update checkout_defects set utmspace_pdf_source='{"title":"Private person at private@example.test","sourceId":"DF-2026-99999","originalFinding":"Private original source"}'
      where checkout_room_id='${room(1)}' and description='Sink leaking';
      insert into checkout_paint_tasks(checkout_room_id,status,worker_name,created_by,created_at,completed_at) values
       ('${room(1)}','completed','Private worker','${uid(2)}','2026-12-02 10:00+08','2026-12-02 13:00+08');
      insert into material_requests(checkout_room_id,status) values ('${room(8)}','pending');
      insert into checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status,created_at) values
       ('${room(1)}','${uid(1)}','record_created','Private notes',null,'second_inspection','2026-12-01 10:00+08'),
       ('${room(1)}','${uid(1)}','inspection_completed','Private notes','second_inspection','rectification','2026-12-02 09:00+08'),
       ('${room(1)}','${uid(5)}','rectification_completed','Private notes','rectification','verification','2026-12-02 11:00+08'),
       ('${room(1)}','${uid(2)}','painting_completed','Painting completed by General Worker: GW',null,null,'2026-12-02 13:00:00.4+08'),
       ('${room(1)}','${uid(1)}','bulk_assigned','cleaner assigned to ${uid(3)}','verification','cleaning','2026-12-02 15:00+08'),
       ('${room(1)}','${uid(3)}','cleaning_completed','Private notes','cleaning','ready_for_occupancy','2026-12-03 10:00:00.4+08'),
       ('${room(1)}','${uid(1)}','internal_private_action','Sensitive action text',null,null,'2026-12-03 11:00+08'),
       ('${room(2)}','${uid(3)}','cleaning_completed','Private notes','cleaning','ready_for_occupancy','2026-12-02 10:00+08'),
       ('${room(2)}','${uid(1)}','super_admin_cleaning_reopened','Private notes','ready_for_occupancy','cleaning','2026-12-02 11:00+08'),
       ('${room(8)}','${uid(2)}','bulk_assigned','maintenance assigned to 5ef5b933-d80a-46c5-b91b-50e13fae78fe','second_inspection','rectification','2026-12-02 08:00+08'),
       ('${room(8)}','${uid(1)}','task_transferred','Abdullah → General Worker. Reason: Private reason 0123456789','rectification','rectification','2026-12-02 09:00+08'),
       ('${room(8)}','${uid(2)}','maintenance_assigned','Private notes','second_inspection','rectification','2026-12-02 10:00+08'),
       ('${room(8)}','${uid(1)}','task_transferred','General Worker → private@example.test. Reason: Private reason','rectification','rectification','2026-12-02 11:00+08'),
       ('${room(8)}','${uid(7)}','rectification_progress','Private notes','rectification','rectification','2026-12-02 12:00+08'),
       ('${room(8)}','${uid(1)}','cleaner_task_transferred','Cleaner → Other Cleaner. Reason: Private reason','cleaning','cleaning','2026-12-02 13:00+08');
      -- Exact same-room notification identifies actual first assignment target
      -- (not today's assigned_to); silence for ambiguous or wrong-room matches.
      insert into app_notifications(recipient_id,type,title,entity_id,created_at) values
       ('5ef5b933-d80a-46c5-b91b-50e13fae78fe','checkout_assigned','New check-out room for rectification','${room(1)}','2026-12-02 09:00:00.2+08'),
       ('${uid(5)}','checkout_assigned','New check-out room for rectification','${room(2)}','2026-12-02 09:00:00.2+08'),
       ('${uid(5)}','checkout_assigned','New check-out room for rectification','${room(8)}','2026-12-02 10:00:00.2+08'),
       ('5ef5b933-d80a-46c5-b91b-50e13fae78fe','checkout_assigned','New check-out room for rectification','${room(8)}','2026-12-02 10:00:00.3+08');
      grant usage on schema public,auth to authenticated;
      grant select on all tables in schema public to authenticated;
    `);
    await db.exec(migration("20261215070003_utmspace_checkout_snapshot"));
    await db.exec(migration("20261215090001_utmspace_checkout_timeline"));
    await db.exec(migration("20261215090003_utmspace_checkout_defect_register"));
    await db.exec(migration("20261216035001_utmspace_timeline_staff_name"));
    await db.exec(migration("20261216035003_utmspace_checkout_timeline_staff"));
    await db.exec("alter table public.checkout_rooms add column reinspection_started_at timestamptz, add column prior_ready_at timestamptz");
    await db.exec(migration("20261216045942_checkout_pm_reinspection_projections"));

    async function timeline(n:number) {
      const {result}=(await db.query<{result:UtmspaceCheckoutTimeline|null}>("select utmspace_checkout_timeline($1) result",[ref(n)])).rows[0];
      return result;
    }
    // All 73 distinct currently-live A/B descriptions, reviewed as operational
    // vocabulary on 15 Dec 2026: no live identities, raw metadata or records.
    const reviewedDescriptions=["Bed dirty","Cobwebs on ceiling","Curtain dirty","Door dirty","Fan dirty","FAN DIRTY","Floor dirty","FLOOR DIRTY","Floor trap dirty","Room bad smell","Room musty smell","sink dirty","Sink dirty","SINK DIRTY","Table dirty","toilet dirty","Toilet dirty","TOILET DIRTY","Wardrobe dirty","WC DIRTY","1 Chair missing","4 FEET LIGHT BROKEN","Bathroom · Ceiling · Moldy","Bathroom · Wall · Moldy","Bathroom · Water Tap / Sink Tap · Broken","Bathroom · Water Tap / Sink Tap · Leaking","Bookshelf broken","Bookshelf moldy","Ceiling hole","ceiling leaing from lvl 3","ceiling leaking","ceiling moldy","Ceiling moldy","CEILING MOLDY","Damp wall","door lock loose","Door moldy","FAN NOISY","FAN SLOW","light broken","Low water pressure","LOW WATER PRESSURE","mattress dirty","no water supply","NO WATER SUPPLY","Odour & Ventilation","Poor ventilation","Room · Ceiling · Moldy","Room · Lighting · Broken","Room · Wall · Moldy","Room dirty","shower leaking","Shower leaking","SHOWER LEAKING","SINK BROKEN","Sink clogged","SKIM WALL","study light missing","Touch up door paint","wall damp","Wall damp","WALL DAMP","wall moldy","Wall moldy","wall stain","Wall stain","WALL STAIN","Wardrobe moldy","Water leakage leaking","wc cover loose","WINDOW HANDLE BROKEN","MATTRESS kotor","wardrobe moldy"];
    expect(reviewedDescriptions).toHaveLength(73);
    const standardDescriptions=[...reviewedDescriptions,"Room · Ceiling Fan · No Power","Bathroom · Water Tap / Sink Tap · Slow Pressure","Chair · UTMSPACE · Missing · Qty 2","Room Ceiling · Leaking · Qty 1","Divan · KLGCR · Broken · Qty 1; Missing · Qty 2","Chair missing (Qty 1; expected 2, present 1)","Wardrobe surface peeling","Ceiling moldy and paint peeling","Wall still moldy","Toilet light not working","Floor wet / leaking","Ceiling wet"];
    const safe=(await db.query<{title:string}>("select public.utmspace_checkout_defect_title(x) title from unnest($1::text[]) x",[standardDescriptions])).rows.map(r=>r.title);
    expect(safe).toEqual(standardDescriptions);
    const unsafe=["Person private@example.test","Window broken - private person","Sink leaking 0123456789","<script>Window broken</script>","Chair · UTMSPACE · Broken · Qty 1: private person","Door broken\nprivate note","https://example.test","B123 A private finding","12345678","Room · Wall · Broken · Private notes"];
    expect((await db.query<{title:string}>("select public.utmspace_checkout_defect_title(x) title from unnest($1::text[]) x",[unsafe])).rows.map(r=>r.title)).toEqual(unsafe.map(()=>"Defect title withheld"));
    await db.exec(`set app.uid='${uid(11)}';set role authenticated`);
    const ready=await timeline(1);
    expect(ready).toMatchObject({reference:ref(1),block:"A",room:"A101",current_status:"ready_for_occupancy",repair_count:3,remaining_count:0,maintenance_status:"Completed",cleaning_status:"Completed",painting_status:"completed",ready:true});
    expect(checkedUtmspaceCheckoutTimeline(ready,ref(1))).toEqual(ready);
    expect(ready?.events.map(e=>e.label)).toEqual([
      "Check-out record created","Inspection completed","Maintenance assigned","Painting assigned","Repair work completed","Painting completed","Cleaner assigned","Ready for Occupancy","Cleaning completed",
    ]);
    expect(ready?.events.filter(e=>e.label==="Ready for Occupancy")).toHaveLength(1);
    expect(ready?.events).toEqual(expect.arrayContaining([
      expect.objectContaining({label:"Check-out record created",actor_name:"Kevin"}),
      expect.objectContaining({label:"Inspection completed",actor_name:"Kevin",assigned_to_name:null}),
      expect.objectContaining({label:"Maintenance assigned",actor_name:"Kevin",assigned_to_name:"Abdullah"}),
      expect.objectContaining({label:"Painting assigned",actor_name:"Fikri",assigned_to_name:null}),
      expect.objectContaining({label:"Painting completed",actor_name:"Fikri",performed_by_name:"GW"}),
      expect.objectContaining({label:"Repair work completed",actor_name:"General Worker"}),
      expect.objectContaining({label:"Cleaner assigned",actor_name:"Kevin",assigned_to_name:"Cleaner"}),
      expect.objectContaining({label:"Cleaning completed",actor_name:"Cleaner"}),
      expect.objectContaining({label:"Ready for Occupancy",actor_name:"Cleaner"}),
    ]));
    expect(ready?.events.find(e=>e.label==="Painting completed")?.at).toEqual("2026-12-02T05:00:00+00:00");
    expect(JSON.stringify(ready)).not.toMatch(/Private|Sensitive|private@example|0123456789|DF-2026-99999|00000000-0000|10000000-0000/);
    expect(ready?.defects).toHaveLength(6);
    expect(ready?.defects).toEqual(expect.arrayContaining([
      {description:"Sink leaking",work_scope:"maintenance",status:"completed",completed_at:"2026-12-02T03:00:00+00:00",completion_basis:"defect_record"},
      {description:"Wall damp",work_scope:"painting",status:"completed",completed_at:"2026-12-02T03:00:00+00:00",completion_basis:"defect_record"},
      {description:"Defect title withheld",work_scope:"maintenance",status:"completed",completed_at:"2026-12-02T03:00:00+00:00",completion_basis:"defect_record"},
      {description:"Floor dirty",work_scope:"housekeeping",status:"completed",completed_at:null,completion_basis:"room_cleaning"},
      {description:"Wardrobe moldy",work_scope:"utmspace_reference",status:"reference_only",completed_at:null,completion_basis:null},
      {description:"No Defect",work_scope:"none",status:"not_required",completed_at:null,completion_basis:null},
    ]));
    await expect(db.query("select public.utmspace_checkout_defect_title('Floor dirty')")).rejects.toThrow(/permission denied/i);
    await expect(db.query("select public.utmspace_timeline_staff_name('Kevin','admin')")).rejects.toThrow(/permission denied/i);
    const pending=await timeline(8);
    expect(pending?.events).toEqual(expect.arrayContaining([
      expect.objectContaining({label:"Maintenance assigned",actor_name:"Fikri",assigned_to_name:"Abdullah"}),
      expect.objectContaining({label:"Maintenance reassigned",actor_name:"Kevin",previous_assignee_name:"Abdullah",assigned_to_name:"General Worker"}),
      expect.objectContaining({label:"Maintenance assigned",actor_name:"Fikri",assigned_to_name:null}),
      expect.objectContaining({label:"Maintenance reassigned",actor_name:"Kevin",previous_assignee_name:null,assigned_to_name:null}),
      expect.objectContaining({label:"Repair progress recorded",actor_name:null}),
      expect.objectContaining({label:"Cleaner reassigned",actor_name:"Kevin",previous_assignee_name:"Cleaner",assigned_to_name:"Other Cleaner"}),
    ]));
    expect(JSON.stringify(pending)).not.toMatch(/Private|private@example|0123456789|00000000-0000|10000000-0000|5ef5b933/);
    const reopened=await timeline(2);
    expect(reopened).toMatchObject({current_status:"cleaning",ready:false,ready_at:null,cleaning_status:"In Progress"});
    expect(reopened?.events.map(e=>e.label)).toEqual(["Check-out record created","Cleaning completed","Ready for Occupancy","Cleaning reopened"]);
    expect(reopened?.defects).toEqual(expect.arrayContaining([
      {description:"Floor dirty",work_scope:"housekeeping",status:"pending",completed_at:null,completion_basis:null},
      {description:"Curtain dirty",work_scope:"housekeeping",status:"completed",completed_at:null,completion_basis:"defect_record"}
    ]));
    const noRepair=await timeline(3);
    expect(noRepair).toMatchObject({maintenance_status:"No repair defects recorded",repair_count:0,remaining_count:0,ready:false});
    expect(noRepair?.events.map(e=>e.label)).toEqual(["Check-out record created"]);
    expect(noRepair?.defects).toEqual([]);
    for(const n of [4,5,6,7,999]) expect(await timeline(n)).toBeNull();
    expect(await timeline(8)).toMatchObject({current_status:"pending_material",maintenance_status:"Pending Material",repair_count:2,remaining_count:2});
    expect((await timeline(8))?.defects).toEqual(expect.arrayContaining([
      {description:"Sink leaking",work_scope:"maintenance",status:"pending",completed_at:null,completion_basis:null},
      {description:"Ceiling moldy",work_scope:"painting",status:"pending",completed_at:null,completion_basis:null}
    ]));
    expect(await timeline(9)).toMatchObject({ready:true,ready_at:null,events:[{label:"Check-out record created",at:"2026-12-01T02:00:00+00:00"},{label:"Ready for Occupancy",at:null}]});
    await expect(db.query("select utmspace_checkout_timeline('A101')")).rejects.toThrow(/Invalid UTMSPACE check-out reference/);
    await db.exec(`reset role;set app.uid='${uid(12)}';set role authenticated`);
    expect(await timeline(1)).toEqual(ready);
    for(const actor of [1,3,5,7,13,14,15]) {
      await db.exec(`reset role;set app.uid='${uid(actor)}';set role authenticated`);
      await expect(timeline(1)).rejects.toThrow(/UTMSPACE viewer access required/);
    }
    for(const role of ["anon","service_role"]) {
      await db.exec(`reset role;set role ${role}`);
      await expect(timeline(1)).rejects.toThrow(/permission denied/i);
    }
    // Latest actual repairs are reported even after an older completion and reopen.
    await db.exec(`reset role;set app.uid='${uid(1)}';
      update checkout_defects set rectified_at='2026-12-04 12:00+08' where checkout_room_id='${room(1)}' and status='rectified';
      set app.uid='${uid(11)}';set role authenticated`);
    expect((await timeline(1))?.events.filter(e=>e.label==="Repair work completed").map(e=>[e.at,e.actor_name])).toEqual([
      ["2026-12-02T03:00:00+00:00","General Worker"],["2026-12-04T04:00:00+00:00","General Worker"]
    ]);
    // Open a new round in the same record, mirroring the atomic PM import:
    // completed repairs, cleaning and painting remain prior history, not active work.
    await db.exec(`reset role;set app.uid='${uid(1)}';
      update checkout_defects set created_at='2026-12-01 10:00+08' where checkout_room_id='${room(1)}';
      update checkout_rooms set reinspection_started_at='2026-12-16 12:00+08',prior_ready_at=ready_at,ready_at=null,
        status='second_inspection',assigned_to=null,cleaner_id=null where id='${room(1)}';
      insert into checkout_defects(checkout_room_id,description,status,created_at) values
        ('${room(1)}','Ceiling moldy','open','2026-12-16 12:00+08'),
        ('${room(1)}','Toilet dirty','open','2026-12-16 12:00+08');
      insert into checkout_history(checkout_room_id,actor_id,action,from_status,to_status,created_at)
      values ('${room(1)}','${uid(1)}','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','2026-12-16 12:00+08');
      create trigger test_round_paint_guard before update on public.checkout_paint_tasks for each row execute function public.validate_checkout_paint_task();
    `);
    await expect(db.query("update checkout_paint_tasks set status='assigned' where checkout_room_id=$1",[room(1)])).rejects.toThrow(/Previous inspection painting tasks/);
    const beforePaint=(await db.query("select status,completed_at from checkout_paint_tasks where checkout_room_id=$1",[room(1)])).rows;
    expect(beforePaint).toHaveLength(1); expect(beforePaint[0]).toMatchObject({status:"completed"});
    const roundProgress=(await db.query("select defect_count,remaining_count,painting_status,can_assign_maintenance,can_assign_cleaner,can_assign_painting from public.checkout_room_progress where id=$1",[room(1)])).rows[0];
    expect(roundProgress).toMatchObject({defect_count:1,remaining_count:1,painting_status:null,can_assign_maintenance:true,can_assign_cleaner:false,can_assign_painting:true});
    const nowReport=(await db.query<{result:{rooms:{reference_no:string;repair_percent:number;maintenance_status:string}[]}}>("select checkout_status_report('2026-12-16','AB') result")).rows[0].result;
    expect(nowReport.rooms.find(r=>r.reference_no===ref(1))).toMatchObject({repair_percent:0,maintenance_status:"Awaiting inspection"});
    await db.exec(`set app.uid='${uid(11)}';set role authenticated`);
    const newRound=await timeline(1);
    expect(newRound).toMatchObject({repair_count:1,remaining_count:1,painting_status:null,ready:false,ready_at:null});
    expect(newRound?.events).toEqual(expect.arrayContaining([expect.objectContaining({label:"PM reinspection imported",actor_name:"Kevin"}),expect.objectContaining({label:"Ready for Occupancy"}),expect.objectContaining({label:"Painting completed"})]));
    expect(newRound?.defects).toEqual(expect.arrayContaining([
      expect.objectContaining({description:"Floor dirty",status:"completed",current_round:false,completion_basis:"prior_room_cleaning",completed_at:null}),
      expect.objectContaining({description:"Sink leaking",status:"completed",current_round:false}),
      expect.objectContaining({description:"Ceiling moldy",status:"pending",current_round:true}),
      expect.objectContaining({description:"Toilet dirty",status:"pending",current_round:true})
    ]));
    expect(newRound?.events.filter(e=>e.label==="Ready for Occupancy")).toHaveLength(1);
    expect(checkedUtmspaceCheckoutTimeline(newRound,ref(1))).toEqual(newRound);
    expect(JSON.stringify(newRound)).not.toMatch(/Private|private@example|0123456789|00000000-0000|10000000-0000/);
    // A future cleaning-only PM report in a previously repaired room remains directly assignable.
    await db.exec(`reset role;set app.uid='${uid(1)}';
      update checkout_defects set status='rectified' where checkout_room_id='${room(1)}' and description='Ceiling moldy';
      update checkout_rooms set status='ready_for_occupancy',ready_at='2026-12-17 10:00+08' where id='${room(1)}';
      update checkout_rooms set reinspection_started_at='2026-12-18 10:00+08',prior_ready_at=ready_at,ready_at=null,status='second_inspection' where id='${room(1)}';
      insert into checkout_defects(checkout_room_id,description,status,created_at) values ('${room(1)}','Fan dirty','open','2026-12-18 10:00+08');
      insert into checkout_history(checkout_room_id,actor_id,action,from_status,to_status,created_at)
      values ('${room(1)}','${uid(1)}','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','2026-12-18 10:00+08');
      set app.uid='${uid(11)}';set role authenticated
    `);
    const futureRound=await timeline(1);
    expect(futureRound?.events.filter(e=>e.label==="Ready for Occupancy")).toEqual([
      expect.objectContaining({at:"2026-12-03T02:00:00.4+00:00",actor_name:"Cleaner"}),
      expect.objectContaining({at:"2026-12-17T02:00:00+00:00",actor_name:null})
    ]);
    expect(checkedUtmspaceCheckoutTimeline(futureRound,ref(1))).toEqual(futureRound);
    await db.exec(`reset role;set app.uid='${uid(1)}'`);
    expect((await db.query("select defect_count,remaining_count,can_assign_maintenance,can_assign_cleaner from public.checkout_room_progress where id=$1",[room(1)])).rows[0]).toEqual({defect_count:0,remaining_count:0,can_assign_maintenance:false,can_assign_cleaner:true});
    await expect(db.query("select bulk_assign_checkout_rooms(array[$1::uuid],$2::uuid,'maintenance')",[room(1),uid(5)])).rejects.toThrow(/no longer awaiting maintenance/);
    expect((await db.query("select bulk_assign_checkout_rooms(array[$1::uuid],$2::uuid,'cleaner') n",[room(1),uid(3)])).rows[0]).toEqual({n:1});
    expect((await db.query("select status from checkout_rooms where id=$1",[room(1)])).rows[0]).toEqual({status:"cleaning"});

  } finally { await db.close(); }
},180_000);


it("records A706 Ready without falsely completing the skipped cleaner finding, including future rounds",async()=>{
  const db=new PGlite();
  const a706="a9920ef3-9477-414c-b59b-bb3df0628475";
  const a706Ref="KLGCR-COR-A6DA7C28";
  const skipped="464ef5a7-8cca-4609-8c1f-195915c0e8d9";
  const note="The second inspection report was received on 16 December 2026. On 17 December 2026, UTMSPACE had already placed a tenant in Room A706 when the cleaner attended. The cleaner could not enter the occupied room to address the reported musty smell. No further room entry or odour treatment was carried out. Room status was administratively set to Ready for Occupancy because it was already occupied; cleaning was not performed.";
  try{
    await db.exec(checkoutResponsibilityFixture);
    await db.exec("create role service_role bypassrls; set time zone 'UTC';");
    for(const name of install) await db.exec(migration(name));
    const views=migration("20261215070002_utmspace_operational_views");
    await db.exec(views.slice(views.indexOf("create function public.utmspace_room_number"),views.indexOf("create function public.utmspace_operational_metrics")));
    await db.exec(`
      set app.uid='${uid(1)}';
      create table app_notifications(recipient_id uuid,type text,title text,entity_id uuid,created_at timestamptz);
      insert into profiles(id,full_name,role,username,is_active) values ('${uid(11)}','UTMSPACE01','utmspace_viewer','utmspace01',true);
      create function public.is_utmspace_viewer() returns boolean language sql stable security definer set search_path='' as $$
        select exists (select 1 from public.profiles where id=auth.uid() and role='utmspace_viewer' and is_active and deleted_at is null)
      $$;
      grant usage on schema public,auth to authenticated;
      grant select,update on all tables in schema public to authenticated;
      alter table checkout_defects add column utmspace_source_id text, add column utmspace_source_key text;
    `);
    for(const name of ["20261215070003_utmspace_checkout_snapshot","20261215090001_utmspace_checkout_timeline","20261215090003_utmspace_checkout_defect_register","20261216035001_utmspace_timeline_staff_name","20261216035003_utmspace_checkout_timeline_staff"]) await db.exec(migration(name));
    await db.exec("alter table public.checkout_rooms add column reinspection_started_at timestamptz, add column prior_ready_at timestamptz");
    await db.exec(migration("20261216045942_checkout_pm_reinspection_projections"));
    await db.exec(migration("20261217033123_checkout_confirmed_pending_pm_findings"));
    await db.exec(`
      insert into checkout_rooms(id,reference_no,block_id,room_no,status,utmspace_defects,inspection_notes,cleaner_id,created_at,ready_at,reinspection_started_at,prior_ready_at) values
        ('${a706}','${a706Ref}',1,'A706','cleaning','Room still smells musty','Private admin details','${uid(3)}',now()-interval '3 days',null,now()-interval '1 day',now()-interval '2 days'),
        ('${room(1)}','${ref(1)}',1,'A101','ready_for_occupancy','Floor dirty',null,'${uid(3)}',now()-interval '3 days',now()-interval '2 days',null,null);
      insert into checkout_defects(checkout_room_id,description,source,status,created_at) values
        ('${a706}','Floor dirty','utmspace','open',now()-interval '3 days'),
        ('${room(1)}','Floor dirty','utmspace','open',now()-interval '3 days');
      insert into checkout_defects(id,checkout_room_id,description,source,status,created_at,utmspace_source_id,utmspace_source_key,utmspace_pdf_source)
      values ('${skipped}','${a706}','Room still smells musty','utmspace','open',now()-interval '1 day'+interval '1 hour','PM-2026-0436-ITEM-4','A:A706:PM-2026-0436-ITEM-4','{"originalItem":"Bau Pengudaraan","sourceId":"PM-2026-0436-ITEM-4","inspectionId":"PM-2026-0436","reportedDate":"2026-12-15","sourceStatus":"Not OK","pmSourceResponsibility":"K-Hotel","originalFinding":"masih hapak"}');
      update checkout_defects set utmspace_pdf_source=utmspace_pdf_source||'{"cleanerHandover":{"decision":"kevin-2026-12-17-a706-odour-cleaning","approvedBy":"Kevin","confirmedDate":"2026-12-17"}}'::jsonb where id='${skipped}';
    `);
    type ReportRoom={reference_no:string};
    type ExceptionReport={ready:number;cleaner_completed:number;cleaner_today:number;rooms:ReportRoom[]};
    type ExceptionTimeline={ready:boolean;occupancy_exception?:string;events:{label:string}[];defects:unknown[]};
    type ExceptionSnapshot={report:{rooms:ReportRoom[]};progress:ReportRoom[]};
    const report=async()=>(await db.query<{result:ExceptionReport}>("select checkout_status_report((now() at time zone 'Asia/Kuala_Lumpur')::date,'AB') result")).rows[0].result;
    const oldReport=await report();
    await db.exec(migration("20261217074000_checkout_a706_occupancy_exception"));
    // Schema install alone does not change data or existing room JSON.
    expect(await report()).toEqual(oldReport);
    await expect(db.query("update checkout_rooms set occupancy_exception=$1 where id=$2",[note,room(1)])).rejects.toThrow();
    await expect(db.query("update checkout_rooms set status='ready_for_occupancy',ready_at=now(),occupancy_exception=$1 where id=$2",[note,a706])).rejects.toThrow(/exact skipped finding/);
    await db.exec(`set app.uid='${uid(2)}';`);
    await expect(db.query("update checkout_defects set utmspace_pdf_source=utmspace_pdf_source||'{\"occupancyException\":true}'::jsonb where id=$1",[skipped])).rejects.toThrow(/Super Admin/);
    await db.exec(`set app.uid='${uid(1)}';`);
    await db.query("update checkout_defects set utmspace_pdf_source=utmspace_pdf_source||'{\"occupancyException\":true}'::jsonb where id=$1",[skipped]);
    await db.query("update checkout_rooms set status='ready_for_occupancy',ready_at=now(),occupancy_exception=$1 where id=$2",[note,a706]);
    await db.query("insert into checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status,created_at) select id,$1,'occupancy_exception_ready','Private operational history','cleaning','ready_for_occupancy',ready_at from checkout_rooms where id=$2",[uid(1),a706]);
    const current=await report();
    expect(current).toMatchObject({ready:oldReport.ready+1,cleaner_completed:oldReport.cleaner_completed,cleaner_today:oldReport.cleaner_today,cleaner_not_performed:1});
    expect(current.rooms.find(r=>r.reference_no===a706Ref)).toMatchObject({status:"ready_for_occupancy",cleaner_status:"Not performed — already occupied",cleaned_at:null,occupancy_exception:note});
    expect(current.rooms.find(r=>r.reference_no===ref(1))).toEqual(oldReport.rooms.find(r=>r.reference_no===ref(1)));
    expect((await db.query<{result:string}>("select checkout_report_text((now() at time zone 'Asia/Kuala_Lumpur')::date,'AB') result")).rows[0].result).toContain(note);
    const progress=(await db.query("select status,progress_status,occupancy_exception,can_assign_cleaner from checkout_room_progress where id=$1",[a706])).rows[0];
    expect(progress).toEqual({status:"ready_for_occupancy",progress_status:"ready_for_occupancy",occupancy_exception:note,can_assign_cleaner:false});
    await expect(db.query("update checkout_defects set status='rectified' where id=$1",[skipped])).rejects.toThrow(/historical skipped finding/);
    await expect(db.query("update checkout_defects set utmspace_pdf_source=utmspace_pdf_source-'occupancyException' where id=$1",[skipped])).rejects.toThrow(/must be retained/);
    await db.exec(`set app.uid='${uid(11)}';set role authenticated;`);
    const timeline=async()=>(await db.query<{result:ExceptionTimeline}>("select utmspace_checkout_timeline($1) result",[a706Ref])).rows[0].result;
    const snapshot=async()=>(await db.query<{result:ExceptionSnapshot}>("select utmspace_checkout_snapshot() result")).rows[0].result;
    const t=await timeline();
    expect(t).toMatchObject({ready:true,current_status:"ready_for_occupancy",cleaning_status:"Not performed — already occupied",occupancy_exception:note});
    expect(t.events).toContainEqual(expect.objectContaining({label:"Ready — already occupied; cleaning not performed"}));
    expect(t.events.filter(e=>e.label==="Cleaning completed")).toHaveLength(0);
    expect(t.defects).toContainEqual(expect.objectContaining({description:"Floor dirty",status:"completed",current_round:false,completion_basis:"prior_room_cleaning"}));
    expect(t.defects).toContainEqual(expect.objectContaining({description:"Room still smells musty",status:"pending",current_round:true,completion_basis:null,completed_at:null,occupancy_exception:true}));
    expect(JSON.stringify(t)).not.toMatch(/Private admin details|Private operational history|a9920ef3|464ef5a7/);
    expect((await snapshot()).report.rooms.find(r=>r.reference_no===a706Ref)).toMatchObject({cleaner_status:"Not performed — already occupied",occupancy_exception:note});
    expect((await snapshot()).progress.find(r=>r.reference_no===a706Ref)).toMatchObject({status:"ready_for_occupancy",occupancy_exception:note});
    // Reinspection uses saved Ready time for the next round, but must never
    // infer that skipped historical work was physically cleaned.
    await db.exec(`reset role;set app.uid='${uid(1)}';
      update checkout_rooms set status='second_inspection',prior_ready_at=ready_at,ready_at=null,reinspection_started_at=now()+interval '1 hour',cleaner_id=null where id='${a706}';
      insert into checkout_defects(checkout_room_id,description,source,status,created_at) values ('${a706}','Fan dirty','utmspace','open',now()+interval '1 hour');
      set app.uid='${uid(11)}';set role authenticated;
    `);
    const next=await timeline();
    expect(next.occupancy_exception).toBeUndefined();
    expect(next.ready).toBe(false);
    expect(next.defects).toContainEqual(expect.objectContaining({description:"Room still smells musty",status:"pending",current_round:false,occupancy_exception:true,completion_basis:null}));
    expect(next.events.filter(e=>e.label==="Ready — already occupied; cleaning not performed")).toHaveLength(1);
    expect(next.events.filter(e=>e.label==="Ready for Occupancy")).toHaveLength(0);
  }finally{await db.close()}
},180_000);

