// @vitest-environment node
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {expect,it} from "vitest";
import type {ManagementBudgetReservation,ManagementBudgetUsage} from "./ai-management-budget";
it("isolates two-agent accounting, denies other roles, preserves unknown holds, enforces daily/monthly limits and rolls MYT months",async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema klgcr_ai;create table klgcr_ai.budget(id int, reserved_myr numeric);insert into klgcr_ai.budget values(1,40);
    set timezone='America/Los_Angeles';`);
  await db.exec(readFileSync("supabase/migrations/20261223081736_ai_management_monitoring.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261223081737_ai_monthly_management_budget.sql","utf8"));
  const reserve=async(feature:string,key:string,actor:string|null=null)=>(await db.query<{v:ManagementBudgetReservation}>(
   "select klgcr_ai_monthly_reserve($1,$2,$3) v",[feature,key,actor])).rows[0].v;
  const usage=async()=>(await db.query<{v:ManagementBudgetUsage}>("select klgcr_ai_monthly_usage() v")).rows[0].v;
  const finish=async(id:string,prompt:number,output:number,total:number,state="completed")=>(await db.query<{v:boolean}>(
   "select klgcr_ai_monthly_finish($1,$2,$3,$4,$5) v",[id,prompt,output,total,state])).rows[0].v;
  const id=(r:ManagementBudgetReservation)=>{if(!r.ok)throw Error(r.reason);return r.id;};
  const month=(await db.query<{v:string}>("select to_char(clock_timestamp() at time zone 'Asia/Kuala_Lumpur','YYYY-MM') v")).rows[0].v;
  expect(await usage()).toMatchObject({month,budgetMyr:15,availableMyr:15,requests:0});
  for(const role of ["anon","authenticated","service_role"]){
   for(const fn of ["public.klgcr_ai_monthly_reserve(text,text,uuid)","public.klgcr_ai_monthly_finish(uuid,integer,integer,integer,text)","public.klgcr_ai_monthly_usage()"]){
    expect((await db.query<{v:boolean}>("select has_function_privilege($1,$2,'execute') v",[role,fn])).rows[0].v).toBe(role==="service_role");
   }
   expect((await db.query<{v:boolean}>("select has_schema_privilege($1,'klgcr_ai_monthly','USAGE') v",[role])).rows[0].v).toBe(false);
   expect((await db.query<{v:boolean}>("select has_table_privilege($1,'public.ai_management_checks','SELECT') v",[role])).rows[0].v).toBe(role==="service_role");
  }
  await db.exec("set role service_role");
  await expect(db.query("select * from klgcr_ai_monthly.requests")).rejects.toThrow("permission denied");
  expect(await reserve("meter_ocr","meter")).toMatchObject({ok:false,reason:"invalid"});
  expect(await reserve("manager","human","00000000-0000-0000-0000-000000000001")).toMatchObject({ok:false,reason:"access_denied"});
  const m=await reserve("manager","daily"), i=await reserve("it","incident");
  expect(m).toMatchObject({ok:true,holdMyr:1,month});
  expect(await reserve("manager","daily")).toMatchObject({ok:false,reason:"duplicate"});
  expect(await finish(id(m),10000,2000,12000)).toBe(true);
  expect(await finish(id(m),10000,2000,12000)).toBe(false);
  expect(await finish(id(i),0,0,0,"failed")).toBe(false);
  expect(await usage()).toMatchObject({heldMyr:1,estimatedMyr:0.04,availableMyr:13.96,requests:2,byFeature:{manager:{estimatedMyr:0.04},it:{heldMyr:1}}});
  expect(await reserve("manager","second")).toMatchObject({ok:true});
  expect(await reserve("manager","third")).toMatchObject({ok:false,reason:"daily_limit"});
  await db.exec("reset role");
  expect((await db.query("select reserved_myr::int from klgcr_ai.budget")).rows).toEqual([{reserved_myr:40}]);
  await db.exec(`update klgcr_ai_monthly.requests set month=month-interval '1 month',created_at=clock_timestamp()-interval '1 month';`);
  expect(await usage()).toMatchObject({requests:0,availableMyr:15});
  expect(await reserve("manager","daily")).toMatchObject({ok:false,reason:"duplicate"});
  // Historical fixture slots hold 14 MYR in the current period; one new call can fit.
  await db.exec(`insert into klgcr_ai_monthly.requests(feature,request_key,month,hold_myr,created_at)
    select 'manager','fixture-'||n,date_trunc('month',clock_timestamp() at time zone 'Asia/Kuala_Lumpur')::date,1,clock_timestamp()-interval '1 day' from generate_series(1,14)n;`);
  const attempts=await Promise.all([reserve("manager","last-a"),reserve("it","last-b"),reserve("manager","last-c")]);
  expect(attempts.filter(r=>r.ok)).toHaveLength(1);
  expect(attempts.filter(r=>!r.ok)).toEqual([{ok:false,reason:"budget_exhausted"},{ok:false,reason:"budget_exhausted"}]);
  expect(await usage()).toMatchObject({heldMyr:15,availableMyr:0,requests:15});
  expect(await finish(id(attempts.find(r=>r.ok)!),0,1000000,1000000)).toBe(true);
  expect(await usage()).toMatchObject({reviewRequired:true,availableMyr:0});
  expect(await reserve("it","after-overflow")).toMatchObject({ok:false,reason:"review_required"});
 }finally{await db.close();}
},30000);
