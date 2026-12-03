// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
const migration=readFileSync('supabase/migrations/20261203070355_ai_allowance_additional_twenty_once.sql','utf8');
const admin='00000000-0000-0000-0000-000000000001';
async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
 insert into profiles values('${admin}','admin',true,null),('00000000-0000-0000-0000-000000000002','cleaner',true,null),('595974ab-c1c2-4c85-8742-2baef04b459b','maintenance_staff',true,null);
 `);
 await db.exec(readFileSync('docs/AI_ASSISTANT_BUDGET.sql','utf8'));
 await db.exec(readFileSync('supabase/migrations/20261102090145_utility_meter_ocr_access.sql','utf8'));
 await db.exec(`insert into klgcr_ai.requests(user_id,created_at,prompt_tokens,output_tokens,total_tokens,state)
 select '${admin}',now()-interval '2 days'-make_interval(secs=>n),100,20,120,case when n%7=0 then 'failed' else 'completed' end from generate_series(1,40)n;
 update klgcr_ai.budget set reserved_myr=20;`);
 return db;
}
it('adds exactly RM20 once while preserving the existing reservations, tokens, RLS and server-only ACLs',async()=>{
 const db=await setup();try{
 const before=await db.query(`select * from klgcr_ai.requests order by id`);
 const beforeAcl=await db.query(`select oid::regprocedure::text as name,proacl::text as acl,prosecdef,proconfig from pg_proc where proname in ('klgcr_ai_reserve','klgcr_ai_finish','klgcr_ai_usage') order by name`);
 await db.exec(migration);
 expect((await db.query<{usage:{reservedMyr:number;budgetMyr:number;requests:number}}>(`select klgcr_ai_usage() as usage`)).rows[0].usage).toMatchObject({reservedMyr:20,budgetMyr:40,requests:40});
 expect((await db.query(`select * from klgcr_ai.requests order by id`)).rows).toEqual(before.rows);
 expect((await db.query(`select oid::regprocedure::text as name,proacl::text as acl,prosecdef,proconfig from pg_proc where proname in ('klgcr_ai_reserve','klgcr_ai_finish','klgcr_ai_usage') order by name`)).rows).toEqual(beforeAcl.rows);
 const rls=await db.query<{relrowsecurity:boolean}>(`select relrowsecurity from pg_class where oid in ('klgcr_ai.budget'::regclass,'klgcr_ai.requests'::regclass)`);expect(rls.rows.every(row=>row.relrowsecurity)).toBe(true);
 await expect(db.exec(migration)).rejects.toThrow('policy changed');
 expect((await db.query(`select reserved_myr from klgcr_ai.budget`)).rows).toEqual([{reserved_myr:'20'}]);
 }finally{await db.close();}
},20000);
it('keeps the 10-second, 30-per-24-hour and lifetime40 limits, without a monthly reset',async()=>{
 const db=await setup();try{
 await db.exec(migration);
 const first=await db.query<{reservation:{budgetMyr:number;reservedMyr:number}}>(`select klgcr_ai_reserve('${admin}') as reservation`);
 expect(first.rows[0].reservation).toMatchObject({budgetMyr:40,reservedMyr:20.5});
 await expect(db.query(`select klgcr_ai_reserve('${admin}')`)).rejects.toThrow('wait 10');
 await db.exec(`update klgcr_ai.requests set created_at=now()-interval '1 hour' where created_at>now()-interval '1 day';
 insert into klgcr_ai.requests(user_id,created_at) select '${admin}',now()-interval '1 hour' from generate_series(1,29);`);
 await expect(db.query(`select klgcr_ai_reserve('${admin}')`)).rejects.toThrow('Daily limit reached');
 await db.exec(`update klgcr_ai.requests set created_at=now()-interval '1 year';update klgcr_ai.budget set reserved_myr=39.5;`);
 await db.query(`select klgcr_ai_reserve('${admin}')`);
 await expect(db.query(`select klgcr_ai_reserve('${admin}')`)).rejects.toThrow('RM40 budget reached');
 await expect(db.exec(`update klgcr_ai.budget set reserved_myr=40.5`)).rejects.toThrow('budget_reserved_myr_check');
 await expect(db.query(`select klgcr_ai_reserve('00000000-0000-0000-0000-000000000002')`)).rejects.toThrow('Access denied');
 for(const role of ['anon','authenticated'])for(const fn of ['klgcr_ai_reserve(uuid)','klgcr_ai_usage()']){
  expect((await db.query<{allowed:boolean}>(`select has_function_privilege($1,$2,'execute') as allowed`,[role,fn])).rows[0].allowed).toBe(false);
 }
 }finally{await db.close();}
},20000);
