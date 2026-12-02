// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect,it,vi} from 'vitest';
import {configSchema,defaultBillingConfig} from './billing-preview';
import fixture from './billing-preview-fixture.json';
import {ensureDueRentalInvoice} from './rental-automation';
import {createAdminClient} from './supabase/admin';

vi.mock('./supabase/admin',()=>({createAdminClient:vi.fn()}));

const migration=readFileSync('supabase/migrations/20261202063559_restore_rental_automation_service_access.sql','utf8');
const owner='00000000-0000-4000-8000-000000000001';

async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
 grant usage on schema public,auth to authenticated,service_role;
 grant usage on schema public to anon;
 create table public.profiles(id uuid primary key,username text,role text,is_active boolean);
 create table public.billing_preview_settings(id integer primary key,config jsonb not null,revision integer not null,updated_at timestamptz,updated_by uuid);
 create table public.billing_preview_runs(id uuid primary key default gen_random_uuid(),kind text,period text,issue_date date,total numeric,snapshot jsonb,created_by uuid,unique(kind,period));
 alter table public.billing_preview_settings enable row level security;
 alter table public.billing_preview_runs enable row level security;
 create policy billing_settings_access on public.billing_preview_settings to authenticated
 using(current_setting('app.role',true) in ('admin','management_viewer'))
 with check(current_setting('app.role',true) in ('admin','management_viewer'));
 create policy billing_runs_access on public.billing_preview_runs to authenticated
 using(current_setting('app.role',true) in ('admin','management_viewer'))
 with check(current_setting('app.role',true) in ('admin','management_viewer'));
 grant select,update on public.billing_preview_settings to authenticated;
 grant select,insert on public.billing_preview_runs to authenticated;
 grant select on public.profiles to service_role;
 insert into public.profiles values('${owner}','kevinlee3335','admin',true);`);
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 config.enabled=true;
 config.tenants=[{...config.tenants[0],rent:800,s:'2026-12-01',e:'9999-12-31'}];
 // Unrelated utility data must neither be transferred nor validated for rental.
 const stored={...config,utilityAccounts:[{privateMarker:'preserve utility photos',meters:[{photo:'x'.repeat(230001),confirmed:false}]}]};
 await db.query('insert into public.billing_preview_settings values(1,$1,7,now(),null)',[JSON.stringify(stored)]);
 return {db,config,stored};
}

// Exercise the production automation against PostgreSQL privileges, RLS and
// uniqueness rather than mocking successful database responses.
function sqlClient(db:PGlite,projections:string[]){
 return {from(table:string){
  if(!['billing_preview_settings','billing_preview_runs','profiles'].includes(table))throw Error('Unexpected table');
  let selected='id';
  let inserted:Record<string,unknown>|undefined;
  const filters:[string,unknown][]=[];
  const query={
   select(columns:string){selected=columns;projections.push(columns);return this;},
   eq(column:string,value:unknown){filters.push([column,value]);return this;},
   insert(value:Record<string,unknown>){inserted=value;return this;},
   async single(){return run(false);},
   async maybeSingle(){return run(true);},
  };
  async function run(optional:boolean){
   try{
    const projection=selected.split(',').map(field=>{
     const nested=/^([A-Za-z]+):config->([A-Za-z]+)$/.exec(field);
     if(nested)return `config -> '${nested[2]}' as "${nested[1]}"`;
     if(!/^[a-z_]+$/.test(field))throw Error('Unexpected projection');
     return field;
    }).join(',');
    let sql:string;
    let values:unknown[];
    if(inserted){
     const keys=Object.keys(inserted);
     if(keys.some(key=>!/^[a-z_]+$/.test(key)))throw Error('Unexpected column');
     values=keys.map(key=>typeof inserted![key]==='object'?JSON.stringify(inserted![key]):inserted![key]);
     sql=`insert into public.${table}(${keys.join(',')}) values(${keys.map((_,i)=>'$'+(i+1)).join(',')}) returning ${projection}`;
    }else{
     values=filters.map(([,value])=>value);
     sql=`select ${projection} from public.${table} where ${filters.map(([column],i)=>{
      if(!/^[a-z_]+$/.test(column))throw Error('Unexpected filter');
      return `${column}=$${i+1}`;
     }).join(' and ')}`;
    }
    const rows=(await db.query(sql,values)).rows;
    if(!rows.length&&!optional)return {data:null,error:{code:'PGRST116'}};
    return {data:rows[0]??null,error:null};
   }catch(error){return {data:null,error:{code:(error as {code?:string}).code,message:String(error)}};}
  }
  return query;
 }};
}

it('restores real service-role rental generation without changing browser access or loading utility photos',async()=>{
 const {db,config}=await setup();
 try{
  const projections:string[]=[];
  vi.mocked(createAdminClient).mockReturnValue(sqlClient(db,projections) as unknown as ReturnType<typeof createAdminClient>);
  await db.exec('set role service_role');
  await expect(ensureDueRentalInvoice({date:'2026-12-02',time:'14:00'})).rejects.toThrow('Unable to load the rental schedule');
  await expect(db.query("insert into public.billing_preview_runs(kind,period) values('rental','2026-12')")).rejects.toThrow('permission denied');
  await db.exec('reset role');
  const policiesBefore=(await db.query("select tablename,policyname,roles,cmd,qual,with_check from pg_policies where tablename like 'billing_preview_%' order by tablename,policyname")).rows;
  await db.exec(migration);
  expect((await db.query("select tablename,policyname,roles,cmd,qual,with_check from pg_policies where tablename like 'billing_preview_%' order by tablename,policyname")).rows).toEqual(policiesBefore);
  const privileges=(await db.query<{role:string;settings_select:boolean;settings_update:boolean;runs_insert:boolean;runs_update:boolean;runs_delete:boolean}>(`select role,
   has_table_privilege(role,'public.billing_preview_settings','SELECT') settings_select,
   has_table_privilege(role,'public.billing_preview_settings','UPDATE') settings_update,
   has_table_privilege(role,'public.billing_preview_runs','INSERT') runs_insert,
   has_table_privilege(role,'public.billing_preview_runs','UPDATE') runs_update,
   has_table_privilege(role,'public.billing_preview_runs','DELETE') runs_delete
   from unnest(array['anon','authenticated','service_role']) role order by role`)).rows;
  expect(privileges).toEqual([
   {role:'anon',settings_select:false,settings_update:false,runs_insert:false,runs_update:false,runs_delete:false},
   {role:'authenticated',settings_select:true,settings_update:true,runs_insert:true,runs_update:false,runs_delete:false},
   {role:'service_role',settings_select:true,settings_update:false,runs_insert:true,runs_update:false,runs_delete:false},
  ]);
  await db.exec('set role service_role');
  const generated=await Promise.all([
   ensureDueRentalInvoice({date:'2026-12-02',time:'14:00'}),
   ensureDueRentalInvoice({date:'2026-12-02',time:'14:00'}),
  ]);
  expect(generated.map(result=>result.status).sort()).toEqual(['created','exists']);
  expect(await ensureDueRentalInvoice({date:'2026-12-02',time:'14:01'})).toMatchObject({status:'exists'});
  const rows=(await db.query<{period:string;issue_date:string;total:string;created_by:string;snapshot:{lines:{amount:number;name:string}[]}}>('select period,issue_date::text,total,created_by,snapshot from public.billing_preview_runs')).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({period:'2026-12',issue_date:'2026-12-01',created_by:owner,snapshot:{lines:[{amount:800,name:config.tenants[0].name}]}});
  expect(Number(rows[0].total)).toBe(800);
  expect(projections.some(projection=>projection.includes('config->tenants'))).toBe(true);
  expect(projections.every(projection=>projection!=='config'&&!projection.includes('utilityAccounts'))).toBe(true);
 }finally{await db.close();}
});

it('saves only tenancies under existing RLS, preserves utility bytes and rejects stale or unauthorized writes',async()=>{
 const {db,config,stored}=await setup();
 try{
  await db.exec(migration);
  await db.exec(`set role authenticated;set app.role='admin';set app.uid='${owner}'`);
  const tenants=[{...config.tenants[0],rent:900}];
  const save=async(revision:number)=>((await db.query<{revision:number|null}>('select public.save_billing_rental_tenancies($1,$2) revision',[JSON.stringify(tenants),revision])).rows[0].revision);
  expect(await save(7)).toBe(8);
  expect(await save(7)).toBeNull();
  await expect(db.query('select public.save_billing_rental_tenancies($1,8)',['{}'])).rejects.toThrow('Invalid rental tenancy settings');
  await expect(save(-1)).rejects.toThrow('Invalid rental tenancy settings');
  await db.exec("set app.role='maintenance_staff'");
  expect(await save(8)).toBeNull();
  await db.exec('reset role');
  const saved=(await db.query<{config:typeof stored;revision:number;updated_by:string;updated_at:string}>('select config,revision,updated_by,updated_at from public.billing_preview_settings')).rows[0];
  expect(saved.config).toEqual({...stored,tenants});
  expect(saved.revision).toBe(8);
  expect(saved.updated_by).toBe(owner);
  expect(saved.updated_at).toBeTruthy();
  expect((await db.query<{enabled:boolean}>("select relrowsecurity enabled from pg_class where oid='public.billing_preview_settings'::regclass")).rows[0].enabled).toBe(true);
  await db.exec('set role anon');
  await expect(save(8)).rejects.toThrow('permission denied');
  await db.exec("reset role;set role authenticated;set app.role='management_viewer'");
  expect(await save(8)).toBe(9);
 }finally{await db.close();}
});
