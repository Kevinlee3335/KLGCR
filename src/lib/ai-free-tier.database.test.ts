// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
const admin='00000000-0000-0000-0000-000000000001';
const cleaner='00000000-0000-0000-0000-000000000002';
const meterStaff='595974ab-c1c2-4c85-8742-2baef04b459b';
const usage=async(db:PGlite)=>(await db.query<{usage:Record<string,unknown>}>('select klgcr_ai_usage() as usage')).rows[0].usage;
async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
 insert into profiles values('${admin}','admin',true,null),('${cleaner}','cleaner',true,null),('${meterStaff}','maintenance_staff',true,null);
 `);
 for(const file of ['docs/AI_ASSISTANT_BUDGET.sql','supabase/migrations/20261102090145_utility_meter_ocr_access.sql','supabase/migrations/20261203070355_ai_allowance_additional_twenty_once.sql'])await db.exec(readFileSync(file,'utf8'));
 await db.exec(`insert into klgcr_ai.requests(user_id,created_at,prompt_tokens,output_tokens,total_tokens,state)
 select '${admin}',now()-interval '2 days'-make_interval(secs=>n),100,20,120,case when n%7=0 then 'failed' else 'completed' end from generate_series(1,80)n;
 update klgcr_ai.budget set reserved_myr=40;`);
 return db;
}
const migration=readFileSync('supabase/migrations/20270102052000_ai_free_tier_meter_priority.sql','utf8');
it('removes lifetime monetary cap and preserves every historical request, token, counter and privilege',async()=>{
 const db=await setup();try{
 const before=await db.query('select id,user_id,created_at,reserved_myr,prompt_tokens,output_tokens,total_tokens,state from klgcr_ai.requests order by id');
 await expect(db.query('select klgcr_ai_reserve($1)',[admin])).rejects.toThrow('RM40 budget reached');
 await db.exec(migration);
 expect(await usage(db)).toMatchObject({budgetMyr:null,freeTier:true,reservedMyr:40,requests:80,tokens:9600});
 expect((await db.query('select id,user_id,created_at,reserved_myr,prompt_tokens,output_tokens,total_tokens,state from klgcr_ai.requests order by id')).rows).toEqual(before.rows);
 const reservation=(await db.query<{reservation:{id:string}}>('select klgcr_ai_reserve($1) as reservation',[admin])).rows[0].reservation;
 expect(reservation).toMatchObject({freeTier:true,budgetMyr:null,reservedMyr:40});
 await db.query('select klgcr_ai_finish($1,10,5,15,$2)',[reservation.id,'completed']);
 expect(await usage(db)).toMatchObject({reservedMyr:40,requests:81,tokens:9615});
 expect((await db.query('select reserved_myr,request_class from klgcr_ai.requests where id=$1',[reservation.id])).rows).toEqual([{reserved_myr:'0',request_class:'general'}]);
 for(const role of ['anon','authenticated'])for(const fn of ['public.klgcr_ai_reserve(uuid)','public.klgcr_ai_reserve_meter(uuid)','public.klgcr_ai_usage()','klgcr_ai.reserve_free_request(uuid,text)'])expect((await db.query<{allowed:boolean}>('select has_function_privilege($1,$2,\'execute\') as allowed',[role,fn])).rows[0].allowed).toBe(false);
 for(const fn of ['public.klgcr_ai_reserve(uuid)','public.klgcr_ai_reserve_meter(uuid)','public.klgcr_ai_usage()'])expect((await db.query<{allowed:boolean}>("select has_function_privilege('service_role',$1,'execute') as allowed",[fn])).rows[0].allowed).toBe(true);
 const rls=await db.query<{enabled:boolean}>("select relrowsecurity as enabled from pg_class where oid in ('klgcr_ai.budget'::regclass,'klgcr_ai.requests'::regclass)");
 expect(rls.rows.every(row=>row.enabled)).toBe(true);
 await expect(db.query('select klgcr_ai_reserve_meter($1)',[cleaner])).rejects.toThrow('Access denied');
 await expect(db.query('select klgcr_ai_reserve_meter($1)',[admin])).rejects.toThrow('Please wait 10 seconds');
 }finally{await db.close()}
},20000);
it('retains general anti-abuse protection and allows 24 meter photos after exhausting the separate general-user window',async()=>{
 const db=await setup();try{
 await db.exec(migration);
 await db.query(`insert into klgcr_ai.requests(user_id,created_at,reserved_myr,request_class) select $1,now()-interval '1 hour',0,'general' from generate_series(1,30)`,[admin]);
 await expect(db.query('select klgcr_ai_reserve($1)',[admin])).rejects.toThrow('Daily limit reached');
 for(let i=0;i<24;i++){
  await db.query('select klgcr_ai_reserve_meter($1)',[admin]);
  await db.query(`update klgcr_ai.requests set created_at=now()-interval '2 minutes' where user_id=$1 and request_class='meter'`,[admin]);
 }
 expect(await usage(db)).toMatchObject({reservedMyr:40,requests:134});
 await db.query('select klgcr_ai_reserve_meter($1)',[meterStaff]);
 await db.query('update profiles set is_active=false where id=$1',[meterStaff]);
 await expect(db.query('select klgcr_ai_reserve_meter($1)',[meterStaff])).rejects.toThrow('Access denied');
 }finally{await db.close()}
},20000);
it('reserves daily and per-minute project headroom for meters while never exceeding the locally tracked free quota',async()=>{
 const db=await setup();try{
 await db.exec(migration);
 await db.query(`insert into klgcr_ai.requests(user_id,created_at,reserved_myr,request_class)
  select gen_random_uuid(),date_trunc('day',now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles',0,'general' from generate_series(1,450)`);
 await expect(db.query('select klgcr_ai_reserve($1)',[admin])).rejects.toThrow(/Daily limit reached|Please wait 10 seconds/);
 // Clear only disposable fixture rows before the independent minute-window check.
 await db.query(`delete from klgcr_ai.requests where request_class='general'`);
 await db.query(`insert into klgcr_ai.requests(user_id,created_at,reserved_myr,request_class) select gen_random_uuid(),now()-interval '20 seconds',0,'general' from generate_series(1,12)`);
 await expect(db.query('select klgcr_ai_reserve($1)',[admin])).rejects.toThrow('Please wait 10 seconds');
 expect((await db.query<{reservation:{id:string}}>('select klgcr_ai_reserve_meter($1) as reservation',[admin])).rows[0].reservation.id).toBeTruthy();
 await db.query(`insert into klgcr_ai.requests(user_id,created_at,reserved_myr,request_class) select gen_random_uuid(),now()-interval '20 seconds',0,'meter' from generate_series(1,2)`);
 await expect(db.query('select klgcr_ai_reserve_meter($1)',[meterStaff])).rejects.toThrow('Please wait 10 seconds');
 }finally{await db.close()}
},20000);
