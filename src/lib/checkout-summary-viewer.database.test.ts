// @vitest-environment node
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {expect,it} from "vitest";
it("restricts the external identity across RLS, Storage and direct API/RPC paths while retaining all existing roles",async()=>{
 const db=new PGlite();
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create role authenticator;
 create schema auth;create schema storage;
 create type public.app_role as enum('admin','maintenance_staff','cleaner','management_viewer','gym_patrol');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table profiles(id uuid primary key,role app_role,is_active boolean default true);
 create table checkout_rooms(id int primary key,value text);
 create table checkout_defects(id int primary key,value text);
 create table storage.objects(id int primary key,value text);
 alter table profiles enable row level security;alter table checkout_rooms enable row level security;alter table checkout_defects enable row level security;alter table storage.objects enable row level security;
 create policy base on profiles for all to authenticated using(true) with check(true);
 create policy base on checkout_rooms for all to authenticated using(true) with check(true);
 create policy base on checkout_defects for all to authenticated using(true) with check(true);
 create policy base on storage.objects for all to authenticated using(true) with check(true);
 grant usage on schema auth,storage to authenticated;grant select,insert,update,delete on all tables in schema public,storage to authenticated;
 insert into checkout_rooms values(1,'private data');insert into checkout_defects values(1,'private finding');insert into storage.objects values(1,'private evidence');
 insert into profiles values('00000000-0000-4000-8000-000000000001','admin'),('00000000-0000-4000-8000-000000000002','cleaner');`);
 await db.exec(readFileSync('supabase/migrations/20261203061052_checkout_summary_viewer_role.sql','utf8'));
 await db.exec(readFileSync('supabase/migrations/20261203061100_checkout_summary_viewer_scope.sql','utf8'));
 // Reproduce the hosted missing table ACL despite service_role BYPASSRLS.
 await db.exec('set role service_role');
 await expect(db.query('select * from checkout_rooms')).rejects.toThrow(/permission denied/);
 await db.exec('reset role');
 const aclBefore=(await db.query("select relname,relacl::text from pg_class where relname in ('checkout_rooms','checkout_defects') order by relname")).rows;
 await db.exec(readFileSync('supabase/migrations/20261203063249_checkout_summary_server_read_access.sql','utf8'));
 await db.exec('set role service_role');
 expect((await db.query('select * from checkout_rooms')).rows).toEqual([{id:1,value:'private data'}]);
 expect((await db.query('select * from checkout_defects')).rows).toEqual([{id:1,value:'private finding'}]);
 await expect(db.exec("insert into checkout_rooms values(2,'unauthorized service write')")).rejects.toThrow(/permission denied/);
 await db.exec('reset role');
 expect((await db.query("select has_table_privilege('service_role','checkout_rooms','update') p")).rows).toEqual([{p:false}]);
 expect(aclBefore).toHaveLength(2);
 await db.exec("insert into profiles values('00000000-0000-4000-8000-000000000003','checkout_viewer');set test.uid='00000000-0000-4000-8000-000000000003';set role authenticated;");
 expect((await db.query('select role from profiles')).rows).toEqual([{role:'checkout_viewer'}]);
 expect((await db.query('select * from checkout_rooms')).rows).toEqual([]);
 expect((await db.query('select * from checkout_defects')).rows).toEqual([]);
 expect((await db.query('select * from storage.objects')).rows).toEqual([]);
 await expect(db.query("update profiles set role='admin' returning id")).rejects.toThrow(/row-level security/);
 expect((await db.query("select role from profiles")).rows).toEqual([{role:"checkout_viewer"}]);
 await expect(db.exec("insert into checkout_rooms values(2,'fake')")).rejects.toThrow(/row-level security/);
 for(const method of ['GET','HEAD','POST','PATCH','DELETE'])for(const path of ['/checkout_rooms','/rpc/assign_checkout_cleaner','/rpc/materialize_recurring_tasks','/private_view','/rpc/graphql']){
   await db.query("select set_config('request.method',$1,false),set_config('request.path',$2,false)",[method,path]);
   await expect(db.exec('select check_checkout_summary_request()')).rejects.toThrow(/only view Room Summary/);
 }
 for(const method of ['GET','HEAD']){
  await db.query("select set_config('request.method',$1,false),set_config('request.path','/profiles',false)",[method]);
  await expect(db.exec('select check_checkout_summary_request()')).resolves.toBeDefined();
 }
 await db.exec("set request.method='PATCH';set request.path='/profiles'");
 await expect(db.exec('select check_checkout_summary_request()')).rejects.toThrow(/only view Room Summary/);
 // Disabled viewers remain restricted (current_role() would otherwise be null).
 await db.exec("reset role;update profiles set is_active=false where role='checkout_viewer';set role authenticated;");
 expect((await db.query('select * from checkout_rooms')).rows).toEqual([]);
 await expect(db.exec('select check_checkout_summary_request()')).rejects.toThrow(/only view Room Summary/);
 for(const role of ['admin','cleaner','maintenance_staff','management_viewer','gym_patrol']){
  await db.exec(`reset role;update profiles set role='${role}' where id='00000000-0000-4000-8000-000000000001';set test.uid='00000000-0000-4000-8000-000000000001';set role authenticated;`);
  await expect(db.exec('select check_checkout_summary_request()')).resolves.toBeDefined();
  expect((await db.query('select * from checkout_rooms')).rows).toEqual([{id:1,value:'private data'}]);
 }
 for(const role of ['anon','service_role']){await db.exec(`reset role;set role ${role}`);await expect(db.exec('select check_checkout_summary_request()')).resolves.toBeDefined();}
 await db.exec('reset role');
 expect((await db.query("select rolconfig from pg_roles where rolname='authenticator'")).rows).toEqual([{rolconfig:['pgrst.db_pre_request=public.check_checkout_summary_request']}]);
 }finally{await db.close();}
},30000);
