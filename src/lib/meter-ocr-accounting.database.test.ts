// @vitest-environment node
// Disposable database only; no provider requests or hosted writes.
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {expect,it} from "vitest";

const admin="00000000-0000-0000-0000-000000000001";
const staff="595974ab-c1c2-4c85-8742-2baef04b459b";
async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table public.profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
 insert into profiles values('${admin}','admin',true,null),('${staff}','maintenance_staff',true,null),
 ('00000000-0000-0000-0000-000000000002','maintenance_staff',true,null);`);
 await db.exec(readFileSync("docs/AI_ASSISTANT_BUDGET.sql","utf8"));
 await db.exec(readFileSync("supabase/migrations/20261102090145_utility_meter_ocr_access.sql","utf8"));
 await db.exec(readFileSync("supabase/migrations/20261201082557_meter_ocr_token_accounting.sql","utf8"));
 return db;
}
async function reserve(db:PGlite,user=admin){return (await db.query<{r:{id:string}}>("select klgcr_meter_ocr_reserve($1) r",[user])).rows[0].r.id}
async function budget(db:PGlite){return Number((await db.query<{n:string}>("select reserved_myr n from klgcr_ai.budget")).rows[0].n)}
async function finish(db:PGlite,id:string,{known=true,state="completed",prompt=1000,output=50,total=1050}:{known?:boolean;state?:string;prompt?:number;output?:number;total?:number}={}){
 return (await db.query<{r:{settled:boolean;estimatedMyr:number|null}}>("select klgcr_meter_ocr_finish($1,$2,$3,$4,$5,null,$6) r",[id,prompt,output,total,state,known])).rows[0].r;
}

it("settles meter usage once, includes thinking output, keeps old token evidence, and preserves chat accounting",async()=>{
 const db=await setup();try{
  const id=await reserve(db);expect(await budget(db)).toBe(.5);
  const settled=await finish(db,id);expect(settled).toEqual({settled:true,estimatedMyr:.002125});
  expect(await budget(db)).toBe(.002125);
  const row=(await db.query<{r:Record<string,unknown>}>("select to_jsonb(r) r from klgcr_ai.requests r where id=$1",[id])).rows[0].r;
  expect(row).toMatchObject({prompt_tokens:1000,output_tokens:50,total_tokens:1050,reserved_myr:.5,estimated_myr:.002125,purpose:"meter_ocr",model:"gemini-3.5-flash-lite",accounting_version:"flash-lite-20261201-rm5-estimate"});
  await finish(db,id,{prompt:2000,output:100,total:2100});expect(await budget(db)).toBe(.002125);
  await db.exec("update klgcr_ai.requests set created_at=now()-interval '11 seconds'");
  const chat=(await db.query<{r:{id:string}}>("select klgcr_ai_reserve($1) r",[admin])).rows[0].r.id;
  await db.query("select klgcr_ai_finish($1,1000,50,1050,'completed')",[chat]);
  expect(await budget(db)).toBe(.502125);
  await expect(finish(db,chat)).rejects.toThrow("Invalid meter reservation");
 }finally{await db.close()}
},20000);

it("retains conservative holds for unknown, incoherent, zero, or unexpectedly costly token usage",async()=>{
 const db=await setup();try{
  let count=0;
  for(const options of [{known:false,state:"timeout"},{total:1049},{prompt:0,output:0,total:0},{prompt:1000000,output:10000,total:1010000}]){
   await db.exec("update klgcr_ai.requests set created_at=now()-interval '11 seconds'");
   const id=await reserve(db);expect((await finish(db,id,options)).settled).toBe(false);count++;
   expect(await budget(db)).toBe(count*.5);
   // A later duplicate cannot change the settled/unknown outcome or free a hold.
   await finish(db,id);expect(await budget(db)).toBe(count*.5);
  }
 }finally{await db.close()}
},20000);

it("preserves the RM20 lifetime ceiling, daily limit, shared spacing, and exact designated staff authorization",async()=>{
 const db=await setup();try{
  await expect(reserve(db,"00000000-0000-0000-0000-000000000002")).rejects.toThrow("Access denied");
  const id=await reserve(db,staff);await expect(reserve(db,staff)).rejects.toThrow("wait 10 seconds");
  await db.exec(`update profiles set is_active=false where id='${staff}'`);
  await expect(reserve(db,staff)).rejects.toThrow("Access denied");
  await db.exec("update klgcr_ai.budget set reserved_myr=19.5");
  await reserve(db);expect(await budget(db)).toBe(20);await expect(reserve(db)).rejects.toThrow("RM20 budget reached");
  await finish(db,id);expect(await budget(db)).toBe(19.502125);
  // Settlement does not reset time or daily request limits.
  await db.exec(`update klgcr_ai.budget set reserved_myr=19;update klgcr_ai.requests set created_at=now()-interval '11 seconds';
   insert into klgcr_ai.requests(user_id,created_at) select '${admin}',now()-interval '1 hour' from generate_series(1,29)`);
  await expect(reserve(db)).rejects.toThrow("Daily limit reached");
 }finally{await db.close()}
},20000);

it("denies browser roles all meter accounting and reconciliation functions",async()=>{
 const db=await setup();try{
  for(const role of ["anon","authenticated"]){
   for(const fn of ["public.klgcr_meter_ocr_reserve(uuid)","public.klgcr_meter_ocr_finish(uuid,integer,integer,integer,text,text,boolean)","public.klgcr_reconcile_meter_ocr_usage(jsonb,text)"]){
    const result=await db.query<{allowed:boolean}>("select has_function_privilege($1,$2,'execute') allowed",[role,fn]);expect(result.rows[0].allowed).toBe(false);
   }
  }
  expect((await db.query<{allowed:boolean}>("select has_function_privilege('service_role','public.klgcr_meter_ocr_reserve(uuid)','execute') allowed")).rows[0].allowed).toBe(true);
 }finally{await db.close()}
},20000);

it("reconciles only an explicit vetted legacy manifest, leaves original tokens/state untouched, and is idempotent",async()=>{
 const db=await setup();try{
  const id=(await db.query<{r:{id:string}}>("select klgcr_ai_reserve($1) r",[admin])).rows[0].r.id;
  await db.query("select klgcr_ai_finish($1,1255,66,1321,'completed')",[id]);
  const manifest=[{id,prompt:1255,output:66,total:1321,state:"completed"}];
  await expect(db.query("select klgcr_reconcile_meter_ocr_usage($1::jsonb,'unknown')",[JSON.stringify(manifest)])).rejects.toThrow("Unverified accounting model");
  const r=(await db.query<{r:{settledRequests:number;releasedEstimateMyr:number}}>("select klgcr_reconcile_meter_ocr_usage($1::jsonb,'gemini-3.5-flash-lite') r",[JSON.stringify(manifest)])).rows[0].r;
  expect(r.settledRequests).toBe(1);expect(r.releasedEstimateMyr).toBe(.497292);expect(await budget(db)).toBe(.002708);
  const evidence=(await db.query<{r:Record<string,unknown>}>("select to_jsonb(r) r from klgcr_ai.requests r where id=$1",[id])).rows[0].r;
  expect(evidence).toMatchObject({state:"completed",prompt_tokens:1255,output_tokens:66,total_tokens:1321,reserved_myr:.5,purpose:"legacy_reconciled",estimated_myr:.002708});
  const again=(await db.query<{r:{settledRequests:number}}>("select klgcr_reconcile_meter_ocr_usage($1::jsonb,'gemini-3.5-flash-lite') r",[JSON.stringify(manifest)])).rows[0].r;
  expect(again.settledRequests).toBe(0);expect(await budget(db)).toBe(.002708);
 }finally{await db.close()}
},20000);

it("rolls back an entire reconciliation if any source changed or usage is unknown",async()=>{
 const db=await setup();try{
  const ids=(await db.query<{id:string}>(`insert into klgcr_ai.requests(user_id,state,prompt_tokens,output_tokens,total_tokens)
   values('${admin}','completed',1000,50,1050),('${admin}','failed',0,0,0) returning id`)).rows.map(r=>r.id);
  await db.exec("update klgcr_ai.budget set reserved_myr=1");
  const valid={id:ids[0],prompt:1000,output:50,total:1050,state:"completed"};
  const bad={id:ids[1],prompt:0,output:0,total:0,state:"failed"};
  await expect(db.query("select klgcr_reconcile_meter_ocr_usage($1::jsonb,'gemini-3.5-flash-lite')",[JSON.stringify([valid,bad])])).rejects.toThrow("Reconciliation source changed or usage unknown");
  expect(await budget(db)).toBe(1);expect((await db.query("select id from klgcr_ai.requests where estimated_myr is not null")).rows).toHaveLength(0);
  await expect(db.query("select klgcr_reconcile_meter_ocr_usage($1::jsonb,'gemini-3.5-flash-lite')",[JSON.stringify([valid,{...valid}])])).rejects.toThrow("Duplicate reconciliation request");
  await expect(db.query("select klgcr_reconcile_meter_ocr_usage($1::jsonb,'gemini-3.5-flash-lite')",[JSON.stringify([{...valid,total:1051}])])).rejects.toThrow("Reconciliation source changed or usage unknown");
 }finally{await db.close()}
},20000);
