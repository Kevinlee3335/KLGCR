// @vitest-environment node
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {expect, it} from "vitest";
import {checkoutResponsibilityFixture} from "@/test/checkout-responsibility-fixture";
import type {UTMCheckoutSnapshot} from "./utmspace-checkout";

const migration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, "utf8");
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const room = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const install = [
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
it("matches canonical AB progress and report, hides C/D, historical work and private IDs, and denies other roles", async () => {
  const db = new PGlite();
  try {
    await db.exec(checkoutResponsibilityFixture);
    await db.exec("create role service_role bypassrls;");
    for (const name of install) await db.exec(migration(name));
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
      insert into checkout_rooms (id,reference_no,block_id,room_no,status,utmspace_defects,assigned_to,cleaner_id,created_at,ready_at,deleted_at,batch_archived_at) values
       ('${room(1)}','COR-A102',1,'A102','rectification','Sink leaking','${uid(5)}',null,'2026-11-30 10:00+08',null,null,null),
       ('${room(2)}','COR-B201',2,'B201','verification','Wall moldy','${uid(5)}',null,'2026-11-30 10:00+08',null,null,null),
       ('${room(3)}','COR-B202',2,'B202','second_inspection','Floor dirty',null,null,'2026-11-30 10:00+08',null,null,null),
       ('${room(4)}','COR-A101',1,'A101','ready_for_occupancy','No defect',null,'${uid(3)}','2026-11-30 10:00+08','2026-11-30 11:00+08',null,null),
       ('${room(5)}','CD-PRIVATE-C',3,'C301','rectification','Sink leaking','${uid(5)}',null,'2026-11-30 10:00+08',null,null,null),
       ('${room(6)}','CD-PRIVATE-D',4,'D301','cleaning','Floor dirty',null,'${uid(3)}','2026-11-30 10:00+08',null,null,null),
       ('${room(7)}','ARCHIVED-PRIVATE',1,'A301','ready_for_occupancy','No defect',null,'${uid(3)}','2026-11-30 10:00+08',null,null,null),
       ('${room(8)}','DELETED-PRIVATE',2,'B301','rectification','Sink leaking',null,null,'2026-11-30 10:00+08',null,now(),null);
      -- Represent an already-archived room in the isolated test fixture only.
      alter table checkout_rooms disable trigger guard_checkout_batch;
      update checkout_rooms set batch_archived_at=now() where id='${room(7)}';
      alter table checkout_rooms enable trigger guard_checkout_batch;
      insert into checkout_defects(checkout_room_id,description,status) values
       ('${room(1)}','Sink leaking','open'),('${room(2)}','Wall moldy','rectified'),
       ('${room(3)}','Floor dirty','open'),('${room(5)}','Sink leaking','open');
      insert into checkout_paint_tasks(checkout_room_id,status,worker_name) values ('${room(2)}','in_progress','Private worker');
      insert into material_requests(checkout_room_id,status) values ('${room(1)}','pending');
      grant usage on schema public,auth to authenticated;
      grant select on all tables in schema public to authenticated;
    `);
    // Install the real new migration after source fixture grants so its private ACL stays private.
    await db.exec(migration("20261215070003_utmspace_checkout_snapshot"));
    const cols = "reference_no,room_no,status,created_at,block_code,maintenance_name,cleaner_name,defect_count,remaining_count,painting_status,progress_status,can_assign_cleaner";
    await db.exec(`set app.uid='${uid(1)}';set role authenticated`);
    const canonical = await db.query(`select ${cols} from checkout_room_progress where block_code in ('A','B') order by block_code,sort_room_prefix,sort_room_number,reference_no,id`);
    const canonicalReport = (await db.query<{report:UTMCheckoutSnapshot["report"]}>("select checkout_status_report((now() at time zone 'Asia/Kuala_Lumpur')::date,'AB') report")).rows[0].report;
    expect(canonical.rows).toHaveLength(4);
    expect(canonicalReport.total).toBe(4);
    await expect(db.query("select utmspace_checkout_snapshot()")).rejects.toThrow(/UTMSPACE viewer access required/);
    for(const actor of [11,12]) {
      await db.exec(`reset role;set app.uid='${uid(actor)}';set role authenticated`);
      const {result}=(await db.query<{result:UTMCheckoutSnapshot}>("select utmspace_checkout_snapshot() result")).rows[0];
      // Normalize dates emitted as Date objects by the tabular SQL adapter.
      expect(result.progress.map(row => ({...row,created_at:new Date(row.created_at).toISOString()})))
        .toEqual(canonical.rows.map(row => ({...(row as Record<string,unknown>),created_at:new Date(String((row as {created_at:unknown}).created_at)).toISOString()})));
      expect(result.progress.map(row => row.reference_no)).toEqual(["COR-A101","COR-A102","COR-B201","COR-B202"]);
      expect(result.progress.find(r=>r.room_no==="B201")?.progress_status).toBe("awaiting_painting");
      expect(result.progress.find(r=>r.room_no==="B202")?.progress_status).toBe("cleaning_only_cleaner");
      expect(result.report).toMatchObject({total:canonicalReport.total,ready:canonicalReport.ready,maintenance_today:canonicalReport.maintenance_today,pending_material:1});
      const encoded=JSON.stringify(result);
      expect(encoded).not.toMatch(/CD-PRIVATE|ARCHIVED-PRIVATE|DELETED-PRIVATE|Private worker|10000000-0000-4000-8000-|00000000-0000-4000-8000-/);
      expect(result.report.rooms.every(row=>["A","B"].includes(row.block))).toBe(true);
      await expect(db.query("select * from public.utmspace_checkout_room_progress_private")).rejects.toThrow(/permission denied/i);
    }
    for (const actor of [3,5,7,13,14,15]) {
      await db.exec(`reset role;set app.uid='${uid(actor)}';set role authenticated`);
      await expect(db.query("select utmspace_checkout_snapshot()")).rejects.toThrow(/UTMSPACE viewer access required/);
    }
    for(const role of ["anon","service_role"]) {
      await db.exec(`reset role;set role ${role}`);
      await expect(db.query("select utmspace_checkout_snapshot()")).rejects.toThrow(/permission denied/i);
    }
    // Later real source changes flow through without rebuilding the projection.
    await db.exec(`reset role;set app.uid='${uid(1)}';update checkout_defects set status='rectified' where checkout_room_id='${room(1)}';set app.uid='${uid(11)}';set role authenticated`);
    const {result}=(await db.query<{result:UTMCheckoutSnapshot}>("select utmspace_checkout_snapshot() result")).rows[0];
    expect(result.progress.find(r=>r.room_no==="A102")?.remaining_count).toBe(0);
    expect(result.report.pending_material).toBe(0);
  } finally {await db.close();}
},180_000);
