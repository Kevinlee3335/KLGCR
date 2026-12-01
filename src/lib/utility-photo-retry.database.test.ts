// @vitest-environment node
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {afterAll,afterEach,beforeAll,beforeEach,expect,it} from "vitest";

const db=new PGlite();
const actor="00000000-0000-0000-0000-000000000001";
const staff="00000000-0000-0000-0000-000000000002";
const request="00000000-0000-0000-0000-000000000011";
const nextRequest="00000000-0000-0000-0000-000000000012";
const sourceRun="00000000-0000-0000-0000-000000000021";
const photo="data:image/jpeg;base64,YQ==",previousPhoto="data:image/jpeg;base64,Yg==";
let period:string;
const migration=()=>readFileSync("supabase/migrations/20261201082511_utility_meter_photo_retry.sql","utf8");
type Result={status:string;requestId?:string;reading?:number|null;revision?:number;errorCode?:string;meter?:Record<string,unknown>};

beforeAll(async()=>{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create function public.current_role() returns text language sql as $$select 'admin'::text$$;
 create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
 insert into profiles values('${actor}','admin',true,null),('${staff}','maintenance_staff',true,null);
 create table billing_preview_settings(id integer primary key,config jsonb not null,revision integer not null,updated_at timestamptz,updated_by uuid);`);
 for(const file of ["20261102050100_allow_server_utility_meter_photo_access.sql","20261102065115_utility_monthly_reading_archive.sql","20261111085257_scope_utility_meter_photo_readings.sql"])
  await db.exec(readFileSync(`supabase/migrations/${file}`,"utf8"));
 await db.exec(migration());
 period=(await db.query<{period:string}>("select to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM') period")).rows[0].period;
},30_000);
afterAll(async()=>db.close());
beforeEach(async()=>{
 await db.exec("begin");
 await db.query("insert into billing_preview_settings(id,config,revision) values(1,$1,2)",[{utilityPeriod:period,tenants:[{id:"keep"}],utilityAccounts:[
  {id:"a",first:"2020-01",meters:[{id:"e",unit:"kWh",serial:"E1",rate:.6,prev:10,curr:null,confirmed:false,photo,previousPhoto,currentDate:period+"-01",previousDate:"2020-01-01"}]},
  {id:"other",meters:[{id:"e",curr:77,confirmed:true}]},
 ]}]);
 await db.query("insert into utility_meter_photo_readings values($1,'a','e',$2,2,2,'unavailable',null)",[period,sourceRun]);
});
afterEach(async()=>db.exec("rollback"));
async function start(id=request,automatic=false,targetPeriod=period,user=actor){return (await db.query<{v:Result}>("select start_utility_meter_photo_retry($1,'a','e',$2,$3,$4) v",[targetPeriod,id,user,automatic])).rows[0].v}
async function finish(id=request,reading:number|null=55,status="read",error:string|null=null,user=actor){return (await db.query<{v:Result}>("select finish_utility_meter_photo_retry($1,$2,$3,$4,$5) v",[id,user,status,reading,error])).rows[0].v}
async function stored(){return (await db.query<{config:{utilityPeriod:string;tenants:unknown[];utilityAccounts:{meters:Record<string,unknown>[]}[]};revision:number}>("select config,revision from billing_preview_settings")).rows[0]}
async function editMeter(patch:Record<string,unknown>){const s=await stored();Object.assign(s.config.utilityAccounts[0].meters[0],patch);await db.query("update billing_preview_settings set config=$1,revision=revision+1 where id=1",[s.config]);}

it("uses existing evidence without another upload and records an unconfirmed suggestion in history",async()=>{
 const before=await stored();const claim=await start();
 expect(claim).toMatchObject({status:"claimed",requestId:request,meter:{photo,previousPhoto,curr:null}});
 expect(await stored()).toEqual(before);
 expect(await finish()).toMatchObject({status:"read",reading:55,revision:3});
 const after=await stored();expect(after.config.utilityAccounts[0].meters[0]).toEqual({...before.config.utilityAccounts[0].meters[0],curr:55,confirmed:false});
 expect(after.config.tenants).toEqual(before.config.tenants);expect(after.config.utilityAccounts[1]).toEqual(before.config.utilityAccounts[1]);
 expect((await db.query("select revision from utility_reading_revisions order by revision")).rows).toEqual([{revision:2},{revision:3}]);
 expect((await db.query("select run_id,status,reading from utility_meter_photo_readings")).rows).toEqual([{run_id:request,status:"read",reading:"55"}]);
 expect((await db.query("select source_run_id,status from utility_meter_photo_retries")).rows).toEqual([{source_run_id:sourceRun,status:"read"}]);
});

it("deduplicates active and completed request IDs and never reuses a key for another meter",async()=>{
 await start();expect(await start()).toMatchObject({status:"pending",requestId:request});
 expect(await start(nextRequest)).toMatchObject({status:"pending",requestId:request});
 expect((await db.query<{v:Result}>("select start_utility_meter_photo_retry($1,'other','e',$2,$3,false) v",[period,request,actor])).rows[0].v.status).toBe("request_mismatch");
 await finish();const before=await stored();expect(await start()).toMatchObject({status:"read",reading:55});
 expect(await finish(request,99)).toMatchObject({status:"read",reading:55});expect(await stored()).toEqual(before);
 expect((await db.query("select request_id from utility_meter_photo_retries")).rows).toHaveLength(1);
});

it("keeps every existing current number including zero and any confirmation",async()=>{
 for(const patch of [{curr:0},{curr:44},{curr:null,confirmed:true}]){
  await editMeter(patch);expect((await start()).status).toBe("kept");
  expect((await db.query("select * from utility_meter_photo_retries")).rows).toHaveLength(0);
 }
});

it.each([{curr:88},{confirmed:true},{photo:"data:image/jpeg;base64,Yw=="},{readingDigits:4},{currentDate:"2020-01-01"}])("rejects a newer meter edit while OCR is in flight: %j",async patch=>{
 await start();await editMeter(patch);const before=await stored();expect((await finish()).status).toBe("superseded");expect(await stored()).toEqual(before);
 expect((await db.query("select run_id,status from utility_meter_photo_readings")).rows).toEqual([{run_id:sourceRun,status:"unavailable"}]);
});

it("rejects an identical-photo retake by its changed source run ID",async()=>{
 await start();await db.query("update utility_meter_photo_readings set run_id=$1,status='pending'",[nextRequest]);
 expect((await finish()).status).toBe("superseded");expect((await stored()).config.utilityAccounts[0].meters[0].curr).toBeNull();
});

it("merges an unrelated account edit without losing it",async()=>{
 await start();const s=await stored();s.config.utilityAccounts[1].meters[0].curr=99;
 await db.query("update billing_preview_settings set config=$1,revision=revision+1 where id=1",[s.config]);
 expect(await finish()).toMatchObject({status:"read",revision:4});expect((await stored()).config.utilityAccounts[1].meters[0].curr).toBe(99);
});

it("requires actual current month, active account and a current-month JPEG",async()=>{
 expect((await start(request,false,"2020-01")).status).toBe("month_changed");
 await editMeter({currentDate:"2020-01-01"});expect((await start()).status).toBe("photo_missing");
 await editMeter({currentDate:period+"-01",photo:"bad"});expect((await start()).status).toBe("photo_missing");
 await editMeter({photo});const s=await stored();(s.config.utilityAccounts[0] as unknown as {first:string}).first="2999-01";
 await db.query("update billing_preview_settings set config=$1,revision=revision+1 where id=1",[s.config]);expect((await start()).status).toBe("meter_missing");
});

it("marks an expired claim superseded and its delayed result cannot overwrite a new run",async()=>{
 await start();await db.exec("update utility_meter_photo_retries set started_at=now()-interval '3 minutes'");
 expect((await start(nextRequest)).status).toBe("claimed");expect((await finish()).status).toBe("superseded");
 expect((await finish(nextRequest,66)).status).toBe("read");expect((await stored()).config.utilityAccounts[0].meters[0].curr).toBe(66);
});

it("bounds automatic retries per exact photo and allows an explicit Admin retry",async()=>{
 await start(request,true);await finish(request,null,"unavailable","budget");
 await start(nextRequest,true);await finish(nextRequest,null,"unavailable","budget");
 const third="00000000-0000-0000-0000-000000000013";
 expect((await start(third,true)).status).toBe("retry_limit");expect((await start(third,false)).status).toBe("claimed");
 expect(await finish(third,66)).toMatchObject({status:"read",reading:66});
});

it("retains private failure reasons and refuses unreliable, fractional or decreasing numbers",async()=>{
 await start();expect(await finish(request,null,"unavailable","budget")).toMatchObject({status:"unavailable",errorCode:"budget"});
 expect((await stored()).config.utilityAccounts[0].meters[0].curr).toBeNull();
 for(const [id,reading] of [[nextRequest,9],["00000000-0000-0000-0000-000000000013",55.5]] as const){
  await start(id);expect((await finish(id,reading)).status).toBe("manual");
 }
 expect((await stored()).config.utilityAccounts[0].meters[0].curr).toBeNull();
});

it("does not compete with a newly captured photo still being read",async()=>{
 await db.exec("update utility_meter_photo_readings set status='pending'");
 expect((await start()).status).toBe("pending");expect((await db.query("select * from utility_meter_photo_retries")).rows).toHaveLength(0);
});

it("restricts both RPCs and the private audit ledger to the server and checks the actor",async()=>{
 await db.exec("savepoint actor_check");
 await expect(start(request,false,period,staff)).rejects.toThrow("Access denied");await db.exec("rollback to savepoint actor_check");
 await expect(finish(request,55,"read",null,staff)).rejects.toThrow("Access denied");await db.exec("rollback to savepoint actor_check");
 for(const role of ["anon","authenticated"]){
  const rows=(await db.query<{allowed:boolean}>("select has_function_privilege($1,'start_utility_meter_photo_retry(text,text,text,uuid,uuid,boolean)','execute') allowed union all select has_function_privilege($1,'finish_utility_meter_photo_retry(uuid,uuid,text,numeric,text)','execute') allowed union all select has_table_privilege($1,'utility_meter_photo_retries','select') allowed",[role])).rows;
  expect(rows.every(r=>!r.allowed)).toBe(true);
 }
});
