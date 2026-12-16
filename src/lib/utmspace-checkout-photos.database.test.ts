// @vitest-environment node
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {expect,it} from "vitest";

const migration=(name:string)=>readFileSync(`supabase/migrations/${name}.sql`,"utf8");
const uid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const ref=(n:number)=>`KLGCR-COR-${String(n).padStart(8,"0")}`;
const room=(n:number)=>`10000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const photo=(n:number)=>`20000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const defect=(n:number)=>`30000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const pdfMeta=(sourceId:string)=>JSON.stringify({sourceId,filename:"example.pdf",label:"before",sourcePage:2,title:"private unapproved PDF title"});
const roomMeta=JSON.stringify({filename:"example.pdf",source:"UTMSPACE PDF",importId:uid(20)});
const pdfPath=(n:number)=>`pdf-import/${uid(3)}/${uid(20)}/${photo(n)}.jpg`;
const completionPath=(r:number,n:number,kind="completion")=>`${room(r)}/${kind}/${photo(n)}.jpg`;
const created="2026-12-16T02:00:00.000Z";

it("keeps original PDF and operational checkout evidence strictly scoped; no raw viewer paths, private locator or broader table grants",async()=>{
 const db=new PGlite();
 try{
   await db.exec(`
     create role anon;create role authenticated;create role service_role bypassrls;
     create schema auth;create schema storage;
     create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
     create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
     create table blocks(id integer primary key,code text);
     create table checkout_batches(id uuid primary key,state text);
     create table checkout_rooms(id uuid primary key,reference_no text,room_no text,block_id int,batch_id uuid,
       deleted_at timestamptz,batch_archived_at timestamptz,utmspace_pdf_source jsonb);
     create table checkout_defects(id uuid primary key,checkout_room_id uuid,description text,source text,
       utmspace_source_id text,work_scope text);
     create type checkout_photo_kind as enum('inspection','completion','cleaning');
     create table checkout_photos(id uuid primary key,checkout_room_id uuid,defect_id uuid,kind checkout_photo_kind,
       storage_path text,uploaded_by uuid,created_at timestamptz,utmspace_pdf_source jsonb);
     create table storage.objects(bucket_id text,name text,metadata jsonb);
     alter table checkout_photos enable row level security;
     alter table storage.objects enable row level security;
     insert into profiles values
       ('${uid(1)}','utmspace_viewer',true,null),
       ('${uid(2)}','utmspace_viewer',true,null),
       ('${uid(3)}','admin',true,null),
       ('${uid(4)}','utmspace_viewer',false,null),
       ('${uid(5)}','utmspace_viewer',true,now()),
       ('${uid(6)}','checkout_viewer',true,null);
     insert into blocks values(1,'A'),(2,'B'),(3,'C'),(4,'D');
     insert into checkout_batches values('${uid(10)}','active'),('${uid(11)}','closing'),('${uid(12)}','archived');
     insert into checkout_rooms values
       ('${room(1)}','${ref(1)}','A101',1,'${uid(10)}',null,null,'${roomMeta}'),
       ('${room(2)}','${ref(2)}','B101',2,'${uid(11)}',null,null,'${roomMeta}'),
       ('${room(3)}','${ref(3)}','C101',3,'${uid(10)}',null,null,'${roomMeta}'),
       ('${room(4)}','${ref(4)}','D101',4,'${uid(10)}',null,null,'${roomMeta}'),
       ('${room(5)}','${ref(5)}','A102',1,'${uid(12)}',null,null,'${roomMeta}'),
       ('${room(6)}','${ref(6)}','A103',1,'${uid(10)}',now(),null,'${roomMeta}'),
       ('${room(7)}','${ref(7)}','A104',1,'${uid(10)}',null,now(),'${roomMeta}'),
       ('${room(8)}','${ref(8)}','Corridor A101',1,'${uid(10)}',null,null,'${roomMeta}'),
       ('${room(9)}','${ref(9)}','A109',1,'${uid(10)}',null,null,'${roomMeta}'),
       ('${room(10)}','${ref(9)}','C109',3,'${uid(10)}',null,null,'${roomMeta}'),
       ('${room(11)}','${ref(11)}','A110',1,'${uid(10)}',null,null,null);
     insert into checkout_defects values
       ('${defect(1)}','${room(1)}','Wall damp','utmspace','SOURCE1','maintenance'),
       ('${defect(2)}','${room(1)}','Chair missing','utmspace','SOURCE2','utmspace_reference'),
       ('${defect(3)}','${room(2)}','Door broken','utmspace','SOURCE1','maintenance'),
       ('${defect(4)}','${room(1)}','PRIVATE resident details 0123456789','utmspace','SOURCE4','maintenance');
   `);
   // Consume the exact already-deployed helper definitions rather than imitating room or title validation.
   const scope=migration("20261215070001_utmspace_viewer_scope");
   await db.exec(scope.slice(scope.indexOf("create or replace function public.is_utmspace_identity"),scope.indexOf("-- Prevent direct SQL")));
   const operational=migration("20261215070002_utmspace_operational_views");
   await db.exec(operational.slice(operational.indexOf("create function public.utmspace_room_number"),operational.indexOf("create function public.utmspace_operational_metrics")));
   const register=migration("20261215090003_utmspace_checkout_defect_register");
   await db.exec(register.slice(register.indexOf("create function public.utmspace_checkout_defect_title"),register.indexOf("-- Preserve the approved timeline")));
   await db.exec(migration("20261216043001_utmspace_checkout_photo_scope"));

   type PhotoInput={n:number,r:number,d?:number,kind:"inspection"|"completion"|"cleaning",path:string,meta?:string,mime?:string,exists?:boolean,size?:number};
   const add=async(p:PhotoInput)=>{
     await db.query("insert into checkout_photos values($1,$2,$3,$4,$5,$6,$7,$8)",[photo(p.n),room(p.r),p.d?defect(p.d):null,p.kind,p.path,uid(3),created,p.meta??null]);
     if(p.exists!==false)await db.query("insert into storage.objects values('checkout-evidence',$1,$2)",[p.path,JSON.stringify({mimetype:p.mime??"image/jpeg",size:p.size??1000})]);
   };
   // Both operational and UTM-owned PDF report photos remain approved, even if
   // the original report's label is after/recheck; those aren't KLG completion.
   await add({n:1,r:1,d:1,kind:"inspection",path:pdfPath(1),meta:pdfMeta("SOURCE1")});
   await add({n:2,r:1,d:2,kind:"inspection",path:pdfPath(2),meta:pdfMeta("SOURCE2").replace('"before"','"after"')});
   await add({n:3,r:1,d:1,kind:"completion",path:completionPath(1,3)});
   await add({n:4,r:1,kind:"cleaning",path:completionPath(1,4,"cleaning")});
   await add({n:5,r:1,d:4,kind:"completion",path:completionPath(1,5)});
   await add({n:6,r:2,d:3,kind:"completion",path:completionPath(2,6)});
   // Reject internal inspection, incorrect mapping, forged source or import,
   // missing or incompatible object, reference-only completion and bad paths.
   await add({n:7,r:1,d:1,kind:"inspection",path:completionPath(1,7,"inspection")});
   await add({n:8,r:1,d:3,kind:"inspection",path:pdfPath(8),meta:pdfMeta("SOURCE1")});
   await add({n:9,r:1,d:1,kind:"inspection",path:pdfPath(9),meta:pdfMeta("SOURCE2")});
   await add({n:10,r:1,d:1,kind:"inspection",path:pdfPath(10).replace(uid(20),uid(21)),meta:pdfMeta("SOURCE1")});
   await add({n:11,r:1,d:1,kind:"inspection",path:pdfPath(11),meta:pdfMeta("SOURCE1").replace("example.pdf","other.pdf")});
   await add({n:12,r:1,d:1,kind:"completion",path:completionPath(2,12)});
   await add({n:13,r:1,d:1,kind:"completion",path:completionPath(1,13),exists:false});
   await add({n:14,r:1,d:1,kind:"completion",path:completionPath(1,14),mime:"text/html"});
   await add({n:15,r:1,d:2,kind:"completion",path:completionPath(1,15)});
   await add({n:16,r:1,d:1,kind:"completion",path:`${room(1)}/completion/../${photo(16)}.jpg`});
   await add({n:17,r:1,d:1,kind:"completion",path:completionPath(1,17),size:0});
   await add({n:18,r:1,d:1,kind:"inspection",path:pdfPath(18),meta:pdfMeta("SOURCE1").replace('"sourcePage":2','"sourcePage":"arbitrary private text"')});
   await add({n:19,r:1,d:1,kind:"completion",path:completionPath(1,19)});
   await add({n:20,r:3,kind:"completion",path:completionPath(1,19),exists:false}); // path collision across rooms
   for(const r of [3,4,5,6,7,8,9])await add({n:40+r,r,kind:"completion",path:completionPath(r,40+r)});

   for(const n of [1,2]) {
     await db.exec(`set app.uid='${uid(n)}';set role authenticated;`);
     const {rows}=await db.query<{id:string;kind:string;caption:string;created_at:Date}>("select * from public.utmspace_checkout_photos($1)",[ref(1)]);
     expect(rows.map(r=>Object.keys(r))).toEqual(Array(5).fill(["id","kind","caption","created_at"]));
     expect(rows.map(r=>r.id)).toEqual([1,2,3,4,5].map(photo));
     expect(rows.map(r=>r.kind)).toEqual(["original","original","completion","cleaning","completion"]);
     expect(rows.map(r=>r.caption)).toEqual(["Original PDF photo · Before · Page 2 · Wall damp","Original PDF photo · After · Page 2 · Chair missing","Completion photo · Wall damp","Cleaning completion photo","Completion photo"]);
     expect(JSON.stringify(rows)).not.toMatch(/example\.pdf|private|pdf-import|0123456789|storage_path|uploaded_by/i);
     expect((await db.query("select * from public.utmspace_checkout_photos($1)",[ref(2)])).rows).toHaveLength(1);
     for(const r of [3,4,5,6,7,8,9,11,90])
       expect((await db.query("select * from public.utmspace_checkout_photos($1)",[ref(r)])).rows).toEqual([]);
     await expect(db.query("select * from public.utmspace_checkout_photos($1)",["A101"])).rejects.toMatchObject({code:"22023"});
     await expect(db.query("select * from public.utmspace_checkout_photos_private($1)",[ref(1)])).rejects.toMatchObject({code:"42501"});
     await expect(db.query("select * from public.utmspace_checkout_photo_locator($1,$2,$3)",[ref(1),photo(1),uid(1)])).rejects.toMatchObject({code:"42501"});
     await expect(db.query("select * from public.checkout_photos")).rejects.toMatchObject({code:"42501"});
     await expect(db.query("select * from storage.objects")).rejects.toMatchObject({code:"42501"});
     await db.exec("reset role;");
   }
   for(const n of [3,4,5,6,7]) {
     await db.exec(`set app.uid='${uid(n)}';set role authenticated;`);
     await expect(db.query("select * from public.utmspace_checkout_photos($1)",[ref(1)])).rejects.toMatchObject({code:"42501"});
     await db.exec("reset role;");
   }
   await db.exec("set role anon;");
   await expect(db.query("select * from public.utmspace_checkout_photos($1)",[ref(1)])).rejects.toMatchObject({code:"42501"});
   await db.exec("reset role;set role service_role;");
   const locate=(r:number,p:number,v:number)=>db.query("select * from public.utmspace_checkout_photo_locator($1,$2,$3)",[ref(r),photo(p),uid(v)]);
   for(const v of [1,2]) {
     expect((await locate(1,1,v)).rows).toEqual([{bucket:"checkout-evidence",storage_path:pdfPath(1)}]);
     expect((await locate(1,3,v)).rows).toEqual([{bucket:"checkout-evidence",storage_path:completionPath(1,3)}]);
     expect((await locate(1,6,v)).rows).toEqual([]);
     expect((await locate(2,1,v)).rows).toEqual([]);
     for(const p of [7,8,9,10,11,12,13,14,15,16,17,18,19,20])expect((await locate(1,p,v)).rows).toEqual([]);
     for(const r of [3,4,5,6,7,8,9])expect((await locate(r,40+r,v)).rows).toEqual([]);
   }
   for(const v of [3,4,5,6,7])await expect(locate(1,1,v)).rejects.toMatchObject({code:"42501"});
   await expect(db.query("select * from public.utmspace_checkout_photos_private($1)",[ref(1)])).rejects.toMatchObject({code:"42501"});
 }finally{await db.close();}
},20000);
