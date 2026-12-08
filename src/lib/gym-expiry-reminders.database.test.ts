// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const migration = readFileSync('supabase/migrations/20261208041731_gym_expiry_reminders.sql', 'utf8');
const id = (n:number) => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const admin=id(1), patrol=id(2), inactive=id(3), deleted=id(4);
type Reminder = {id:string;member_id:string;expires_on:string;period_start:string;stage:string;due_on:string;deadline_on:string;status:string;delivery_key:string;claim_token:string|null;content_sha256:string|null;attempts:number;recipient_email:string|null;subject:string|null;text_body:string|null;html_body:string|null};

describe('Non Residence expiry reminder queue and protected card returns', () => {
  let db:PGlite;
  let day:string, period:string, expiry:string, deadline:string, stage:string;
  beforeEach(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);
      create table memberships(id uuid primary key,full_name text,email text,member_type text,status text,expires_on date,token_ciphertext text,created_at timestamptz default now());
      create table membership_payments(id uuid primary key default gen_random_uuid(),member_id uuid,period_start date,status text,created_at timestamptz default now());
      create table membership_requests(id uuid primary key default gen_random_uuid(),member_id uuid,status text,request_type text,created_at timestamptz default now());
      create table deposit_receipts(id uuid primary key default gen_random_uuid(),member_id uuid,source_module text,status text,created_at timestamptz default now());
      create table payment_vouchers(id uuid primary key default gen_random_uuid(),member_id uuid,source_module text,deposit_receipt_id uuid,origin text,created_at timestamptz default now());
      create table membership_activity(id uuid primary key default gen_random_uuid(),member_id uuid,event text,actor_id uuid,details jsonb,created_at timestamptz default now());
      create table official_receipts(id uuid primary key,amount numeric);
      grant select,insert,update on profiles,memberships,membership_payments,membership_requests,deposit_receipts,payment_vouchers,membership_activity to service_role;
      insert into profiles values('${admin}','admin',true,null),('${patrol}','gym_patrol',true,null),('${inactive}','admin',false,null),('${deleted}','admin',true,now());
      insert into official_receipts values('${id(99)}',40);
    `);
    await db.exec(migration);
    const clock=(await db.query<{day:string;period:string;expiry:string;deadline:string;stage:string}>(`select
      to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD') as "day",
      to_char(date_trunc('month',now() at time zone 'Asia/Kuala_Lumpur'),'YYYY-MM-DD') as "period",
      to_char(date_trunc('month',now() at time zone 'Asia/Kuala_Lumpur')-interval '1 day','YYYY-MM-DD') as "expiry",
      to_char(date_trunc('month',now() at time zone 'Asia/Kuala_Lumpur')+interval '1 month'-interval '1 day','YYYY-MM-DD') as "deadline",
      case when extract(day from now() at time zone 'Asia/Kuala_Lumpur')<15 then 'first' else 'final' end as "stage"`)).rows[0];
    ({day,period,expiry,deadline,stage}=clock);
    await db.query('update gym_expiry_reminder_settings set enabled_from=$1',[period]);
  },15000);
  afterEach(async()=>{await db.close();});

  async function member(n:number, values:{type?:string;status?:string;expiry?:string|null;email?:string}={}) {
    const mid=id(n);
    await db.query(`insert into memberships(id,full_name,email,member_type,status,expires_on,token_ciphertext,created_at)
      values($1,$2,$3,$4,$5,$6,'encrypted-test-token','2020-01-01T00:00:00Z')`,[mid,`Member ${n}`,values.email??`member${n}@example.test`,values.type??'outsider',values.status??'active',values.expiry===undefined?expiry:values.expiry]);
    return mid;
  }
  const queue = (date=day) => db.query<{v:Record<string,unknown>}>('select queue_due_gym_expiry_reminders($1) v',[date]);
  const reminders = async () => (await db.query<{v:Reminder}>('select to_jsonb(q) v from gym_expiry_reminders q order by member_id,stage')).rows.map(r=>r.v);
  const claim = async (row:Reminder, token=id(500)) => (await db.query<{v:Reminder|null}>('select claim_gym_expiry_reminder($1,$2) v',[row.id,token])).rows[0].v;
  const start = async (row:Reminder, token=id(500)) => (await db.query<{v:boolean}>('select start_gym_expiry_reminder_send($1,$2) v',[row.id,token])).rows[0].v;
  async function prepare(row:Reminder, token=id(500), email=`member10@example.test`, text='Dear Member,\nA current renewal notice — thank you.') {
    const subject='Gym membership reminder',html='<p>Dear Member,</p><p>Renew your membership.</p>';
    const sha=createHash('sha256').update([email,subject,text,html].map(v=>Buffer.byteLength(v,'utf8')+':'+v).join(''),'utf8').digest('hex');
    const result=(await db.query<{v:boolean}>('select prepare_gym_expiry_reminder($1,$2,$3,$4,$5,$6,$7) v',[row.id,token,email,subject,text,html,sha])).rows[0].v;
    return {result,sha,email,subject,text,html};
  }
  const finish = async (row:Reminder, token:string, status:string, delivery:Record<string,unknown>={}, error:string|null=null) =>
    (await db.query<{v:boolean}>('select finish_gym_expiry_reminder($1,$2,$3,$4,$5) v',[row.id,token,status,error,JSON.stringify(delivery)])).rows[0].v;
  const returned = async (mid:string,actor=admin,date=day) => (await db.query<{v:Record<string,unknown>}>('select record_gym_access_card_return($1,$2,$3,$4) v',[mid,actor,date,'Card physically received by Admin'])).rows[0].v;

  it('queues only previous-month expired Non Residence, retaining unrelated finance records and unknown legacy deposits',async()=>{
    await member(10); await member(11,{type:'resident'}); await member(12,{status:'pending'});
    await member(13,{status:'cancelled'}); await member(14,{status:'suspended'});
    await member(15,{expiry:null}); await member(16,{expiry:deadline});
    await member(17,{expiry:'2020-01-31'});
    await queue(); await queue();
    const rows=await reminders();
    expect(rows.map(r=>r.member_id)).toEqual([id(10),id(14)]);
    expect(rows.every(r=>r.stage===stage&&r.deadline_on===deadline)).toBe(true);
    expect(new Set(rows.map(r=>r.delivery_key)).size).toBe(2);
    expect(rows.every(r=>r.delivery_key===`gym_expiry_${r.id}`)).toBe(true);
    expect((await db.query('select * from deposit_receipts')).rows).toEqual([]);
    expect((await db.query('select * from payment_vouchers')).rows).toEqual([]);
    expect((await db.query('select amount::float amount from official_receipts')).rows).toEqual([{amount:40}]);
  });

  it('does not back-send a missed first notice on activation day, but enables the upcoming fifteenth',async()=>{
    await member(10,{expiry:'2026-11-30'});
    await db.exec("update gym_expiry_reminder_settings set enabled_from='2026-12-08'");
    expect((await queue('2026-12-08')).rows[0].v).toMatchObject({queued_first:0,queued_final:0});
    expect(await reminders()).toHaveLength(0);
    expect((await queue('2026-12-15')).rows[0].v).toMatchObject({queued_first:0,queued_final:1});
    expect((await reminders())[0]).toMatchObject({stage:'final',due_on:'2026-12-15',deadline_on:'2026-12-31'});
    await queue('2026-12-16'); expect(await reminders()).toHaveLength(1);
  });

  it.each([['2027-02-01','2027-01-31','2027-02-28'],['2028-02-15','2028-01-31','2028-02-29'],['2027-04-15','2027-03-31','2027-04-30']])('uses the actual month end on %s',async(date,expired,last)=>{
    await member(10,{expiry:expired});
    await db.exec("update gym_expiry_reminder_settings set enabled_from='2020-01-01'");
    await queue(date);
    expect((await reminders())[0]).toMatchObject({expires_on:expired,deadline_on:last});
  });

  it('stops first-stage retry at the fifteenth, and cannot send either stage after its own month',async()=>{
    await member(10,{expiry:'2026-11-30'});
    await db.exec("update gym_expiry_reminder_settings set enabled_from='2020-01-01'");
    await queue('2026-12-01'); await queue('2026-12-15');
    expect((await reminders()).map(r=>[r.stage,r.status])).toEqual([['final','pending'],['first','skipped']]);
    await queue('2027-01-01');
    expect((await reminders()).every(r=>r.status==='skipped')).toBe(true);
    expect(await reminders()).toHaveLength(2);
  });

  it('suppresses approved/pending renewal payments, current requests and refunds, while ignoring unrelated old requests',async()=>{
    for(let n=10;n<=16;n++)await member(n);
    await db.query("insert into membership_payments(member_id,period_start,status) values($1,$2,'pending_verification'),($3,$2,'approved')",[id(10),period,id(11)]);
    await db.query("insert into membership_requests(member_id,status,request_type,created_at) values($1,'pending','renew',now()),($2,'pending','cancel',now()),($3,'pending','renew','2020-01-01')",[id(12),id(13),id(14)]);
    await db.query("insert into deposit_receipts(member_id,source_module,status) values($1,'gym','refunded')",[id(15)]);
    await db.query("insert into payment_vouchers(member_id,source_module,origin) values($1,'gym','legacy_refund')",[id(16)]);
    await queue();
    expect((await reminders()).map(r=>r.member_id)).toEqual([id(14)]);
  });

  it('a genuinely new held deposit is not blocked by an old tracked or handwritten refund',async()=>{
    const mid=await member(10);
    await db.query("insert into deposit_receipts(id,member_id,source_module,status,created_at) values($1,$2,'gym','refunded','2020-01-01'),($3,$2,'gym','held','2021-01-01')",[id(300),mid,id(301)]);
    await db.query("insert into payment_vouchers(member_id,source_module,origin,deposit_receipt_id,created_at) values($1,'gym','deposit_refund',$2,'2022-01-01'),($1,'gym','legacy_refund',null,'2020-02-01')",[mid,id(300)]);
    await queue(); expect((await reminders()).map(r=>r.member_id)).toEqual([mid]);
    await db.query("insert into payment_vouchers(member_id,source_module,origin,deposit_receipt_id) values($1,'gym','deposit_refund',$2)",[mid,id(301)]);
    expect(await claim((await reminders())[0])).toBeNull();
    expect((await reminders())[0].status).toBe('skipped');
  });

  it('claims once, fences stale workers and retries only before a send has started',async()=>{
    await member(10); await queue(); const row=(await reminders())[0];
    const first=await claim(row,id(500)); expect(first?.attempts).toBe(1);
    expect(await claim(row,id(501))).toBeNull();
    await db.query("update gym_expiry_reminders set lease_until=now()-interval '1 second' where id=$1",[row.id]);
    expect((await claim(row,id(502)))?.attempts).toBe(2);
    expect(await prepare(row,id(500))).toMatchObject({result:false});
    expect(await finish(row,id(500),'pending')).toBe(false);
    expect(await prepare(row,id(502))).toMatchObject({result:true});
    expect(await start(row,id(502))).toBe(true);
    await expect(finish(row,id(502),'pending')).rejects.toThrow('must remain uncertain');
    await db.query("update gym_expiry_reminders set lease_until=now()-interval '1 second' where id=$1",[row.id]);
    expect(await claim(row,id(503))).toBeNull();
    expect((await reminders())[0].status).toBe('uncertain');
    expect((await db.query('select outcome from gym_expiry_reminder_attempts order by started_at,id')).rows).toEqual([{outcome:'lease_expired'},{outcome:'uncertain'}]);
    await queue(); expect((await reminders())[0].status).toBe('uncertain');
  });

  it('verifies and freezes exact UTF8 envelope bytes, and requires matching gateway delivery confirmation',async()=>{
    await member(10); await queue(); const row=(await reminders())[0];
    await claim(row); const envelope=await prepare(row); expect(envelope.result).toBe(true);
    expect((await prepare(row)).result).toBe(true);
    await expect(prepare(row,id(500),envelope.email,'Changed body')).rejects.toThrow('immutable');
    await expect(db.query('select prepare_gym_expiry_reminder($1,$2,$3,$4,$5,$6,$7)',[row.id,id(500),envelope.email,envelope.subject,envelope.text,envelope.html,'0'.repeat(64)])).rejects.toThrow('hash');
    expect(await start(row)).toBe(true); expect(await start(row)).toBe(false);
    await expect(finish(row,id(500),'sent',{status:'sent',key:'wrong',to:envelope.email,sender:'klgcr.noreply@gmail.com'})).rejects.toThrow('Matching gateway');
    const confirmed={ok:true,status:'sent',key:row.delivery_key,to:envelope.email,sender:'klgcr.noreply@gmail.com',sha256:envelope.sha,sentAt:new Date().toISOString()};
    for(const bad of [{...confirmed,ok:false},{...confirmed,sha256:'f'.repeat(64)},{...confirmed,sentAt:'invalid'},{...confirmed,sentAt:'2026-99-99T00:00:00Z'}]) {
      await expect(finish(row,id(500),'sent',bad)).rejects.toThrow('Matching gateway');
    }
    expect(await finish(row,id(500),'sent',confirmed)).toBe(true);
    expect(await claim(row,id(510))).toBeNull();
    await expect(db.query("update gym_expiry_reminders set status='pending',sent_at=null where id=$1",[row.id])).rejects.toThrow('immutable');
    expect((await reminders())[0]).toMatchObject({status:'sent',content_sha256:envelope.sha,recipient_email:envelope.email});
  });

  it.each(['renewal','return','refund','recipient'])('rechecks %s between preparation and starting a send',async(change)=>{
    const mid=await member(10); await queue(); const row=(await reminders())[0];
    await claim(row); await prepare(row);
    if(change==='renewal')await db.query('update memberships set expires_on=$2 where id=$1',[mid,deadline]);
    if(change==='return')await returned(mid);
    if(change==='refund')await db.query("insert into payment_vouchers(member_id,source_module,origin) values($1,'gym','legacy_refund')",[mid]);
    if(change==='recipient')await db.query("update memberships set email='updated@example.test' where id=$1",[mid]);
    expect(await start(row)).toBe(false);
    expect((await reminders())[0].status).toBe('skipped');
    expect((await db.query('select send_started_at from gym_expiry_reminder_attempts')).rows).toEqual([{send_started_at:null}]);
  });

  it.each(['payment','renew','cancel'])('holds a queued %s review temporarily and resumes the same key after rejection',async(kind)=>{
    const mid=await member(10); await queue(); const row=(await reminders())[0];
    await claim(row); const envelope=await prepare(row);
    if(kind==='payment')await db.query("insert into membership_payments(member_id,period_start,status) values($1,$2,'pending_verification')",[mid,period]);
    else await db.query("insert into membership_requests(member_id,status,request_type) values($1,'pending',$2)",[mid,kind]);
    expect(await start(row)).toBe(false);
    await queue(); expect((await reminders())[0]).toMatchObject({status:'pending',delivery_key:row.delivery_key,content_sha256:envelope.sha});
    expect(await claim(row,id(501))).toBeNull();
    if(kind==='payment')await db.query("update membership_payments set status='rejected' where member_id=$1",[mid]);
    else await db.query("update membership_requests set status='rejected' where member_id=$1",[mid]);
    await queue(); expect(await reminders()).toHaveLength(1);
    expect(await claim(row,id(502))).toMatchObject({status:'sending',delivery_key:row.delivery_key,content_sha256:envelope.sha});
    expect((await prepare(row,id(502))).result).toBe(true);
    expect(await start(row,id(502))).toBe(true);
  });

  it('resolves only uncertain delivery with a matching status receipt and retains the original uncertain attempt',async()=>{
    await member(10); await queue(); const row=(await reminders())[0];
    const resolve=async (receipt:Record<string,unknown>)=>(await db.query<{v:boolean}>('select resolve_gym_expiry_reminder_sent($1,$2) v',[row.id,JSON.stringify(receipt)])).rows[0].v;
    expect(await resolve({})).toBe(false);
    await claim(row); const envelope=await prepare(row); await start(row);
    expect(await finish(row,id(500),'uncertain',{},'gateway_timeout')).toBe(true);
    const uncertain=(await reminders())[0];
    const confirmation={ok:true,status:'sent',key:row.delivery_key,to:envelope.email,sender:'klgcr.noreply@gmail.com',sha256:envelope.sha,sentAt:new Date().toISOString()};
    for(const invalid of [{},{...confirmation,ok:false},{...confirmation,sha256:'0'.repeat(64)},{...confirmation,sender:'wrong@example.test'},{...confirmation,sentAt:'invalid'}])await expect(resolve(invalid)).rejects.toThrow('Matching gateway');
    expect((await reminders())[0]).toEqual(uncertain);
    expect(await resolve(confirmation)).toBe(true); expect(await resolve(confirmation)).toBe(false);
    expect((await reminders())[0]).toMatchObject({status:'sent',attempts:1,delivery_key:row.delivery_key,content_sha256:envelope.sha});
    expect((await db.query('select outcome,error_code from gym_expiry_reminder_attempts')).rows).toEqual([{outcome:'uncertain',error_code:'gateway_timeout'}]);
    expect((await db.query('select event from membership_activity')).rows).toEqual([{event:'gym_expiry_reminder_delivery_confirmed'}]);
    expect((await db.query('select * from membership_payments')).rows).toHaveLength(0);
    expect((await db.query('select * from payment_vouchers')).rows).toHaveLength(0);
  });

  it.each([['busy','gateway_busy'],['rejected','quota_exceeded']])('retries a fully proven %s no-send with the same frozen bytes and delivery key',async(status,code)=>{
    await member(10); await queue(); const row=(await reminders())[0];
    await claim(row); const envelope=await prepare(row); await start(row);
    const proof={ok:false,status,code,noSend:true,key:row.delivery_key,to:envelope.email,sender:'klgcr.noreply@gmail.com',sha256:envelope.sha};
    for(const malformed of [{},{...proof,noSend:'true'},{...proof,noSend:false},{...proof,ok:true},{...proof,sha256:'f'.repeat(64)},
      {...proof,key:'wrong'},{...proof,to:'other@example.test'},{...proof,status:'missing'},{...proof,code:'provider_exception'}]) {
      await expect(finish(row,id(500),'pending',malformed)).rejects.toThrow('must remain uncertain');
    }
    expect(await finish(row,id(500),'pending',proof,'gateway_not_sent')).toBe(true);
    expect((await reminders())[0]).toMatchObject({status:'pending',attempts:1,delivery_key:row.delivery_key,content_sha256:envelope.sha});
    expect((await db.query('select outcome,delivery from gym_expiry_reminder_attempts')).rows).toEqual([{outcome:'pending',delivery:proof}]);
    expect(await claim(row,id(501))).toMatchObject({status:'sending',attempts:2,delivery_key:row.delivery_key,content_sha256:envelope.sha});
    expect((await prepare(row,id(501))).result).toBe(true); expect(await start(row,id(501))).toBe(true);
    expect(await finish(row,id(501),'uncertain',{},'network_timeout')).toBe(true);
    expect(await claim(row,id(502))).toBeNull();
    expect((await db.query('select outcome from gym_expiry_reminder_attempts order by started_at,id')).rows).toEqual([{outcome:'pending'},{outcome:'uncertain'}]);
  });

  it('records an actual Admin card return once per membership cycle without fabricating refund or membership changes',async()=>{
    const mid=await member(10); await queue(); const before=(await reminders())[0];
    const receipt=await returned(mid); expect(await returned(mid)).toEqual(receipt);
    expect(receipt).toMatchObject({member_id:mid,expires_on:expiry,returned_on:day,recorded_by:admin});
    expect(await claim(before)).toBeNull();
    expect((await db.query("select event from membership_activity where member_id=$1",[mid])).rows).toEqual([{event:'access_card_returned'}]);
    expect((await db.query('select status from memberships where id=$1',[mid])).rows).toEqual([{status:'active'}]);
    expect((await db.query('select * from payment_vouchers')).rows).toEqual([]);
    expect((await db.query('select * from deposit_receipts')).rows).toEqual([]);
    await expect(db.query("update gym_access_card_returns set note='rewrite' where id=$1",[receipt.id])).rejects.toThrow('immutable');
    // A later genuine renewal cycle is separate from this historical return.
    await db.query('update memberships set expires_on=$2 where id=$1',[mid,deadline]);
    expect((await db.query<{v:string}>('select gym_expiry_reminder_eligibility($1,$2,($2::date+1)) v',[mid,deadline])).rows[0].v).toBe('eligible');
  });

  it('rejects non-Admins, missing members, Residence returns and invented future return dates',async()=>{
    const mid=await member(10),resident=await member(11,{type:'resident'});
    for(const actor of [patrol,inactive,deleted])await expect(returned(mid,actor)).rejects.toThrow('Active Admin');
    await expect(returned(resident)).rejects.toThrow('Non Residence');
    await expect(returned(id(404))).rejects.toThrow('Non Residence');
    await expect(db.query("select record_gym_access_card_return($1,$2,($3::date+1),'')",[mid,admin,day])).rejects.toThrow('actual card return');
    expect((await db.query('select * from gym_access_card_returns')).rows).toHaveLength(0);
  });

  it('preserves a genuine legacy return date before the member was imported into the system',async()=>{
    const mid=await member(10);
    await db.query('update memberships set created_at=now() where id=$1',[mid]);
    const prior=(await db.query<{v:string}>("select to_char($1::date-1,'YYYY-MM-DD') v",[day])).rows[0].v;
    expect(await returned(mid,admin,prior)).toMatchObject({returned_on:prior});
    expect((await db.query('select * from payment_vouchers')).rows).toHaveLength(0);
  });

  it('preview is read-only, excludes private tokens/content and preserves browser denial/service-only grants',async()=>{
    await member(10); const before=await reminders();
    const preview=(await db.query<{v:Record<string,unknown>}>('select preview_due_gym_expiry_reminders() v')).rows[0].v;
    expect(preview).toMatchObject({eligible_count:1,timezone:'Asia/Kuala_Lumpur',period_start:period,expires_on:expiry,deadline_on:deadline});
    expect(JSON.stringify(preview)).not.toContain('encrypted-test-token'); expect(await reminders()).toEqual(before);
    for(const role of ['anon','authenticated']) {
      await db.exec('set role '+role);
      for(const table of ['gym_expiry_reminders','gym_expiry_reminder_settings','gym_expiry_reminder_attempts','gym_access_card_returns'])await expect(db.query('select * from '+table)).rejects.toThrow('permission denied');
      await expect(db.query('select queue_due_gym_expiry_reminders()')).rejects.toThrow('permission denied');
      await expect(db.query('select preview_due_gym_expiry_reminders()')).rejects.toThrow('permission denied');
      await expect(db.query("select resolve_gym_expiry_reminder_sent($1,'{}')",[id(999)])).rejects.toThrow('permission denied');
      await expect(returned(id(10))).rejects.toThrow('permission denied');
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    expect((await db.query('select queue_due_gym_expiry_reminders() v')).rows).toHaveLength(1);
    await db.exec('reset role');
    expect((await db.query<{relrowsecurity:boolean}>("select relrowsecurity from pg_class where relname in ('gym_expiry_reminders','gym_expiry_reminder_settings','gym_expiry_reminder_attempts','gym_access_card_returns')")).rows.every(r=>r.relrowsecurity)).toBe(true);
  });
});
