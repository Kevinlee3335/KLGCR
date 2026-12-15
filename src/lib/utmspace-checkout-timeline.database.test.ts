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
it("projects actual scoped current checkout stage and chronological evidence, preserves reopen events and rejects other roles",async()=>{
  const db=new PGlite();
  try {
    await db.exec(checkoutResponsibilityFixture);
    await db.exec("create role service_role bypassrls; set time zone 'UTC';");
    for(const name of install) await db.exec(migration(name));
    const views=migration("20261215070002_utmspace_operational_views");
    await db.exec(views.slice(views.indexOf("create function public.utmspace_room_number"),views.indexOf("create function public.utmspace_operational_metrics")));
    await db.exec(`
      set app.uid='${uid(1)}';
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
       ('${room(8)}','Sink leaking','open',null,null);
      insert into checkout_paint_tasks(checkout_room_id,status,worker_name,created_at,completed_at) values
       ('${room(1)}','completed','Private worker','2026-12-02 10:00+08','2026-12-02 13:00+08');
      insert into material_requests(checkout_room_id,status) values ('${room(8)}','pending');
      insert into checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status,created_at) values
       ('${room(1)}','${uid(1)}','record_created','Private notes',null,'second_inspection','2026-12-01 10:00+08'),
       ('${room(1)}','${uid(1)}','inspection_completed','Private notes','second_inspection','rectification','2026-12-02 09:00+08'),
       ('${room(1)}','${uid(5)}','rectification_completed','Private notes','rectification','verification','2026-12-02 11:00+08'),
       ('${room(1)}','${uid(5)}','painting_completed','Private notes',null,null,'2026-12-02 13:00:00.4+08'),
       ('${room(1)}','${uid(3)}','bulk_assigned','Private notes','verification','cleaning','2026-12-02 15:00+08'),
       ('${room(1)}','${uid(3)}','cleaning_completed','Private notes','cleaning','ready_for_occupancy','2026-12-03 10:00:00.4+08'),
       ('${room(1)}','${uid(1)}','internal_private_action','Sensitive action text',null,null,'2026-12-03 11:00+08'),
       ('${room(2)}','${uid(3)}','cleaning_completed','Private notes','cleaning','ready_for_occupancy','2026-12-02 10:00+08'),
       ('${room(2)}','${uid(1)}','super_admin_cleaning_reopened','Private notes','ready_for_occupancy','cleaning','2026-12-02 11:00+08');
      grant usage on schema public,auth to authenticated;
      grant select on all tables in schema public to authenticated;
    `);
    await db.exec(migration("20261215070003_utmspace_checkout_snapshot"));
    await db.exec(migration("20261215090001_utmspace_checkout_timeline"));
    async function timeline(n:number) {
      const {result}=(await db.query<{result:UtmspaceCheckoutTimeline|null}>("select utmspace_checkout_timeline($1) result",[ref(n)])).rows[0];
      return result;
    }
    await db.exec(`set app.uid='${uid(11)}';set role authenticated`);
    const ready=await timeline(1);
    expect(ready).toMatchObject({reference:ref(1),block:"A",room:"A101",current_status:"ready_for_occupancy",repair_count:1,remaining_count:0,maintenance_status:"Completed",cleaning_status:"Completed",painting_status:"completed",ready:true});
    expect(checkedUtmspaceCheckoutTimeline(ready,ref(1))).toEqual(ready);
    expect(ready?.events.map(e=>e.label)).toEqual([
      "Check-out record created","Inspection completed","Maintenance assigned","Painting assigned","Repair work completed","Painting completed","Cleaner assigned","Ready for Occupancy","Cleaning completed",
    ]);
    expect(ready?.events.filter(e=>e.label==="Ready for Occupancy")).toHaveLength(1);
    expect(ready?.events.find(e=>e.label==="Painting completed")?.at).toEqual("2026-12-02T05:00:00+00:00");
    expect(JSON.stringify(ready)).not.toMatch(/Private|Sensitive|00000000-0000|10000000-0000/);
    const reopened=await timeline(2);
    expect(reopened).toMatchObject({current_status:"cleaning",ready:false,ready_at:null,cleaning_status:"In Progress"});
    expect(reopened?.events.map(e=>e.label)).toEqual(["Check-out record created","Cleaning completed","Ready for Occupancy","Cleaning reopened"]);
    const noRepair=await timeline(3);
    expect(noRepair).toMatchObject({maintenance_status:"No repair defects recorded",repair_count:0,remaining_count:0,ready:false});
    expect(noRepair?.events.map(e=>e.label)).toEqual(["Check-out record created"]);
    for(const n of [4,5,6,7,999]) expect(await timeline(n)).toBeNull();
    expect(await timeline(8)).toMatchObject({current_status:"pending_material",maintenance_status:"Pending Material"});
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
      update checkout_defects set rectified_at='2026-12-04 12:00+08' where checkout_room_id='${room(1)}';
      set app.uid='${uid(11)}';set role authenticated`);
    expect((await timeline(1))?.events.filter(e=>e.label==="Repair work completed").map(e=>e.at)).toEqual([
      "2026-12-02T03:00:00+00:00","2026-12-04T04:00:00+00:00"
    ]);
  } finally { await db.close(); }
},180_000);
