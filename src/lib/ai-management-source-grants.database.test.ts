// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

const ddl=readFileSync(resolve(process.cwd(),'supabase/migrations/20270102063500_ai_management_source_grants_diagnostics.sql'),'utf8');
it('repairs the exact PostgREST projection/filter privileges without widening table, private data, client or write grants',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role service_role bypassrls;
   create role authenticated;
   create role anon;
   create table public.maintenance_jobs(id int,status text,priority text,work_state text,monitoring_review_at timestamptz,completed_at timestamptz,description text);
   create table public.complaints(id int,submitted_at timestamptz,status text,priority text,block_id int,room_no text,category text,reporter_phone text);
   create table public.quotation_registry(id int,value jsonb,updated_at timestamptz);
   create table public.inventory_issue_history(id int,issued_at timestamptz,staff_id int);
   create table public.ai_management_analyses(id int,status text);
   alter table public.maintenance_jobs enable row level security;
   alter table public.complaints enable row level security;
   alter table public.quotation_registry enable row level security;
   alter table public.inventory_issue_history enable row level security;
   alter table public.ai_management_analyses enable row level security;
   grant select on public.maintenance_jobs,public.complaints,public.quotation_registry,public.inventory_issue_history to authenticated;
   grant select(id,submitted_at,status) on public.complaints to service_role;
   grant select,insert,update on public.ai_management_analyses to service_role;
   insert into public.ai_management_analyses values(1,'failed'),(2,'ready');
   insert into public.maintenance_jobs values(1,'assigned','urgent',null,now(),now(),'private');
   insert into public.complaints values(1,now(),'new','urgent',1,'A101','test','private');
   insert into public.quotation_registry values(1,'{"quotes":[{}]}'::jsonb,now());
   insert into public.inventory_issue_history values(1,now(),1);
  `);
  await db.exec(ddl);
  await db.exec('set role service_role');
  // Only these columns and filters occur in actual failed PostgREST reads.
  expect((await db.query("select count(*)::int as n from public.maintenance_jobs where (work_state is null or work_state<>'kiv') and status='assigned' and priority='urgent' and monitoring_review_at<=now() and completed_at<=now()")).rows).toEqual([{n:1}]);
  expect((await db.query("select count(*)::int as n from (select block_id,room_no,category from public.complaints where submitted_at<=now() and status='new' and priority='urgent') x")).rows).toEqual([{n:1}]);
  expect((await db.query("select jsonb_array_length(value->'quotes') as n from public.quotation_registry where id=1")).rows).toEqual([{n:1}]);
  expect((await db.query("select count(id)::int as n from public.inventory_issue_history where issued_at<=now()")).rows).toEqual([{n:1}]);
  expect((await db.query("select diagnostic_code from public.ai_management_analyses order by id")).rows).toEqual([{diagnostic_code:null},{diagnostic_code:null}]);
  await db.exec("update public.ai_management_analyses set diagnostic_code='HTTP_503_UNAVAILABLE' where id=1");
  await expect(db.exec("update public.ai_management_analyses set diagnostic_code='raw provider content' where id=1")).rejects.toThrow();
  await expect(db.query("select reporter_phone from public.complaints")).rejects.toThrow();
  await expect(db.query("select description from public.maintenance_jobs")).rejects.toThrow();
  await expect(db.query("select staff_id from public.inventory_issue_history")).rejects.toThrow();
  await expect(db.query("select updated_at from public.quotation_registry")).rejects.toThrow();
  await db.exec('reset role');
  const q=await db.query<{ok:boolean}>(`select bool_and(c.relrowsecurity and 
    not has_table_privilege('service_role',c.oid,'SELECT') and
    not has_table_privilege('service_role',c.oid,'INSERT') and
    not has_table_privilege('service_role',c.oid,'UPDATE') and
    not has_table_privilege('service_role',c.oid,'DELETE') and
    has_table_privilege('authenticated',c.oid,'SELECT') and
    not has_any_column_privilege('anon',c.oid,'SELECT')
   ) as ok from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('maintenance_jobs','complaints','quotation_registry','inventory_issue_history')`);
  expect(q.rows).toEqual([{ok:true}]);
 }finally{await db.close();}
});
