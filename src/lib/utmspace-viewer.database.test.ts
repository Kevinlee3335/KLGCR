// @vitest-environment node
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {expect,it} from "vitest";

it("restricts new portal identities regardless of profile state; retains every legacy role and exact scoped read RPCs",async()=>{
 const db=new PGlite();
 try {
  await db.exec(`
   create role anon;create role authenticated;create role service_role bypassrls;create role authenticator;
   create schema auth;create schema storage;
   create type public.app_role as enum('admin','maintenance_staff','cleaner','management_viewer','gym_patrol','checkout_viewer');
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
   create table profiles(id uuid primary key, role app_role, is_active boolean default true,deleted_at timestamptz);
   create table profile_blocks(id int primary key, value text);
   create table checkout_rooms(id int primary key, value text);
   create table checkout_defects(id int primary key, value text);
   create table checkout_photos(id int primary key, value text);
   create table checkout_batches(id int primary key,value text);
   create table maintenance_jobs(id int primary key, value text);
   create table complaint_activity(id int primary key,value text);
   create table job_status_history(id int primary key,value text);
   create table job_assignment_history(id int primary key,value text);
   create table checkout_history(id int primary key,value text);
   create table checkout_paint_tasks(id int primary key,value text);
   create table appointments(id int primary key,value text);
   create table app_notifications(id int primary key, value text);
   create table private_finance(id int primary key,value text);
   create table storage.objects(id int primary key,value text);
   do $$declare t regclass;begin
     foreach t in array array['profiles'::regclass,'profile_blocks'::regclass,'checkout_rooms'::regclass,'checkout_defects'::regclass,'checkout_photos'::regclass,'checkout_batches'::regclass,'maintenance_jobs'::regclass,'complaint_activity'::regclass,'job_status_history'::regclass,'job_assignment_history'::regclass,'checkout_history'::regclass,'checkout_paint_tasks'::regclass,'appointments'::regclass,'app_notifications'::regclass,'private_finance'::regclass,'storage.objects'::regclass] loop
      execute format('alter table %s enable row level security',t);
      execute format('create policy deliberately_permissive on %s for all to authenticated using(true) with check(true)',t);
      execute format('grant select,insert,update,delete on %s to authenticated',t);
     end loop;
   end $$;
   grant usage on schema auth,storage to authenticated;
   create function public.is_checkout_summary_viewer() returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from public.profiles where id=auth.uid() and role::text='checkout_viewer')$$;
   alter role authenticator set pgrst.db_pre_request='public.check_checkout_summary_request';
   insert into profiles(id,role) values('00000000-0000-4000-8000-000000000001','admin'),('00000000-0000-4000-8000-000000000003','checkout_viewer');
   insert into profile_blocks values(1,'Block C');
   insert into checkout_rooms values(1,'Block D room');
   insert into checkout_defects values(1,'Private source JSON and defect notes');
   insert into checkout_photos values(1,'Private source photo path');
   insert into checkout_batches values(1,'Private archived batch record');
   insert into maintenance_jobs values(1,'Block C job');
   insert into complaint_activity values(1,'Private complaint activity');
   insert into job_status_history values(1,'Private job status history');
   insert into job_assignment_history values(1,'Private assignment history');
   insert into checkout_history values(1,'Private checkout history');
   insert into checkout_paint_tasks values(1,'Private painting task');
   insert into appointments values(1,'Private appointment details');
   insert into app_notifications values(1,'Private notification');
   insert into private_finance values(1,'Private amount');
   insert into storage.objects values(1,'Private evidence');
  `);
  // The dedicated timeline fixtures test the actual RPC projections and role
  // grants. This deliberately minimal fixture exercises the exact request hook
  // with its complete existing history and the final timeline hook migration.
  for(const migration of ['20261215070000_utmspace_viewer_role','20261215070001_utmspace_viewer_scope','20261215070002_utmspace_operational_views','20261215075148_utmspace_activity','20261215075825_utmspace_activity_level_wing','20261215083000_utmspace_defect_detail','20261215090002_utmspace_timeline_request_hook','20261215090003_utmspace_checkout_defect_register','20261216043002_utmspace_photo_request_hook'])await db.exec(readFileSync('supabase/migrations/'+migration+'.sql','utf8'));
  // Replacing the existing timeline signature must not create a public grant
  // or expose the private title projection helper as a new Data API endpoint.
  for(const role of ['anon','authenticated','service_role']){
   expect((await db.query("select has_function_privilege($1,'public.utmspace_checkout_defect_title(text)','EXECUTE') as title_helper,has_function_privilege($1,'public.utmspace_checkout_timeline(text)','EXECUTE') as timeline",[role])).rows).toEqual([{title_helper:false,timeline:role==='authenticated'}]);
  }
  await db.exec("insert into profiles(id,role) values('00000000-0000-4000-8000-000000000002','utmspace_viewer');set test.uid='00000000-0000-4000-8000-000000000002';set role authenticated;");
  expect((await db.query('select role from profiles')).rows).toEqual([{role:'utmspace_viewer'}]);
  const protectedRawTables=['profile_blocks','checkout_rooms','checkout_defects','checkout_photos','checkout_batches','maintenance_jobs','complaint_activity','job_status_history','job_assignment_history','checkout_history','checkout_paint_tasks','appointments','app_notifications','private_finance','storage.objects'];
  for(const table of protectedRawTables){
   expect((await db.query('select * from '+table)).rows,table).toEqual([]);
   await expect(db.exec("insert into "+table+" values(2,'fake')")).rejects.toThrow(/row-level security/);
   expect((await db.query("update "+table+" set value='forged' returning id")).rows,table).toEqual([]);
   expect((await db.query("delete from "+table+" returning id")).rows,table).toEqual([]);
  }
  expect((await db.query("update profiles set role='admin' returning id")).rows).toEqual([]);
  expect((await db.query("delete from profiles returning id")).rows).toEqual([]);
  expect((await db.query('select role from profiles')).rows).toEqual([{role:'utmspace_viewer'}]);
  const hook=async(method:string,path:string)=>{
   await db.query("select set_config('request.method',$1,false),set_config('request.path',$2,false)",[method,path]);
   return db.exec('select check_checkout_summary_request()');
  };
  for(const method of ['GET','HEAD'])await expect(hook(method,'/profiles')).resolves.toBeDefined();
  for(const method of ['GET','POST','PATCH','DELETE'])for(const path of ['/checkout_rooms','/checkout_defects','/checkout_photos','/checkout_batches','/maintenance_jobs','/complaint_activity','/job_status_history','/job_assignment_history','/checkout_history','/checkout_paint_tasks','/appointments','/private_finance','/private_projection','/rpc/assign_checkout_cleaner','/rpc/checkout_status_report','/rpc/utmspace_checkout_snapshot_typo','/rpc/utmspace_activity_typo','/rpc/utmspace_activity/','/rpc/utmspace_defect_detail_typo','/rpc/utmspace_defect_detail/','/rpc/utmspace_defect_timeline_typo','/rpc/utmspace_defect_timeline/','/rpc/utmspace_checkout_timeline_typo','/rpc/utmspace_checkout_timeline/','/rpc/utmspace_checkout_defect_title','/rpc/utmspace_checkout_photo_locator','/rpc/utmspace_defect_photo_locator','/rpc/utmspace_checkout_photos/','/rpc/utmspace_defect_photos/','/rpc/utmspace_defect_photos_typo','/rpc/graphql']){
   await expect(hook(method,path)).rejects.toThrow(/restricted to Block A & B/);
  }
  for(const method of ['POST','PATCH','DELETE'])await expect(hook(method,'/profiles')).rejects.toThrow(/restricted to Block A & B/);
  const rpcPaths=['/rpc/utmspace_operational_metrics','/rpc/utmspace_maintenance_jobs','/rpc/utmspace_checkout_snapshot','/rpc/utmspace_activity','/rpc/utmspace_defect_detail','/rpc/utmspace_defect_timeline','/rpc/utmspace_checkout_timeline','/rpc/utmspace_defect_photos','/rpc/utmspace_checkout_photos'];
  for(const path of rpcPaths){
   await expect(hook('POST',path)).resolves.toBeDefined();
   for(const method of ['GET','HEAD','PATCH','DELETE','PUT','OPTIONS'])await expect(hook(method,path)).rejects.toThrow(/restricted to Block A & B/);
  }
  for(const patch of ['is_active=false','is_active=true,deleted_at=now()']){
   await db.exec("reset role;update profiles set "+patch+" where role='utmspace_viewer';set role authenticated;");
   for(const table of protectedRawTables)expect((await db.query('select * from '+table)).rows,table).toEqual([]);
   expect((await db.query('select is_utmspace_viewer() enabled')).rows).toEqual([{enabled:false}]);
   for(const path of rpcPaths)await expect(hook('POST',path)).rejects.toThrow(/restricted to Block A & B/);
  }
  // The two invited accounts never affect the existing legacy scope and behavior.
  await db.exec("reset role;set test.uid='00000000-0000-4000-8000-000000000003';set role authenticated;");
  await expect(hook('GET','/profiles')).resolves.toBeDefined();
  for(const path of rpcPaths)await expect(hook('POST',path)).rejects.toThrow(/only view Room Summary Status/);
  for(const role of ['admin','maintenance_staff','cleaner','management_viewer','gym_patrol']){
   await db.exec("reset role;update profiles set role='"+role+"' where id='00000000-0000-4000-8000-000000000001';set test.uid='00000000-0000-4000-8000-000000000001';set role authenticated;");
   expect((await db.query('select * from checkout_rooms')).rows).toEqual([{id:1,value:'Block D room'}]);
   await expect(hook('POST','/rpc/ordinary_workflow')).resolves.toBeDefined();
  }
  for(const role of ['anon','service_role']){
   await db.exec('reset role;set role '+role);
   await expect(hook('GET','/checkout_rooms')).resolves.toBeDefined();
  }
 } finally {await db.close()}
},120000);
