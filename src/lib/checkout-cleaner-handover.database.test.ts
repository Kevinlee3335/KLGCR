// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkoutResponsibilityFixture } from "@/test/checkout-responsibility-fixture";

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const admin=id(1), cleaner=id(3), worker=id(5);
const readMigration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, "utf8");
const workflow=readMigration("20261201044808_checkout_responsibility_workflow_scope");
let db: PGlite;
let originalColumns: unknown[];
let originalFunctions: unknown[];
const functions = ["assign_checkout_cleaner","bulk_assign_checkout_rooms","checkout_housekeeping_queue","checkout_status_report","complete_checkout_cleaning","prepare_checkout_batch_close","super_admin_manage_checkout","sync_completed_painting_defects"];
const login = async (actor: string) => { await db.exec(`reset role;set app.uid='${actor}';set role authenticated`); };
const profileFunctions = () => db.query("select proname,prosecdef,proconfig,proacl::text from pg_proc join pg_namespace n on n.oid=pronamespace where n.nspname='public' and proname=any($1::text[]) order by proname",[functions]);

beforeAll(async () => {
  db=new PGlite();
  await db.exec(checkoutResponsibilityFixture);
  await db.exec(readMigration("20261123081202_checkout_batches_reports"));
  await db.exec(readMigration("20261130074555_checkout_cleaning_only_routing"));
  await db.exec(readMigration("20261201041750_checkout_cleaning_only_eleven_categories"));
  const guard=readMigration("20261029033812_checkout_painting_eligibility_correction").match(/create or replace function public\.checkout_paint_readiness_guard\(\)[\s\S]*?end \$\$;/)![0];
  await db.exec(guard+"\ncreate trigger checkout_paint_ready_guard before update of status on public.checkout_rooms for each row execute function public.checkout_paint_readiness_guard();");
  originalColumns=(await db.query("select column_name,data_type,udt_name from information_schema.columns where table_schema='public' and table_name='checkout_room_progress' order by ordinal_position")).rows;
  originalFunctions=(await profileFunctions()).rows;
  await db.exec(readMigration("20261201044444_checkout_furniture_responsibility_scope"));
  await db.exec(workflow);
  await db.exec(readMigration("20261201163000_checkout_cleaner_handover_gate"));
  await db.exec("grant usage on schema public,auth to authenticated;grant select,insert,update on all tables in schema public to authenticated;grant usage,select on all sequences in schema public to authenticated;");
},30_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`reset role;set app.uid='${admin}';truncate checkout_rooms,checkout_defects,checkout_photos,checkout_history,checkout_paint_tasks,material_requests,material_request_items,super_admin_audit,checkout_batches cascade;insert into checkout_batches(name) values('Responsibility workflow batch');`);
});

type Finding = {description:string;originalItem?:string;source?:string};
async function addRoom(n: number, findings: Finding[], options: {notes?:string|null;status?:string;roomNo?:string;block?:number;assignee?:string;cleaner?:string} = {}) {
  const room=id(n);
  await db.query("insert into checkout_rooms(id,reference_no,block_id,room_no,status,utmspace_defects,created_by,assigned_to,cleaner_id) values($1,$2,$3,$4,$5::checkout_status,$6,$7,$8,$9)",
    [room,`REF-${n}`,options.block ?? 1,options.roomNo ?? "A103",options.status ?? "second_inspection",options.notes===undefined?findings.map(f=>f.description).join("\n"):options.notes,admin,options.assignee ?? null,options.cleaner ?? null]);
  for (const [i,f] of findings.entries()) await db.query("insert into checkout_defects(id,checkout_room_id,description,created_by,source,utmspace_pdf_source) values($1,$2,$3,$4,$5,$6)",
    [id(n*100+i),room,f.description,admin,f.source ?? "utmspace",{sourceId:`DF-${n}-${i}`,originalItem:f.originalItem ?? "Kebersihan Dinding",originalFinding:f.description,title:f.description,pageNumber:1}]);
  return room;
}
async function state(room:string) { return (await db.query<{status:string;assigned_to:string|null;cleaner_id:string|null;ready_at:string|null}>("select status,assigned_to,cleaner_id,ready_at from checkout_rooms where id=$1",[room])).rows[0]; }
async function findings(room:string) { return (await db.query<{id:string;description:string;status:string;work_scope:string;rectified_by:string|null;rectified_at:string|null}>("select id,description,status,work_scope,rectified_by,rectified_at from checkout_defects where checkout_room_id=$1 order by id",[room])).rows; }
async function progress(room:string) { return (await db.query<{defect_count:number;remaining_count:number;progress_status:string;can_assign_cleaner:boolean;can_assign_maintenance:boolean;can_assign_painting:boolean}>("select defect_count,remaining_count,progress_status,can_assign_cleaner,can_assign_maintenance,can_assign_painting from checkout_room_progress where id=$1",[room])).rows[0]; }

describe("Maintenance and General Worker handover gate", () => {
 it.each(["assigned", "in_progress"])("blocks %s painting in queue, progress, RPCs and direct writes without changing work",async(status)=>{
  const room=await addRoom(121,[{description:"Touch up door paint"}],{status:"verification",assignee:worker});
  await db.query("update checkout_defects set status='rectified',rectified_by=$2,rectified_at=now() where checkout_room_id=$1",[room,worker]);
  await db.query("insert into checkout_paint_tasks(checkout_room_id,status,worker_name) values($1,$2,'GW')",[room,status]);
  const before=await state(room), original=await findings(room);
  await login(admin);
  expect(await progress(room)).toMatchObject({remaining_count:0,can_assign_cleaner:false,progress_status:"awaiting_painting"});
  const queue=(await db.query<{q:{rooms:{id:string}[]}}>("select checkout_housekeeping_queue() q")).rows[0].q;
  expect(queue.rooms).toHaveLength(0);
  await expect(db.query("select assign_checkout_cleaner($1,$2)",[room,cleaner])).rejects.toThrow("General Worker painting");
  await expect(db.query("select bulk_assign_checkout_rooms($1,$2,'cleaner')",[[room],cleaner])).rejects.toThrow("General Worker painting");
  await expect(db.query("update checkout_rooms set cleaner_id=$2,status='cleaning' where id=$1",[room,cleaner])).rejects.toThrow("General Worker painting");
  expect(await state(room)).toEqual(before);expect(await findings(room)).toEqual(original);
  expect((await db.query("select * from checkout_history")).rows).toHaveLength(0);
 });
 it("requires both work streams and permits handover only after the last active task is complete",async()=>{
  const room=await addRoom(122,[{description:"Window broken"}],{status:"verification",assignee:worker});
  await db.query("insert into checkout_paint_tasks(checkout_room_id,status) values($1,'completed'),($1,'assigned')",[room]);
  await login(admin);
  await expect(db.query("select assign_checkout_cleaner($1,$2)",[room,cleaner])).rejects.toThrow();
  await db.query("update checkout_paint_tasks set status='completed' where checkout_room_id=$1",[room]);
  await expect(db.query("update checkout_rooms set cleaner_id=$2,status='cleaning' where id=$1",[room,cleaner])).rejects.toThrow("Maintenance work");
  await db.query("update checkout_defects set status='rectified' where checkout_room_id=$1",[room]);
  expect((await progress(room)).can_assign_cleaner).toBe(true);
  await db.query("select assign_checkout_cleaner($1,$2)",[room,cleaner]);
  expect(await state(room)).toMatchObject({status:"cleaning",cleaner_id:cleaner});
 });
 it("keeps mixed bulk requests atomic and leaves pure cleaning rooms eligible",async()=>{
  const safe=await addRoom(123,[{description:"Floor dirty"}]);
  const blocked=await addRoom(124,[{description:"Floor dirty"}]);
  await db.query("insert into checkout_paint_tasks(checkout_room_id,status) values($1,'assigned')",[blocked]);
  await login(admin);
  expect((await progress(safe)).can_assign_cleaner).toBe(true);
  expect((await progress(blocked)).can_assign_cleaner).toBe(false);
  await expect(db.query("select bulk_assign_checkout_rooms($1,$2,'cleaner')",[[safe,blocked],cleaner])).rejects.toThrow("General Worker painting");
  expect((await state(safe)).cleaner_id).toBeNull();
  await db.query("select bulk_assign_checkout_rooms($1,$2,'cleaner')",[[safe],cleaner]);
  expect((await state(safe)).status).toBe("cleaning");
 });
 it("preserves view schema, invoker security, RPC authorization and existing assignments",async()=>{
  expect((await db.query("select column_name,data_type,udt_name from information_schema.columns where table_schema='public' and table_name='checkout_room_progress' order by ordinal_position")).rows).toEqual(originalColumns);
  expect((await profileFunctions()).rows).toEqual(originalFunctions);
  await login(worker);
  await expect(db.query("select assign_checkout_cleaner($1,$2)",[id(999),cleaner])).rejects.toThrow("Not authorized");
 });
});

it("corrects only the reported premature handover, preserves work/history and is idempotent",async()=>{
 const room=await addRoom(121,[{description:"Window broken"}],{status:"cleaning",assignee:worker,cleaner});
 await db.query("update checkout_rooms set reference_no='KLGCR-COR-0C962ED3',room_no='B121' where id=$1",[room]);
 await db.query("update checkout_defects set status='rectified' where checkout_room_id=$1",[room]);
 await db.query("insert into checkout_paint_tasks(checkout_room_id,status) values($1,'assigned')",[room]);
 await db.query("insert into checkout_history(checkout_room_id,actor_id,action) values($1,$2,'bulk_assigned')",[room,admin]);
 const original=await findings(room);
 await db.exec('reset role');
 const correction=readMigration('20261201163100_checkout_b121_premature_handover');
 await db.exec(correction);await db.exec(correction);
 expect(await state(room)).toMatchObject({status:'verification',cleaner_id:null,assigned_to:worker,ready_at:null});
 expect(await findings(room)).toEqual(original);
 expect((await db.query<{status:string}>("select status from checkout_paint_tasks where checkout_room_id=$1",[room])).rows[0].status).toBe('assigned');
 expect((await db.query<{action:string}>("select action from checkout_history order by id")).rows.map(r=>r.action)).toEqual(['bulk_assigned','premature_cleaner_handover_corrected']);
});
