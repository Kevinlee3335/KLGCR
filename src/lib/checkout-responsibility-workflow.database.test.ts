// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkoutResponsibilityFixture } from "@/test/checkout-responsibility-fixture";

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const admin=id(1), cleaner=id(3), otherCleaner=id(4), worker=id(5);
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
async function source(room:string) { return (await db.query<{operational:string|null;safe:boolean;cleaning:boolean}>("select checkout_room_operational_notes($1) operational,checkout_room_is_nonrepair_source($1) safe,checkout_room_is_cleaning_only_source($1) cleaning",[room])).rows[0]; }
async function report() { return (await db.query<{report:{maintenance_completed:number;maintenance_today:number;rooms:{id:string;maintenance_status:string;repair_percent:number}[]}}>("select checkout_status_report((now() at time zone 'Asia/Kuala_Lumpur')::date,'ALL') report")).rows[0].report; }

describe("checkout responsibility workflow", () => {
  it("preserves existing RPC security, public progress columns and narrow helper permissions", async () => {
    expect((await profileFunctions()).rows).toEqual(originalFunctions);
    expect((await db.query("select column_name,data_type,udt_name from information_schema.columns where table_schema='public' and table_name='checkout_room_progress' order by ordinal_position")).rows).toEqual(originalColumns);
    expect((await db.query("select reloptions from pg_class where oid='public.checkout_room_progress'::regclass")).rows[0]).toEqual({reloptions:["security_invoker=true"]});
    expect((await db.query("select has_function_privilege('anon','public.checkout_is_repair_defect(text,text)','execute') anon,has_function_privilege('authenticated','public.checkout_is_repair_defect(text,text)','execute') authenticated")).rows[0]).toEqual({anon:false,authenticated:true});
    expect((await db.query("select provolatile,prosecdef,proconfig from pg_proc where oid='public.checkout_is_repair_defect(text,text)'::regprocedure")).rows[0]).toEqual({provolatile:"i",prosecdef:false,proconfig:['search_path=""']});
    for (const scope of ["utmspace_reference","housekeeping","none"]) expect((await db.query<{repair:boolean}>("select checkout_is_repair_defect('Wardrobe moldy',$1) repair",[scope])).rows[0].repair).toBe(false);
    for (const scope of ["maintenance",null,"unknown"]) expect((await db.query<{repair:boolean}>("select checkout_is_repair_defect('Wardrobe moldy',$1) repair",[scope])).rows[0].repair).toBe(true);
    expect((await db.query("select checkout_is_repair_defect('Wardrobe moldy') repair,checkout_is_repair_defect('Wardrobe dirty') cleaning")).rows[0]).toEqual({repair:true,cleaning:false});
  });

  it("routes a reference-only room to normal cleaner assignment without completing or changing its source finding", async () => {
    const room=await addRoom(100,[{description:"Wardrobe moldy",originalItem:"Almari"}]);
    const original=await findings(room);
    expect(original[0]).toMatchObject({work_scope:"utmspace_reference",status:"open",rectified_by:null,rectified_at:null});
    await login(admin);
    expect(await source(room)).toEqual({operational:null,safe:true,cleaning:false});
    expect(await progress(room)).toEqual({defect_count:0,remaining_count:0,progress_status:"no_defect_cleaner",can_assign_cleaner:true,can_assign_maintenance:false,can_assign_painting:false});
    expect((await state(room)).status).toBe("second_inspection");
    expect((await db.query<{queue:{rooms:{id:string}[]}}>("select checkout_housekeeping_queue() queue")).rows[0].queue.rooms.map(r=>r.id)).toContain(room);
    const status=await report();
    expect(status.rooms.find(r=>r.id===room)).toMatchObject({maintenance_status:"Not required",repair_percent:100});
    expect(status.maintenance_completed).toBe(0);
    expect(status.maintenance_today).toBe(0);
    await expect(db.query("select bulk_assign_checkout_rooms($1,$2,'maintenance')",[[room],worker])).rejects.toThrow("no longer awaiting maintenance");
    await db.query("select assign_checkout_cleaner($1,$2)",[room,cleaner]);
    expect(await state(room)).toMatchObject({status:"cleaning",assigned_to:null,cleaner_id:cleaner,ready_at:null});
    expect(await findings(room)).toEqual(original);
    await login(cleaner);
    await db.query("select complete_checkout_cleaning($1,'Normal handover cleaning completed')",[room]);
    expect(await state(room)).toMatchObject({status:"ready_for_occupancy",cleaner_id:cleaner});
    expect(await findings(room)).toEqual(original);
    expect((await db.query("select action from checkout_history where checkout_room_id=$1 and action='rectification_completed'",[room])).rows).toHaveLength(0);
  });

  it("keeps unknown source text and operational duplicates blocking automatic cleaner routing", async () => {
    const unknown=await addRoom(110,[{description:"Wardrobe moldy",originalItem:"Almari"}],{notes:"Wardrobe moldy\nWindow broken"});
    const duplicate=await addRoom(111,[{description:"Wardrobe moldy",originalItem:"Almari"},{description:"Wardrobe moldy",originalItem:"Unknown item"}]);
    const blank=await addRoom(112,[{description:"Wardrobe moldy",originalItem:"Almari"}],{notes:"   \n"});
    const bullet=await addRoom(113,[],{notes:"1."});
    await login(admin);
    expect(await source(unknown)).toEqual({operational:"Window broken",safe:false,cleaning:false});
    expect(await source(duplicate)).toMatchObject({operational:"Wardrobe moldy\nWardrobe moldy",safe:false});
    expect(await source(blank)).toMatchObject({safe:false});
    expect(await source(bullet)).toMatchObject({safe:false});
    for (const room of [unknown,duplicate,blank,bullet]) {
      expect((await progress(room)).can_assign_cleaner).toBe(false);
      await expect(db.query("select assign_checkout_cleaner($1,$2)",[room,cleaner])).rejects.toThrow("no longer available");
    }
  });

  it("retains exact normalized reference projection and the strict eleven-item housekeeping path", async () => {
    const room=await addRoom(120,[{description:"Wardrobe moldy",originalItem:"Almari"},{description:"Curtain dirty",originalItem:"Langsir"}],{notes:"1. WARDROBE   MOLDY\r\n- Curtain dirty"});
    await login(admin);
    expect(await source(room)).toEqual({operational:"- Curtain dirty",safe:true,cleaning:true});
    expect(await progress(room)).toMatchObject({defect_count:0,progress_status:"cleaning_only_cleaner",can_assign_cleaner:true});
    await db.query("select bulk_assign_checkout_rooms($1,$2,'cleaner')",[[room],cleaner]);
    expect(await state(room)).toMatchObject({status:"cleaning",cleaner_id:cleaner});
    expect((await findings(room)).map(d=>d.work_scope)).toEqual(["utmspace_reference","housekeeping"]);
  });

  it("matches reference notes with tabs, PDF nonbreaking spaces and list prefixes without losing maintenance duplicates", async () => {
    const room=await addRoom(121,[{description:"Wardrobe moldy",originalItem:"Almari"},{description:"Fan dirty",originalItem:"Kipas"}],{notes:"\t2. WARDROBE\u00a0MOLDY\t\r\n\t• FAN\tDIRTY\t"});
    await login(admin);
    expect(await source(room)).toMatchObject({safe:true,cleaning:true});
    expect((await source(room)).operational).toContain("FAN");
    expect((await source(room)).operational).not.toContain("WARDROBE");
    expect((await progress(room)).can_assign_cleaner).toBe(true);
  });

  it("still offers KLG ceiling painting when an unrelated external wardrobe is mouldy", async () => {
    const room=await addRoom(122,[{description:"Wardrobe moldy",originalItem:"Almari"},{description:"Ceiling moldy",originalItem:"Kebersihan Siling"}]);
    await login(admin);
    expect(await progress(room)).toMatchObject({defect_count:1,remaining_count:1,progress_status:"painting_only",can_assign_painting:true});
  });

  it("excludes external mould from painting while completing actual KLG paint defects only", async () => {
    const room=await addRoom(130,[{description:"Wardrobe moldy",originalItem:"Almari"},{description:"Ceiling moldy",originalItem:"Kebersihan Siling"},{description:"Fan dirty",originalItem:"Kipas"}],{status:"rectification",assignee:worker});
    await login(admin);
    expect(await progress(room)).toMatchObject({defect_count:1,remaining_count:1});
    expect((await db.query<{needed:boolean}>("select checkout_room_needs_painting($1) needed",[room])).rows[0].needed).toBe(true);
    const task=id(13001);
    // Defects above are created using the database clock. Complete this
    // fixture after creation, rather than using a date that expires each year.
    await db.query("insert into checkout_paint_tasks(id,checkout_room_id,created_by,status,worker_name,completed_at) values($1,$2,$3,'completed','Painter',clock_timestamp())",[task,room,admin]);
    expect((await db.query<{n:number}>("select sync_completed_painting_defects($1) n",[task])).rows[0].n).toBe(1);
    const next=await findings(room);
    expect(next[0]).toMatchObject({description:"Wardrobe moldy",status:"open",work_scope:"utmspace_reference",rectified_by:null,rectified_at:null});
    expect(next[1]).toMatchObject({description:"Ceiling moldy",status:"rectified",work_scope:"maintenance",rectified_by:admin});
    expect(next[2]).toMatchObject({description:"Fan dirty",status:"open",work_scope:"housekeeping"});
    expect(await state(room)).toMatchObject({status:"verification"});
    expect((await db.query<{needed:boolean}>("select checkout_room_needs_painting($1) needed",[room])).rows[0].needed).toBe(false);
    expect((await progress(room)).can_assign_cleaner).toBe(true);
  });

  it("does not let reference-only evidence satisfy or bypass active painting and actual repair completion guards", async () => {
    const room=await addRoom(140,[{description:"Wardrobe moldy",originalItem:"Almari"},{description:"Sink leaking",originalItem:"Sink"}],{status:"cleaning",cleaner});
    await login(cleaner);
    await expect(db.query("select complete_checkout_cleaning($1,'')",[room])).rejects.toThrow("unfinished defects");
    await login(admin);
    await expect(db.query("select super_admin_manage_checkout($1,'complete_cleaning','Administrator verification')",[room])).rejects.toThrow("unfinished repair defects");
    await db.query("update checkout_defects set status='rectified',rectified_by=$1,rectified_at=now() where checkout_room_id=$2 and work_scope='maintenance'",[admin,room]);
    await db.query("insert into checkout_paint_tasks(checkout_room_id,status,created_by) values($1,'assigned',$2)",[room,admin]);
    await login(cleaner);
    await expect(db.query("select complete_checkout_cleaning($1,'')",[room])).rejects.toThrow("Complete General Worker painting tasks");
    expect((await state(room)).status).toBe("cleaning");
  });

  it("retains complete original findings in batch snapshots while ignoring their open reference status in closing guards", async () => {
    const room=await addRoom(150,[{description:"Wardrobe moldy",originalItem:"Almari"},{description:"Toilet dirty",originalItem:"Tandas"}],{status:"cleaning",cleaner});
    await login(cleaner);
    await db.query("select complete_checkout_cleaning($1,'Cleaned')",[room]);
    await login(admin);
    const result=(await db.query<{snapshot:{defects:{description:string;work_scope:string;status:string}[]}}>("select prepare_checkout_batch_close((select batch_id from checkout_rooms where id=$1),false,'Reference retained') snapshot",[room])).rows[0].snapshot;
    expect(result.defects).toEqual(expect.arrayContaining([
      expect.objectContaining({description:"Wardrobe moldy",work_scope:"utmspace_reference",status:"open"}),
      expect.objectContaining({description:"Toilet dirty",work_scope:"housekeeping",status:"open"}),
    ]));
  });

  it("keeps worker and unrelated-cleaner authorization checks intact", async () => {
    const room=await addRoom(160,[{description:"Wardrobe moldy",originalItem:"Almari"}],{status:"cleaning",cleaner});
    await login(worker);
    await expect(db.query("select assign_checkout_cleaner($1,$2)",[room,cleaner])).rejects.toThrow("Not authorized");
    await expect(db.query("select bulk_assign_checkout_rooms($1,$2,'cleaner')",[[room],cleaner])).rejects.toThrow("Only administrators");
    await expect(db.query("select sync_completed_painting_defects($1)",[id(999)])).rejects.toThrow("Administrator access required");
    await expect(db.query("select checkout_housekeeping_queue()")).rejects.toThrow("Not authorized");
    await expect(db.query("select super_admin_manage_checkout($1,'complete_cleaning','Wrong worker')",[room])).rejects.toThrow("Super Admin access required");
    await login(otherCleaner);
    await expect(db.query("select complete_checkout_cleaning($1,'')",[room])).rejects.toThrow("no longer assigned");
    expect((await state(room)).status).toBe("cleaning");
  });

  it("keeps room source projections behind participant RLS rather than exposing another worker's notes", async () => {
    const room=await addRoom(170,[{description:"Wardrobe moldy",originalItem:"Almari"},{description:"Sink leaking",originalItem:"Sink"}],{status:"rectification",assignee:worker});
    await db.exec(`alter table checkout_rooms enable row level security;
      create policy responsibility_room_participant_read on checkout_rooms for select to authenticated
        using(public.is_management() or assigned_to=auth.uid() or cleaner_id=auth.uid());
      alter table checkout_defects enable row level security;
      create policy responsibility_finding_participant_read on checkout_defects for select to authenticated
        using(exists(select 1 from checkout_rooms r where r.id=checkout_room_id));`);
    try {
      await login(otherCleaner);
      expect(await source(room)).toEqual({operational:null,safe:false,cleaning:false});
      await login(worker);
      expect(await source(room)).toEqual({operational:"Sink leaking",safe:false,cleaning:false});
    } finally {
      await db.exec("reset role;drop policy responsibility_finding_participant_read on checkout_defects;drop policy responsibility_room_participant_read on checkout_rooms;alter table checkout_defects disable row level security;alter table checkout_rooms disable row level security;");
    }
  });
});
