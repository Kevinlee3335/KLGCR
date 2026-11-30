// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const admin=id(1), coordinator=id(2), cleaner=id(3), otherCleaner=id(4), worker=id(5);
const migration=readFileSync("supabase/migrations/20261130074555_checkout_cleaning_only_routing.sql", "utf8");
const fixture=String.raw`
create role anon;create role authenticated;create schema auth;create schema storage;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
create table profiles(id uuid primary key,full_name text,role text,username text,is_active boolean default true,deleted_at timestamptz);
create function public.is_super_admin() returns boolean language sql as $$select auth.uid()='00000000-0000-4000-8000-000000000001'::uuid$$;
create type checkout_status as enum('second_inspection','rectification','cleaning','verification','ready_for_occupancy');
create type checkout_defect_status as enum('open','rectified');
create function public.is_admin() returns boolean language sql as $$select exists(select 1 from public.profiles where id=auth.uid() and role='admin')$$;
create function public.is_management() returns boolean language sql as $$select exists(select 1 from public.profiles where id=auth.uid() and role in ('admin','management_viewer'))$$;
create table blocks(id integer primary key,code text);
create table checkout_rooms(id uuid primary key default gen_random_uuid(),reference_no text default 'TEST',block_id integer,room_no text,assigned_to uuid,cleaner_id uuid,created_by uuid,status checkout_status default 'second_inspection',created_at timestamptz default now(),ready_at timestamptz,deleted_at timestamptz,utmspace_defects text,inspection_notes text,deletion_reason text);
create table checkout_defects(id uuid primary key default gen_random_uuid(),checkout_room_id uuid,description text,status checkout_defect_status default 'open',source text default 'utmspace',utmspace_pdf_source jsonb,created_by uuid,rectified_by uuid,rectified_at timestamptz,created_at timestamptz default now());
create table checkout_history(id bigint generated always as identity primary key,checkout_room_id uuid,actor_id uuid,action text,notes text,from_status checkout_status,to_status checkout_status,created_at timestamptz default now());
create table checkout_photos(id uuid primary key default gen_random_uuid(),checkout_room_id uuid,uploaded_by uuid,storage_path text,created_at timestamptz default now());
create table checkout_paint_tasks(id uuid primary key default gen_random_uuid(),checkout_room_id uuid,created_by uuid,status text,worker_name text,completed_at timestamptz,created_at timestamptz default now());
create table inventory_items(id uuid primary key,item_code text,description text,unit text,inventory_group text,balance_qty numeric,is_active boolean default true,quantity_unverified boolean default false);
create type inventory_adjustment_type as enum('stock_in','correction_add','correction_remove');
create table inventory_adjustment_history(id bigint generated always as identity primary key,inventory_item_id uuid,adjustment_type inventory_adjustment_type,qty numeric,balance_before numeric,balance_after numeric,note text,adjusted_by uuid,adjusted_at timestamptz default now());
create table material_requests(id uuid primary key default gen_random_uuid(),checkout_room_id uuid,request_no text default 'MR-1',requested_by uuid,reviewed_by uuid,issued_by uuid,status text,created_at timestamptz default now());
create table material_request_items(id uuid primary key default gen_random_uuid(),request_id uuid,inventory_item_id uuid,requested_qty numeric,approved_qty numeric,issued_qty numeric,other_item_name text,line_status text default 'active',approved_by uuid,decided_by uuid);
create table material_request_item_history(id bigint generated always as identity primary key,request_id uuid,actor_id uuid,created_at timestamptz default now());
create table inventory_issue_history(id bigint generated always as identity primary key,checkout_room_id uuid,inventory_item_id uuid,qty numeric,staff_id uuid,issued_by uuid,issued_at timestamptz default now());
create table system_documents(id uuid primary key,file_name text,storage_path text,size_bytes bigint,uploaded_by uuid,category text);
create table storage.objects(bucket_id text,name text,metadata jsonb);
alter table storage.objects enable row level security;
create policy "management delete document files" on storage.objects for delete using(true);
create function public.amend_material_request_item(uuid,uuid,text,text,uuid,numeric,numeric) returns void language plpgsql as $$begin
 update public.material_request_items set line_status='cancelled' where id=$2;
 update public.material_requests set status='rejected' where id=$1;
end$$;

create table super_admin_audit(actor_id uuid,operation text,entity_type text,entity_id uuid,previous_data jsonb,new_data jsonb,reason text);
insert into profiles(id,full_name,role,username,is_active,deleted_at) values
('00000000-0000-4000-8000-000000000001','Kevin','admin','kevinlee3335',true,null),
('00000000-0000-4000-8000-000000000002','Fikri','admin','fikri',true,null),
('00000000-0000-4000-8000-000000000003','Cleaner','cleaner','cleaner',true,null),
('00000000-0000-4000-8000-000000000004','Other Cleaner','cleaner','other',true,null),
('00000000-0000-4000-8000-000000000005','General Worker','maintenance_staff','general',true,null),
('00000000-0000-4000-8000-000000000006','Inactive Worker','maintenance_staff','inactive',false,null),
('00000000-0000-4000-8000-000000000007','Viewer','management_viewer','viewer',true,null),
('00000000-0000-4000-8000-000000000008','Deleted Worker','maintenance_staff','deleted',true,now()),
('00000000-0000-4000-8000-000000000009','Inactive Cleaner','cleaner','inactivecleaner',false,null);
insert into blocks values(1,'A'),(2,'B'),(3,'C'),(4,'D');
`;

let db: PGlite;
let originalProgressColumns: unknown[];
const login = async (actor: string) => { await db.exec(`set role authenticated;set app.uid='${actor}'`); };
async function addRoom(n: number, findings: string[], options: {status?: string; source?: string; roomNo?: string} = {}) {
  const room=id(n);
  await db.query("insert into checkout_rooms(id,reference_no,block_id,room_no,status,utmspace_defects,created_by) values($1,$2,2,$3,$4::checkout_status,$5,$6)",
    [room, `REF-${n}`, options.roomNo || `B${n}`, options.status || "second_inspection", options.source ?? findings.join("\n"), admin]);
  for (const description of findings) await db.query("insert into checkout_defects(checkout_room_id,description,created_by,utmspace_pdf_source) values($1,$2,$3,'{\"sourceId\":\"DF-2026-0001\",\"pageNumber\":60}')", [room,description,admin]);
  return room;
}
type RoomState = {status:string;assigned_to:string|null;cleaner_id:string|null;ready_at:string|null};
async function state(room: string) { return (await db.query<RoomState>("select status,assigned_to,cleaner_id,ready_at from checkout_rooms where id=$1", [room])).rows[0]; }
async function defects(room: string) { return (await db.query<{description:string;status:string}>("select * from checkout_defects where checkout_room_id=$1 order by description", [room])).rows; }
type Report = {maintenance_completed:number;maintenance_today:number;cleaner_completed:number;rooms:{id:string;maintenance_status:string;cleaner_status:string;repair_percent:number;repaired_at:string|null;cleaned_at:string|null}[]};
async function report() { return (await db.query<{report:Report}>("select checkout_status_report(current_date,'ALL') report")).rows[0].report; }

beforeAll(async () => {
  db=new PGlite();
  await db.exec(fixture);
  await db.exec(readFileSync("supabase/migrations/20261123081202_checkout_batches_reports.sql", "utf8"));
  originalProgressColumns=(await db.query("select column_name,data_type,udt_name from information_schema.columns where table_schema='public' and table_name='checkout_room_progress' order by ordinal_position")).rows;
  // Load the existing painting readiness guard without unrelated seed corrections.
  const painting=readFileSync("supabase/migrations/20261029033812_checkout_painting_eligibility_correction.sql", "utf8");
  const guard=painting.match(/create or replace function public\.checkout_paint_readiness_guard\(\)[\s\S]*?end \$\$;/)![0];
  await db.exec(guard+"\ncreate trigger checkout_paint_ready_guard before update of status on public.checkout_rooms for each row execute function public.checkout_paint_readiness_guard();");
  await db.exec(migration);
  await db.exec("grant usage on schema public,auth to authenticated;grant select,insert,update on all tables in schema public to authenticated;grant usage,select on all sequences in schema public to authenticated;");
},30_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec("reset role;truncate checkout_rooms,checkout_defects,checkout_photos,checkout_history,checkout_paint_tasks,material_requests,material_request_items,super_admin_audit,checkout_batches cascade;insert into checkout_batches(name) values('Regression batch');");
  await login(admin);
});

describe("cleaning-only checkout routing", () => {
  it("recognises only the five complete dirty descriptions and safe nonblank source lines", async () => {
    for (const description of ["Fan dirty", " TOILET   DIRTY. ", "Floor dirty", "WC dirty!", "Sink dirty"]) {
      expect((await db.query("select checkout_is_cleaning_only_defect($1) cleaning,checkout_is_repair_defect($1) repair", [description])).rows[0]).toEqual({cleaning:true,repair:false});
    }
    for (const description of [null,""," ","Unknown","Fan dirty and broken","Floor dirty and moldy","Sink clogged","Toilet leaking","Wall stain","Ceiling moldy","Fan dirty B812","Fan dirty\nWindow broken"]) {
      expect((await db.query("select checkout_is_cleaning_only_defect($1) cleaning,checkout_is_repair_defect($1) repair", [description])).rows[0]).toEqual({cleaning:false,repair:true});
    }
    expect((await db.query("select checkout_is_nonrepair_source(E'\n Fan dirty\nTOILET DIRTY.\r\n') safe,checkout_is_cleaning_only_source(E'No Defect\nFan dirty') cleaning,checkout_is_repair_defect('No Defect') repair")).rows[0]).toEqual({safe:true,cleaning:true,repair:false});
    for (const source of [null,"","\n  \r\n","Fan dirty\nUnknown","WC dirty\nCeiling moldy"]) {
      expect((await db.query<{safe:boolean}>("select checkout_is_nonrepair_source($1) safe", [source])).rows[0].safe).toBe(false);
    }
    expect((await db.query("select provolatile,prosecdef,proconfig from pg_proc where oid='public.checkout_is_repair_defect(text)'::regprocedure")).rows[0]).toEqual({provolatile:"i",prosecdef:false,proconfig:['search_path=""']});
    expect((await db.query("select has_function_privilege('anon','public.complete_checkout_cleaning(uuid,text)','execute') anon,has_function_privilege('authenticated','public.complete_checkout_cleaning(uuid,text)','execute') authenticated")).rows[0]).toEqual({anon:false,authenticated:true});
  });

  it("preserves the progress view schema, caller permissions and current RPC security modes", async () => {
    expect((await db.query("select column_name,data_type,udt_name from information_schema.columns where table_schema='public' and table_name='checkout_room_progress' order by ordinal_position")).rows).toEqual(originalProgressColumns);
    expect((await db.query("select reloptions from pg_class where oid='public.checkout_room_progress'::regclass")).rows[0]).toEqual({reloptions:["security_invoker=true"]});
    expect((await db.query("select has_table_privilege('anon','public.checkout_room_progress','select') anon,has_table_privilege('authenticated','public.checkout_room_progress','select') authenticated")).rows[0]).toEqual({anon:false,authenticated:true});
    const functions=(await db.query<{proname:string;prosecdef:boolean}>("select proname,prosecdef from pg_proc join pg_namespace n on n.oid=pronamespace where n.nspname='public' and proname in ('assign_checkout_cleaner','bulk_assign_checkout_rooms','checkout_housekeeping_queue','checkout_status_report','complete_checkout_cleaning','prepare_checkout_batch_close','super_admin_manage_checkout','sync_completed_painting_defects')")).rows;
    expect(Object.fromEntries(functions.map(fn=>[fn.proname,fn.prosecdef]))).toEqual({assign_checkout_cleaner:true,bulk_assign_checkout_rooms:false,checkout_housekeeping_queue:true,checkout_status_report:false,complete_checkout_cleaning:true,prepare_checkout_batch_close:true,super_admin_manage_checkout:true,sync_completed_painting_defects:false});
  });

  it("makes existing dirty-only records cleaner-ready immediately without changing records or No Defect behavior", async () => {
    const dirty=await addRoom(416,["Fan dirty","Toilet dirty"],{roomNo:"B416"});
    const mixed=await addRoom(417,["Fan dirty","Window handle broken"]);
    const blank=await addRoom(418,[],{source:""});
    const unknown=await addRoom(419,["Unknown"]);
    const noDefect=await addRoom(420,[],{source:"No Defect"});
    const incomplete=await addRoom(421,["Floor dirty"],{source:"Floor dirty\nWindow broken"});
    const original=await defects(dirty);
    const progress=(await db.query<{id:string;defect_count:number;remaining_count:number;progress_status:string;can_assign_cleaner:boolean;can_assign_maintenance:boolean}>("select id,defect_count,remaining_count,progress_status,can_assign_cleaner,can_assign_maintenance from checkout_room_progress order by id")).rows;
    expect(progress.find(row=>row.id===dirty)).toMatchObject({defect_count:0,remaining_count:0,progress_status:"cleaning_only_cleaner",can_assign_cleaner:true,can_assign_maintenance:false});
    expect(progress.find(row=>row.id===mixed)).toMatchObject({defect_count:1,remaining_count:1,can_assign_cleaner:false,can_assign_maintenance:true});
    expect(progress.find(row=>row.id===blank)?.can_assign_cleaner).toBe(false);
    expect(progress.find(row=>row.id===unknown)?.can_assign_cleaner).toBe(false);
    expect(progress.find(row=>row.id===incomplete)?.can_assign_cleaner).toBe(false);
    expect(progress.find(row=>row.id===noDefect)?.progress_status).toBe("no_defect_cleaner");
    const queue=(await db.query<{queue:{rooms:{id:string}[]}}>("select checkout_housekeeping_queue() queue")).rows[0].queue;
    expect(queue.rooms.map(room=>room.id).sort()).toEqual([dirty,noDefect].sort());
    const status=await report();
    expect(status.rooms.find(room=>room.id===dirty)).toMatchObject({maintenance_status:"Not required",cleaner_status:"Not handed to cleaning",repaired_at:null,cleaned_at:null});
    expect(status.rooms.find(room=>room.id===noDefect)?.maintenance_status).toBe("Awaiting inspection");
    expect(status.rooms.find(room=>room.id===incomplete)?.maintenance_status).toBe("Awaiting inspection");
    expect(status.maintenance_completed).toBe(0);expect(status.cleaner_completed).toBe(0);
    expect(await defects(dirty)).toEqual(original);
    expect((await db.query("select * from checkout_history")).rows).toHaveLength(0);
    await login(worker);
    expect((await db.query("select * from checkout_room_progress")).rows).toHaveLength(0);
  });

  it("assigns and completes actual cleaning with the original open findings, source details and photos intact", async () => {
    const room=await addRoom(812,["FAN DIRTY","WC DIRTY"]);
    await db.query("insert into checkout_photos(checkout_room_id,uploaded_by,storage_path) values($1,$2,'original-photo.jpg')",[room,admin]);
    const original=await defects(room), photos=(await db.query("select * from checkout_photos")).rows;
    await login(cleaner);
    await expect(db.query("select assign_checkout_cleaner($1,$2)",[room,cleaner])).rejects.toThrow("Not authorized");
    await login(coordinator);
    await expect(db.query("select assign_checkout_cleaner($1,$2)",[room,id(9)])).rejects.toThrow("active cleaner");
    await db.query("select assign_checkout_cleaner($1,$2)",[room,cleaner]);
    expect(await state(room)).toMatchObject({status:"cleaning",cleaner_id:cleaner,assigned_to:null,ready_at:null});
    await login(otherCleaner);
    await expect(db.query("select complete_checkout_cleaning($1)",[room])).rejects.toThrow("no longer assigned");
    await login(cleaner);
    await db.query("select complete_checkout_cleaning($1,'Cleaned all listed items')",[room]);
    expect(await state(room)).toMatchObject({status:"ready_for_occupancy",cleaner_id:cleaner});
    expect((await state(room)).ready_at).not.toBeNull();
    expect(await defects(room)).toEqual(original);
    expect((await db.query("select * from checkout_photos")).rows).toEqual(photos);
    await expect(db.query("select complete_checkout_cleaning($1)",[room])).rejects.toThrow("no longer assigned");
    await login(admin);
    const status=await report();
    expect(status.maintenance_completed).toBe(0);expect(status.maintenance_today).toBe(0);expect(status.cleaner_completed).toBe(1);
    expect(status.rooms[0]).toMatchObject({maintenance_status:"Not required",cleaner_status:"Completed",repaired_at:null});
    expect(status.rooms[0].cleaned_at).not.toBeNull();
  });

  it("keeps bulk assignment atomic and preserves the current active general-worker permissions", async () => {
    const first=await addRoom(426,["Sink dirty"]), mixed=await addRoom(427,["Floor dirty","Sink leaking"]), second=await addRoom(428,["Floor dirty"]);
    await expect(db.query("select bulk_assign_checkout_rooms($1,$2,'cleaner')",[[first,mixed],cleaner])).rejects.toThrow("not ready");
    expect((await state(first)).status).toBe("second_inspection");
    expect((await db.query("select * from checkout_history")).rows).toHaveLength(0);
    await expect(db.query("select bulk_assign_checkout_rooms($1,$2,'cleaner')",[[first,first],cleaner])).rejects.toThrow("unique rooms");
    await expect(db.query("select bulk_assign_checkout_rooms($1,$2,'maintenance')",[[first],worker])).rejects.toThrow("awaiting maintenance");
    for (const invalidWorker of [id(6),id(8)]) await expect(db.query("select bulk_assign_checkout_rooms($1,$2,'maintenance')",[[mixed],invalidWorker])).rejects.toThrow("active worker");
    await db.query("select bulk_assign_checkout_rooms($1,$2,'maintenance')",[[mixed],worker]);
    expect(await state(mixed)).toMatchObject({status:"rectification",assigned_to:worker});
    await db.query("select bulk_assign_checkout_rooms($1,$2,'cleaner')",[[first,second],cleaner]);
    expect((await state(first)).status).toBe("cleaning");expect((await state(second)).status).toBe("cleaning");
  });

  it("blocks unfinished real repairs and permits mixed-room cleaning after only the real repairs are rectified", async () => {
    const room=await addRoom(603,["Floor dirty","Window handle broken"],{status:"verification"});
    await expect(db.query("select assign_checkout_cleaner($1,$2)",[room,cleaner])).rejects.toThrow("no longer available");
    await db.query("update checkout_rooms set status='cleaning',cleaner_id=$2 where id=$1",[room,cleaner]);
    await login(cleaner);
    await expect(db.query("select complete_checkout_cleaning($1)",[room])).rejects.toThrow("unfinished defects");
    await login(admin);
    await expect(db.query("select super_admin_manage_checkout($1,'complete_cleaning','Completion check')",[room])).rejects.toThrow("unfinished repair defects");
    await db.query("update checkout_defects set status='rectified',rectified_at=now(),rectified_by=$2 where checkout_room_id=$1 and description='Window handle broken'",[room,worker]);
    await login(cleaner);
    await db.query("select complete_checkout_cleaning($1)",[room]);
    expect((await defects(room)).map(row=>({description:row.description,status:row.status}))).toEqual([{description:"Floor dirty",status:"open"},{description:"Window handle broken",status:"rectified"}]);
    await login(admin);
    expect((await report()).rooms[0]).toMatchObject({maintenance_status:"Completed",repair_percent:100,cleaner_status:"Completed"});
  });

  it("hands painting plus dirty work to cleaning and retains the active painting readiness guard and Super Admin audit", async () => {
    const room=await addRoom(614,["Ceiling moldy","Fan dirty"],{status:"rectification"});
    const task=id(700);
    await db.query("insert into checkout_paint_tasks(id,checkout_room_id,created_by,status,worker_name,completed_at) values($1,$2,$3,'completed','Painter',clock_timestamp())",[task,room,admin]);
    expect((await db.query<{count:number}>("select sync_completed_painting_defects($1) count",[task])).rows[0].count).toBe(1);
    expect((await state(room)).status).toBe("verification");
    expect((await defects(room)).map(row=>({description:row.description,status:row.status}))).toEqual([{description:"Ceiling moldy",status:"rectified"},{description:"Fan dirty",status:"open"}]);
    await db.query("select assign_checkout_cleaner($1,$2)",[room,cleaner]);
    await db.query("insert into checkout_paint_tasks(checkout_room_id,created_by,status,worker_name) values($1,$2,'in_progress','Painter')",[room,admin]);
    await login(cleaner);
    await expect(db.query("select complete_checkout_cleaning($1)",[room])).rejects.toThrow("Complete General Worker painting");
    await login(admin);
    await expect(db.query("select super_admin_manage_checkout($1,'complete_cleaning','Painting check')",[room])).rejects.toThrow("Complete General Worker painting");
    expect((await state(room)).status).toBe("cleaning");
    await db.query("update checkout_paint_tasks set status='cancelled' where checkout_room_id=$1 and status='in_progress'",[room]);
    await db.query("select super_admin_manage_checkout($1,'complete_cleaning','Cleaning verified')",[room]);
    expect((await state(room)).status).toBe("ready_for_occupancy");
    expect((await db.query("select operation,reason from super_admin_audit")).rows).toEqual([{operation:"complete_cleaning",reason:"Cleaning verified"}]);
  });

  it("requires actual cleaning and real repairs before End Batch while retaining open cleaning findings in its snapshot", async () => {
    const room=await addRoom(809,["Toilet dirty"]);
    await db.query("insert into checkout_photos(checkout_room_id,uploaded_by,storage_path) values($1,$2,'source-toilet.jpg')",[room,admin]);
    const batch=(await db.query<{id:string}>("select id from checkout_batches")).rows[0].id;
    await expect(db.query("select prepare_checkout_batch_close($1)",[batch])).rejects.toThrow("Complete all rooms");
    await db.query("select assign_checkout_cleaner($1,$2)",[room,cleaner]);
    await expect(db.query("select prepare_checkout_batch_close($1)",[batch])).rejects.toThrow("Complete all rooms");
    await login(cleaner);await db.query("select complete_checkout_cleaning($1)",[room]);await login(admin);
    const broken=await addRoom(810,["Window broken"],{status:"ready_for_occupancy"});
    await expect(db.query("select prepare_checkout_batch_close($1)",[batch])).rejects.toThrow("Complete all repair defects");
    await db.query("update checkout_defects set status='rectified' where checkout_room_id=$1",[broken]);
    const snapshot=(await db.query<{snapshot:{defects:{description:string;status:string}[];photos:{storage_path:string}[]}}>("select prepare_checkout_batch_close($1) snapshot",[batch])).rows[0].snapshot;
    expect(snapshot.defects.find(row=>row.description==="Toilet dirty")?.status).toBe("open");
    expect(snapshot.photos.some(photo=>photo.storage_path==="source-toilet.jpg")).toBe(true);
    expect((await defects(room))[0].status).toBe("open");
    expect((await db.query("select action from checkout_history where checkout_room_id=$1 and action='rectification_completed'",[room])).rows).toHaveLength(0);
  });
});
