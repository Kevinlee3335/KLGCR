// @vitest-environment node
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {it,expect} from "vitest";
import {checkoutResponsibilityFixture} from "@/test/checkout-responsibility-fixture";
const rows: string[][] = [
  [
    "A108",
    "DF-2026-1472",
    "Kebersihan Siling",
    "Bersawang",
    "ceiling spider net"
  ],
  [
    "A109",
    "DF-2026-1460",
    "Kebersihan Siling",
    "Bersawang",
    "Cobwebs on ceiling"
  ],
  [
    "A111",
    "DF-2026-1448",
    "Kebersihan Dinding",
    "Dinding Basah",
    "wall damp"
  ],
  [
    "A111",
    "DF-2026-1449",
    "Kebersihan Siling",
    "Bersawang",
    "Cobwebs on ceiling"
  ],
  [
    "A515",
    "DF-2026-1313",
    "Kebersihan Dinding",
    "Kotor & bersawang",
    "Cobwebs on ceiling"
  ],
  [
    "B816",
    "DF-2026-0845",
    "Paip Air",
    "PRESSURE AIR SLOW",
    "LOW WATER PRESSUREA"
  ],
  [
    "A506",
    "DF-2026-1304",
    "Kebersihan Siling",
    "Bersawang",
    "Cobwebs on ceiling"
  ],
  [
    "A616",
    "DF-2026-1285",
    "Kebersihan Siling",
    "Sawang",
    "Ceiling cobwebs present"
  ],
  [
    "A616",
    "DF-2026-1287",
    "Sinki",
    "Air slow",
    "SINK TAP LOW WATER PRESSURE"
  ],
  [
    "A408",
    "DF-2026-1348",
    "Paip Air",
    "Air slow",
    "SINK TAP LOW WATER PRESSURE"
  ],
  [
    "A507",
    "DF-2026-1328",
    "Kebersihan Dinding",
    "Bersawang",
    "Cobwebs on ceiling"
  ],
  [
    "A610",
    "DF-2026-1254",
    "Kebersihan Dinding",
    "Bersawang",
    "Cobwebs on ceiling"
  ],
  [
    "A610",
    "DF-2026-1255",
    "Kebersihan Siling",
    "Bersawang & Berlubang",
    "Cobwebs on ceiling"
  ],
  [
    "A702",
    "DF-2026-1182",
    "Kebersihan Dinding",
    "Bersawang",
    "Cobwebs on ceiling"
  ],
  [
    "A702",
    "DF-2026-1185",
    "Sinki",
    "Air slow",
    "SINK TAP LOW PRESSURE"
  ],
  [
    "A706",
    "DF-2026-1229",
    "Paip Air",
    "Air slow",
    "LOW WATER PREESURE"
  ],
  [
    "A724",
    "DF-2026-1174",
    "Kebersihan Lantai",
    "bersihkan",
    "FLOOR DIRTY"
  ],
  [
    "A716",
    "DF-2026-1213",
    "Kebersihan Dinding",
    "Bersawang",
    "Cobwebs on ceiling"
  ],
  [
    "A716",
    "DF-2026-1215",
    "Sinki",
    "Air slow",
    "LOW WATER PRESSURE"
  ],
  [
    "A808",
    "DF-2026-1147",
    "Kebersihan Lantai",
    "bersihkan",
    "FLOOR DIRTY"
  ],
  [
    "A808",
    "DF-2026-1150",
    "Kipas",
    "bersihkan",
    "FAN DIRTY"
  ],
  [
    "A813",
    "DF-2026-1155",
    "Kebersihan Lantai",
    "bersihkan",
    "FLOOR DIRTY"
  ],
  [
    "A813",
    "DF-2026-1158",
    "Kipas",
    "bersihkan",
    "FAN DIRTY"
  ],
  [
    "A818",
    "DF-2026-1161",
    "Kebersihan Lantai",
    "bersihkan",
    "FLOOR DIRTY"
  ],
  [
    "A818",
    "DF-2026-1164",
    "Kipas",
    "bersihkan",
    "FAN DIRTY"
  ]
];
const migration = (name:string)=>readFileSync(`supabase/migrations/${name}.sql`,"utf8");
it("corrects the 71-room source with audited split evidence and safe idempotent recovery",async()=>{
 const db=new PGlite();
 try {
 await db.exec(checkoutResponsibilityFixture);
 for(const name of ["20261123081202_checkout_batches_reports","20261130074555_checkout_cleaning_only_routing","20261201041750_checkout_cleaning_only_eleven_categories","20261120035152_checkout_cd_room_inspection","20261201044444_checkout_furniture_responsibility_scope","20261201044808_checkout_responsibility_workflow_scope"])await db.exec(migration(name));
 await db.exec("alter table checkout_defects add column utmspace_source_id text,add column utmspace_source_key text;alter table checkout_defects disable trigger set_checkout_defect_work_scope;");
 const admin="00000000-0000-4000-8000-000000000001",worker="00000000-0000-4000-8000-000000000005";
 await db.query("select set_config('app.uid',$1,false)",[admin]);
 const roomIds=new Map<string,string>();const names=[...new Set(rows.map(r=>r[0]).filter(r=>r.startsWith("A")))];
 for(let n=0;names.length<71;n++)names.push(`A9${String(n).padStart(2,"0")}`);names.push("B816");
 for(const room of names){const fileHash=room.startsWith("A")?"7a7f7e6ae66ae1b27927ae2d5981fba69a32c445291accbe8b75226d557f40fe":"f1f8dd0d68691c76f95b9709184dd657c8aefa8477839be756d4b1982eb969af";
 const result=await db.query<{id:string}>("insert into checkout_rooms(block_id,room_no,status,assigned_to,created_by,utmspace_pdf_source) values($1,$2,'rectification',$3,$4,$5) returning id",[room.startsWith("A")?1:2,room,worker,admin,{fileHash}]);roomIds.set(room,result.rows[0].id);}
 for(const [room,sourceId,originalItem,originalFinding,description] of rows){const metadata={sourceId,originalItem,originalFinding,description,title:`${description} ${room}`};
 await db.query("insert into checkout_defects(checkout_room_id,description,source,created_by,utmspace_source_id,utmspace_source_key,utmspace_pdf_source) values($1,$2,'utmspace',$3,$4,$5,$6)",[roomIds.get(room),description,admin,sourceId,`${room}:${sourceId}`,metadata]);}
 await db.query("insert into checkout_photos(checkout_room_id,defect_id,kind,storage_path,uploaded_by,utmspace_pdf_source) select checkout_room_id,id,'inspection','private/original.jpg',$1,jsonb_build_object('title',utmspace_pdf_source->>'title','sourceId',utmspace_source_id) from checkout_defects where utmspace_source_id='DF-2026-1255'",[admin]);
 await db.exec("update checkout_rooms r set utmspace_defects=(select string_agg(d.description,E'\\n' order by d.id) from checkout_defects d where d.checkout_room_id=r.id);alter table checkout_defects enable trigger set_checkout_defect_work_scope;");
 const before=(await db.query<{id:string;description:string;utmspace_pdf_source:Record<string,unknown>}>("select * from checkout_defects order by id")).rows;
 await db.exec(migration("20261203044313_checkout_cobwebs_and_confirmed_translations"));
 const correction=migration("20261203044451_checkout_active_cobweb_wording_correction");
 await db.exec(correction);
 const after=(await db.query<{id:string;description:string;work_scope:string;status:string;utmspace_pdf_source:Record<string,unknown>}>("select * from checkout_defects order by id")).rows;
 expect(after).toHaveLength(26);
 for(const old of before){const next=after.find(d=>d.id===old.id)!;expect(next.status).toBe("open");
 const {description:_a,title:_b,work_scope:_c,...source}=next.utmspace_pdf_source;
 const {description:_d,title:_e,work_scope:_f,...original}=old.utmspace_pdf_source;expect(source).toEqual(original);}
 expect(after.filter(d=>d.description==="Cobwebs on ceiling")).toHaveLength(11);
 expect(after.filter(d=>d.description==="Low water pressure")).toHaveLength(6);
 expect(after.find(d=>d.description==="Ceiling hole")).toMatchObject({work_scope:"maintenance",status:"open"});
 expect(after.find(d=>d.utmspace_pdf_source.splitFromDefectId)).toMatchObject({work_scope:"housekeeping",status:"open"});
 const photos=(await db.query<{storage_path:string}>("select * from checkout_photos order by id")).rows;expect(photos).toHaveLength(2);expect(photos.every(p=>p.storage_path==="private/original.jpg")).toBe(true);
 const a610=(await db.query<{utmspace_defects:string}>("select utmspace_defects from checkout_rooms where room_no='A610'")).rows[0];
 expect(a610.utmspace_defects.split("\n").filter(s=>s==="Ceiling hole")).toHaveLength(1);
 expect(a610.utmspace_defects.split("\n").filter(s=>s==="Cobwebs on ceiling")).toHaveLength(2);
 expect((await db.query("select status,assigned_to from checkout_rooms where room_no='A506'")).rows[0]).toEqual({status:"second_inspection",assigned_to:null});
 const history=(await db.query("select * from checkout_history order by id")).rows;expect(history.length).toBeGreaterThan(0);
 await db.exec(correction);expect((await db.query("select * from checkout_defects order by id")).rows).toEqual(after);expect((await db.query("select * from checkout_photos order by id")).rows).toEqual(photos);expect((await db.query("select * from checkout_history order by id")).rows).toEqual(history);
 }finally{await db.close();}
},30000);
