// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {afterEach,expect,it,vi} from 'vitest';
import {sendMeetingReminders} from './send-meeting-reminders';
import {createAdminClient} from './supabase/admin';
import {createAppNotifications} from './app-notifications';

vi.mock('./supabase/admin',()=>({createAdminClient:vi.fn()}));
vi.mock('./app-notifications',()=>({createAppNotifications:vi.fn()}));

const migration=readFileSync('supabase/migrations/20261202065951_restore_meeting_reminder_service_read.sql','utf8');
const visibilityMigration=readFileSync('supabase/migrations/202609200002_calendar_publish_audience.sql','utf8');
const participant='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
const meeting='00000000-0000-4000-8000-000000000003';

afterEach(()=>{vi.useRealTimers();vi.clearAllMocks();});

async function setup(){
 const db=new PGlite();
 await db.exec(`
 create role anon;
 create role authenticated;
 create role service_role bypassrls;
 create schema auth;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
 create function public.is_management() returns boolean language sql as $$select current_setting('app.role',true) in ('admin','management_viewer')$$;
 grant usage on schema public,auth to authenticated,service_role;
 grant usage on schema public to anon;
 create table public.profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
 create table public.calendar_events(id uuid primary key,title text,notes text,starts_at timestamptz,event_type text,audience text,assigned_to uuid);
 create table public.app_notifications(recipient_id uuid,type text,entity_id uuid,title text,created_at timestamptz);
 alter table public.calendar_events enable row level security;
 grant select,insert,update,delete on public.calendar_events to authenticated;
 grant select on public.profiles to service_role;
 grant select,insert on public.app_notifications to service_role;
 insert into public.profiles values('${participant}','admin',true,null),('${other}','maintenance_staff',true,null);
 insert into public.calendar_events values
 ('${meeting}','Operations','Meeting room','2026-12-02T12:00:00+08:00','meeting','individual','${participant}'),
 ('00000000-0000-4000-8000-000000000004','Yesterday',null,'2026-12-01T12:00:00+08:00','meeting','all_staff',null),
 ('00000000-0000-4000-8000-000000000005','Daily work',null,'2026-12-02T13:00:00+08:00','work','all_staff',null);`);
 await db.exec(visibilityMigration);
 return db;
}

// Exercise the actual helper with PostgreSQL privileges and filters. The only
// notification writer is a local test-table insert; no transport is invoked.
function sqlClient(db:PGlite){
 return {from(table:string){
  if(!['calendar_events','profiles','app_notifications'].includes(table))throw Error('Unexpected table');
  let columns='id';
  const filters:{column:string;operator:string;value:unknown}[]=[];
  const query={
   select(value:string){columns=value;return this;},
   eq(column:string,value:unknown){filters.push({column,operator:'=',value});return this;},
   gt(column:string,value:unknown){filters.push({column,operator:'>',value});return this;},
   lte(column:string,value:unknown){filters.push({column,operator:'<=',value});return this;},
   gte(column:string,value:unknown){filters.push({column,operator:'>=',value});return this;},
   is(column:string,value:unknown){filters.push({column,operator:'is',value});return this;},
   then<TResult1=unknown,TResult2=never>(resolve?:((value:unknown)=>TResult1|PromiseLike<TResult1>)|null,reject?:((error:unknown)=>TResult2|PromiseLike<TResult2>)|null){return run().then(resolve,reject);},
  };
  async function run(){
   try{
    if(!columns.split(',').every(column=>/^[a-z_]+$/.test(column)))throw Error('Unexpected projection');
    const values:unknown[]=[];
    const where=filters.map(({column,operator,value})=>{
     if(!/^[a-z_]+$/.test(column))throw Error('Unexpected filter');
     if(operator==='is'){
      if(value!==null)throw Error('Unexpected null filter');
      return column+' is null';
     }
     values.push(value);return `${column} ${operator} $${values.length}`;
    });
    const result=await db.query(`select ${columns} from public.${table} where ${where.join(' and ')}`,values);
    // PostgREST serializes timestamps to JSON strings rather than Date objects.
    return {data:JSON.parse(JSON.stringify(result.rows)),error:null};
   }catch(error){return {data:null,error:{message:(error as Error).message}};}
  }
  return query;
 }};
}

it('restores the scheduled helper read and keeps recipient selection and duplicate prevention',async()=>{
 const db=await setup();
 try{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-02T09:00:00+08:00'));
  vi.mocked(createAdminClient).mockReturnValue(sqlClient(db) as unknown as ReturnType<typeof createAdminClient>);
  vi.mocked(createAppNotifications).mockImplementation(async input=>{
   for(const recipient of input.recipientIds)await db.query('insert into public.app_notifications values($1,$2,$3,$4,$5)',[recipient,input.type,input.entityId,input.title,new Date().toISOString()]);
  });
  await db.exec('set role service_role');
  const denied=await sendMeetingReminders();
  expect(denied.status).toBe(500);
  expect((await denied.json()).error).toMatch(/Load meetings: permission denied for table calendar_events/);
  expect(createAppNotifications).not.toHaveBeenCalled();
  await db.exec('reset role');await db.exec(migration);await db.exec('set role service_role');
  const restored=await sendMeetingReminders();
  expect(restored.status).toBe(200);expect(await restored.json()).toMatchObject({ok:true,sent:1});
  expect(createAppNotifications).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({recipientIds:[participant],entityId:meeting,expiresAt:'2026-12-02T04:00:00.000Z'}));
  const rows=(await db.query('select recipient_id,entity_id from public.app_notifications')).rows;
  expect(rows).toEqual([{recipient_id:participant,entity_id:meeting}]);
  expect(await(await sendMeetingReminders()).json()).toMatchObject({sent:0});
  expect(createAppNotifications).toHaveBeenCalledTimes(1);
 }finally{await db.close();}
});

it('adds only server SELECT while preserving browser grants and calendar RLS',async()=>{
 const db=await setup();
 try{
  const policiesBefore=(await db.query("select policyname,roles,cmd,qual,with_check from pg_policies where tablename='calendar_events' order by policyname")).rows;
  const permissions=()=>db.query<{role:string;can_select:boolean;can_insert:boolean;can_update:boolean;can_delete:boolean}>(`select role,
   has_table_privilege(role,'public.calendar_events','SELECT') can_select,
   has_table_privilege(role,'public.calendar_events','INSERT') can_insert,
   has_table_privilege(role,'public.calendar_events','UPDATE') can_update,
   has_table_privilege(role,'public.calendar_events','DELETE') can_delete
   from unnest(array['anon','authenticated','service_role']) role order by role`);
  const before=(await permissions()).rows;
  await db.exec(migration);
  expect((await permissions()).rows).toEqual(before.map(row=>row.role==='service_role'?{...row,can_select:true}:row));
  expect((await permissions()).rows.find(row=>row.role==='service_role')).toEqual({role:'service_role',can_select:true,can_insert:false,can_update:false,can_delete:false});
  expect((await db.query("select policyname,roles,cmd,qual,with_check from pg_policies where tablename='calendar_events' order by policyname")).rows).toEqual(policiesBefore);
  await db.exec(`set role authenticated;set app.uid='${other}';set app.role='maintenance_staff'`);
  expect((await db.query<{id:string}>('select id from public.calendar_events')).rows.map(row=>row.id).sort()).toEqual(['00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000005']);
  await db.exec('reset role;set role anon');
  await expect(db.query('select id from public.calendar_events')).rejects.toThrow('permission denied');
 }finally{await db.close();}
});
