// @vitest-environment node
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {beforeAll,beforeEach,afterAll,describe,it,expect} from "vitest";
import catalog from "./checkout-furniture-reference.json";
import {getCheckoutDefectResponsibility} from "./checkout-defect-responsibility";
import {checkoutResponsibilityFixture} from "@/test/checkout-responsibility-fixture";

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const admin=id(1),worker=id(5),cleaner=id(3);
const hash="f1f8dd0d68691c76f95b9709184dd657c8aefa8477839be756d4b1982eb969af";
const stage1=readFileSync("supabase/migrations/20261201044444_checkout_furniture_responsibility_scope.sql","utf8");
const activation=readFileSync("supabase/migrations/20261201044913_checkout_responsibility_scope_activation.sql","utf8");
let db:PGlite;
let additiveEvidence:{before:Record<string,unknown>;after:Record<string,unknown>};
const login=async(actor:string)=>{await db.exec(`set role authenticated;set app.uid='${actor}'`);};
async function room(roomNo:string,block="B",sourceHash=hash) {
 const result=await db.query<{id:string}>("insert into checkout_rooms(block_id,room_no,status,created_by,utmspace_pdf_source) values($1,$2,'rectification',$3,$4::jsonb) returning id",[block==="A"?1:2,roomNo,admin,JSON.stringify({fileHash:sourceHash})]);return result.rows[0].id;
}
async function finding(roomId:string,description:string,originalItem:string,scope="maintenance") {
 return (await db.query<{id:string;work_scope:string;utmspace_pdf_source:Record<string,unknown>}>("insert into checkout_defects(checkout_room_id,description,source,created_by,work_scope,utmspace_pdf_source) values($1,$2,'utmspace',$3,$4,$5::jsonb) returning *",[roomId,description,admin,scope,JSON.stringify({originalItem,originalFinding:"Original Malay",title:`${description} source title`,sourceId:"DF-2026-0001"})])).rows[0];
}
beforeAll(async()=>{
 db=new PGlite();await db.exec(checkoutResponsibilityFixture);
 for(const path of ["20261123081202_checkout_batches_reports.sql","20261130074555_checkout_cleaning_only_routing.sql","20261201041750_checkout_cleaning_only_eleven_categories.sql","20261120035152_checkout_cd_room_inspection.sql"])await db.exec(readFileSync(`supabase/migrations/${path}`,"utf8"));
 const legacyRoom=await room("B101");const legacy=(await db.query<{id:string}>("insert into checkout_defects(checkout_room_id,description,source,created_by,utmspace_pdf_source) values($1,'Wardrobe moldy','utmspace',$2,'{\"originalItem\":\"Almari\",\"originalFinding\":\"Original Malay\"}') returning id",[legacyRoom,admin])).rows[0];
 const before=(await db.query<Record<string,unknown>>("select * from checkout_defects where id=$1",[legacy.id])).rows[0];
 await db.exec(stage1);
 const after=(await db.query<Record<string,unknown>>("select * from checkout_defects where id=$1",[legacy.id])).rows[0];additiveEvidence={before,after};
 await db.exec("grant usage on schema public,auth to authenticated;grant select,insert,update on all tables in schema public to authenticated;revoke insert,update,delete on checkout_furniture_ownership_reference from authenticated;grant usage,select on all sequences in schema public to authenticated;");
},30_000);
afterAll(async()=>{await db?.close();});
beforeEach(async()=>{await db.exec("reset role;truncate checkout_rooms,checkout_defects,checkout_photos,checkout_history,checkout_paint_tasks,material_requests,material_request_items,inventory_issue_history,super_admin_audit,checkout_batches cascade;insert into checkout_batches(name) values('Responsibility tests');");await login(admin);});

async function seedAuditedReport() {
 await db.exec("reset role;alter table checkout_defects disable trigger set_checkout_defect_work_scope");
 try {
  const affected=["B101","B109","B112","B301","B331","B332","B417"];
  const numbers=[...affected,...Object.keys(catalog).filter(number=>number.startsWith("B")&&!affected.includes(number)).slice(0,43)];
  const rooms:string[]=[];for(const number of numbers)rooms.push(await room(number));
  const external=[
   [0,"Bookshelf moldy","Rak buku"],[0,"Wardrobe moldy","Almari"],[1,"Wardrobe moldy","Almari"],
   [2,"Wardrobe moldy","Almari"],[3,"Wardrobe moldy","Almari"],[4,"Wardrobe moldy","Almari"],
   [5,"Wardrobe moldy","Almari"],[6,"MATTRESS kotor","Tilam"],
  ] as const;
  for(const [index,description,item] of external)await finding(rooms[index],description,item);
  for(let index=0;index<172;index++)await finding(rooms[index%50],"Fan dirty","Kipas");
  for(let index=0;index<93;index++)await finding(rooms[index%39],"Ceiling moldy","Kebersihan Siling");
  for(let index=0;index<50;index++)await db.query("update checkout_rooms set status=$2::checkout_status,assigned_to=$3,cleaner_id=$4,utmspace_defects=(select string_agg(description,chr(10) order by id) from checkout_defects where checkout_room_id=$1) where id=$1",[rooms[index],index<39?"rectification":index<47?"cleaning":"second_inspection",index<39?worker:null,index>=39&&index<47?cleaner:null]);
  await db.query("insert into checkout_photos(checkout_room_id,kind,storage_path,uploaded_by,utmspace_pdf_source) values($1,'inspection','original-wardrobe.jpg',$2,'{\"title\":\"Wardrobe moldy B101\",\"label\":\"before\"}')",[rooms[0],admin]);
  return rooms;
 } finally {await db.exec("alter table checkout_defects enable trigger set_checkout_defect_work_scope");}
}

describe("trusted furniture responsibility catalog",()=>{
 it("adds only the logical default before activation, without changing existing source fields or metadata",()=>{
  expect(additiveEvidence.after).toEqual({...additiveEvidence.before,work_scope:"maintenance"});
 });
 it("matches all 2120 reference quantities and their August 2025 version to the approved 424-room JSON",async()=>{
  const actual=(await db.query<{block_code:string;room_no:string;item:string;klg_quantity:number;utmspace_quantity:number;reference_version:string}>("select * from checkout_furniture_ownership_reference order by room_no,item")).rows;
  const names=["Divan","Mattress","Chair","Wardrobe","Bookshelf"];
  const expected=Object.entries(catalog).flatMap(([roomNo,counts])=>names.map((item,i)=>({block_code:roomNo[0],room_no:roomNo,item,klg_quantity:counts[0][i],utmspace_quantity:counts[1][i],reference_version:"2025-08"}))).sort((a,b)=>a.room_no.localeCompare(b.room_no)||a.item.localeCompare(b.item));
  expect(actual).toHaveLength(2120);expect(actual).toEqual(expected);
 });
 it.each([
  ["B","B101","Wardrobe moldy","Almari"], ["B","B-101","Mattress missing","Inventori: Tilam"],
  [" block a "," 103 ","Wardrobe moldy"," INVENTORI : ALMARI PAKAIAN "],
  ["A","A-103","Bookshelf broken","Rak buku"],["B","B816","Wardrobe moldy","Almari"],
  ["A","A103","Table broken","Meja"],["A","A999","Chair broken","Kerusi"],
  ["B","B101","Wardrobe dirty","Almari"],["B","B101","Bed dirty","Katil"],
  ["B","B101","Ceiling moldy","Kebersihan Siling"],["B","B101","No Defect","Almari"],
 ])("matches the shared conservative scope for %s %s %s / %s",async(block,number,description,item)=>{
  const sql=(await db.query<{result:{work_scope:string;ownership_snapshot:unknown}}>("select checkout_derive_defect_scope($1,$2,$3,'utmspace',$4::jsonb,null) result",[block,number,description,JSON.stringify({originalItem:item})])).rows[0].result;
  expect(sql.work_scope).toBe(getCheckoutDefectResponsibility(block,number,{description,originalItem:item}).scope);
 });
 it("keeps contradictory source items under maintenance and keeps their ownership evidence for review",async()=>{
  const data={originalItem:"Almari",conflictingDetails:[{originalItem:"Kipas"}]};
  const sql=(await db.query<{result:{work_scope:string;ownership_snapshot:{needsOwnershipReview:boolean}}}>("select checkout_derive_defect_scope('B','B101','Wardrobe moldy','utmspace',$1::jsonb,null) result",[data])).rows[0].result;
  expect(sql.work_scope).toBe("maintenance");expect(sql.ownership_snapshot.needsOwnershipReview).toBe(true);
  expect(sql.work_scope).toBe(getCheckoutDefectResponsibility("B","B101",{description:"Wardrobe moldy",...data}).scope);
 });
 it("derives reference scope and overwrites incoming scope/snapshot claims while retaining original source text",async()=>{
  const r=await room("B101");const d=await finding(r,"Wardrobe moldy","Almari","housekeeping");
  expect(d.work_scope).toBe("utmspace_reference");
  expect(d.utmspace_pdf_source).toMatchObject({originalItem:"Almari",originalFinding:"Original Malay",work_scope:"utmspace_reference",ownership_snapshot:{status:"utmspace",basis:"inventory_reference",referenceVersion:"2025-08",item:"Wardrobe"}});
  const internal=await finding(r,"Ceiling moldy","Kebersihan Siling","utmspace_reference");expect(internal.work_scope).toBe("maintenance");
  expect((await db.query("select status,rectified_at,rectified_by from checkout_defects where id=$1",[d.id])).rows[0]).toEqual({status:"open",rectified_at:null,rectified_by:null});
 });
 it("does not let an assigned worker forge provenance or responsibility, while genuine rectification updates still succeed",async()=>{
  const r=await room("B101");await db.query("update checkout_rooms set assigned_to=$2 where id=$1",[r,worker]);
  const d=await finding(r,"Ceiling moldy","Kebersihan Siling");await login(worker);
  await expect(db.query("update checkout_defects set utmspace_pdf_source=jsonb_build_object('originalItem','Almari') where id=$1",[d.id])).rejects.toThrow("Administrator access");
  await expect(db.query("update checkout_defects set work_scope='utmspace_reference' where id=$1",[d.id])).rejects.toThrow("Administrator access");
  await expect(db.query("update checkout_defects set description='Fan dirty' where id=$1",[d.id])).rejects.toThrow("Administrator access");
  await db.query("update checkout_defects set status='rectified',rectified_at=now(),rectified_by=$2 where id=$1",[d.id,worker]);
  expect((await db.query("select status,work_scope from checkout_defects where id=$1",[d.id])).rows[0]).toEqual({status:"rectified",work_scope:"maintenance"});
  await expect(finding(r,"Wardrobe moldy","Almari")).rejects.toThrow("Administrator access");
 });
 it("restricts catalog reads to legitimate active checkout roles and permits no client catalog writes",async()=>{
  await expect(db.query("update checkout_furniture_ownership_reference set klg_quantity=0")).rejects.toThrow("permission denied");
  await login(worker);expect((await db.query("select item from checkout_furniture_ownership_reference")).rows).toHaveLength(2120);
  await login(id(6));expect((await db.query("select item from checkout_furniture_ownership_reference")).rows).toHaveLength(0);
  await db.exec("reset role;set role anon");await expect(db.query("select * from checkout_furniture_ownership_reference")).rejects.toThrow("permission denied");
 });
 it.each([2,"2"])("uses the actual stored native inspection owner key with quantity %s and rejects an unverified free-text owner claim",async quantity=>{
  const checklist:{b:string;room:string;items:{enabled:boolean;status:string;qty:number|string;defects:{type:string;qty:number|string;remark:string}[]}[][]}={b:"A",room:"A104",items:Array.from({length:5},()=>[{enabled:false,status:"good",qty:0,defects:[]},{enabled:false,status:"good",qty:0,defects:[]}])};
  checklist.items[3][1]={enabled:true,status:"defect",qty:quantity,defects:[{type:"Broken",qty:typeof quantity==="string"?"1":1,remark:"Door hinge"}]};
  await db.exec("reset role");await db.query("update profiles set username='fadhil' where id=$1",[cleaner]);await login(cleaner);
  const nativeId=id(999);const description="Wardrobe · UTMSPACE · Broken · Qty 1: Door hinge";
  await db.query("select submit_ab_checkout_inspection($1,'A','104',2,'Native test',$2::jsonb,$3::jsonb)",[nativeId,JSON.stringify(checklist),JSON.stringify([{description,photos:[]}])]);
  expect((await db.query<{work_scope:string;utmspace_pdf_source:Record<string,unknown>}>("select work_scope,utmspace_pdf_source from checkout_defects where checkout_room_id=$1",[nativeId])).rows[0]).toMatchObject({work_scope:"utmspace_reference",utmspace_pdf_source:{ownership_snapshot:{basis:"inspection_checklist",nativeKey:"f-3-1"}}});
  const claimed=await db.query<{work_scope:string}>("insert into checkout_defects(checkout_room_id,description,source,created_by) values($1,'Chair · UTMSPACE · Broken · Qty 1','second_inspection',$2) returning work_scope",[nativeId,cleaner]);expect(claimed.rows[0].work_scope).toBe("maintenance");
 });
});

describe("audited current-report responsibility activation",()=>{
 it("installs workflow+activation in order, classifies all273 and adds only8audits/7history entries without altering work or evidence",async()=>{
  await seedAuditedReport();
  const originals=(await db.query<Record<string,unknown>>("select * from checkout_defects order by id")).rows;
  const rooms=(await db.query("select * from checkout_rooms order by id")).rows;
  const photos=(await db.query("select * from checkout_photos order by id")).rows;
  await db.exec("begin");
  try {
   await db.exec(readFileSync("supabase/migrations/20261201044808_checkout_responsibility_workflow_scope.sql","utf8"));
   await db.exec(activation);await db.exec("commit");
  } catch(error) {await db.exec("rollback");throw error;}
  const classified=(await db.query<Record<string,unknown>>("select * from checkout_defects order by id")).rows;
  const counts=(await db.query("select work_scope,count(*) count from checkout_defects group by work_scope order by work_scope")).rows;
  expect(counts).toEqual([{work_scope:"housekeeping",count:172},{work_scope:"maintenance",count:93},{work_scope:"utmspace_reference",count:8}]);
  expect(classified.map(row=>{const value={...row};delete value.work_scope;const metadata={...(value.utmspace_pdf_source as Record<string,unknown>)};delete metadata.work_scope;delete metadata.ownership_snapshot;value.utmspace_pdf_source=metadata;return value;})).toEqual(originals.map(row=>{const value={...row};delete value.work_scope;return value;}));
  expect((await db.query("select * from checkout_rooms order by id")).rows).toEqual(rooms);
  expect((await db.query("select * from checkout_photos order by id")).rows).toEqual(photos);
  expect((await db.query("select * from super_admin_audit")).rows).toHaveLength(8);
  const history=(await db.query<{action:string;from_status:string;to_status:string}>("select * from checkout_history order by checkout_room_id")).rows;
  expect(history).toHaveLength(7);for(const entry of history){expect(entry.action).toBe("utmspace_furniture_reference_classified");expect(entry.to_status).toBe(entry.from_status);}
  const plainMetadata=classified.filter(row=>row.work_scope!=="utmspace_reference").map(row=>row.utmspace_pdf_source as Record<string,unknown>);
  expect(plainMetadata.every(metadata=>!Object.hasOwn(metadata,"work_scope")&&!Object.hasOwn(metadata,"ownership_snapshot"))).toBe(true);
  await db.exec(activation);
  expect((await db.query("select * from super_admin_audit")).rows).toHaveLength(8);
  expect((await db.query("select * from checkout_history")).rows).toHaveLength(7);
  expect((await db.query("select * from checkout_defects order by id")).rows).toEqual(classified);
 },20_000);
 it("fails closed when the audited findings change and rolls back the activation without source edits",async()=>{
  const rooms=await seedAuditedReport();
  await finding(rooms[0],"Window broken","Tingkap");
  const before=(await db.query("select * from checkout_defects order by id")).rows;
  await expect(db.exec(activation)).rejects.toThrow("Audited responsibility report changed");
  expect((await db.query("select * from checkout_defects order by id")).rows).toEqual(before);
  expect((await db.query("select * from super_admin_audit")).rows).toHaveLength(0);
  expect((await db.query("select * from checkout_history")).rows).toHaveLength(0);
 },20_000);
});
