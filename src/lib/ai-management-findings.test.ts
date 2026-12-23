import {describe,expect,it} from 'vitest';
import {collectManagementFindings,type ManagementFinding} from './ai-management-findings';
import type {createAdminClient} from './supabase/admin';

type Query={table:string;select:string;options?:{count?:string;head?:boolean};filters:unknown[][];limit?:number;single?:boolean};
type Response={data:unknown;error:unknown;count?:number|null};
type Resolver=(q:Query)=>Response;
const ok=(data:unknown):Response=>({data,error:null});
const fail={data:null,error:{message:'PRIVATE supplier@example.test, token=secret'}} as const;
const now=new Date('2026-12-23T08:00:00Z');
const earlier=(minutes:number,date=now)=>new Date(+date-minutes*60_000).toISOString();
const get=(results:ManagementFinding[],key:string)=>results.find(f=>f.key===key)!;
const filters=(q:Query,op:string,col:string)=>q.filters.find(f=>f[0]===op&&f[1]===col)?.[2];

function mockDb(resolve:Resolver){
 const queries:Query[]=[];
 const db={from(table:string){
   const query:Query={table,select:'',filters:[]};
   const builder={
     select(columns:string,options?:Query['options']){query.select=columns;query.options=options;return builder},
     eq(col:string,val:unknown){query.filters.push(['eq',col,val]);return builder},
     is(col:string,val:unknown){query.filters.push(['is',col,val]);return builder},
     in(col:string,val:unknown){query.filters.push(['in',col,val]);return builder},
     or(filter:string){query.filters.push(['or',filter]);return builder},
     order(col:string,val:unknown){query.filters.push(['order',col,val]);return builder},
     limit(n:number){query.limit=n;return builder},
     maybeSingle(){query.single=true;return builder},
     then<T>(onfulfilled:(value:Response)=>T,onrejected?:(reason:unknown)=>T){
       queries.push({...query});
       return Promise.resolve().then(()=>resolve(query)).then(onfulfilled,onrejected)
     },
   };
   return builder
 }};
 return {db:db as unknown as ReturnType<typeof createAdminClient>,queries}
}

const settings={enabled:true,time:'09:00',startPeriod:'2026-11',holidays:[]};
const runs=[
 {id:'rental-pack',kind:'rental',period:'2026-12'},
 {id:'utilities-pack',kind:'utility',period:'2026-12'},
];
function normal(q:Query):Response {
 switch(q.table){
 case 'payment_mail_connections':return ok([{created_at:earlier(200),last_checked_at:earlier(1),last_error:null}]);
 case 'supplier_mail_connections':return ok([{created_at:earlier(200),last_checked_at:earlier(1)}]);
 case 'unifi_scheduled_mail_checks':return ok([{started_at:earlier(2),finished_at:earlier(1),state:'completed',receipt_errors:0,receipt_remaining:0}]);
 case 'billing_preview_settings':return ok(q.select.startsWith('utilityPeriod:')?{utilityPeriod:'2026-12'}:settings);
 case 'billing_preview_runs':return ok(q.single?{id:'rental-pack'}:runs);
 case 'billing_run_approvals':return ok([{run_id:'rental-pack',approved_at:earlier(100)}]);
 case 'billing_mail_dispatch':return ok([{run_id:'rental-pack',status:'sent',attempted_at:earlier(99),sent_at:earlier(98)}]);
 case 'billing_payment_evidence_deliveries':return ok(['rental','utility'].map(kind=>({kind,month:'2026-11-01',status:'sent',requested_at:'2026-12-01T01:00:00Z',sent_at:'2026-12-01T01:08:00Z',lease_until:null})));
 case 'maintenance_jobs':return {data:null,error:null,count:0};
 case 'checkout_rooms':return {data:null,error:null,count:2};
 case 'utility_meter_photo_readings':return {data:null,error:null,count:filters(q,'eq','status')==='unavailable'?0:24};
 default:throw new Error('Unexpected source: '+q.table);
 }
}

describe('read-only AI management evidence',()=>{
 it('uses bounded, scoped metadata and recognizes recorded evidence without promising inbox/PDF completeness',async()=>{
   const {db,queries}=mockDb(normal);
   const results=await collectManagementFindings(db,now);
   expect(results).toHaveLength(12);
   expect(new Set(results.map(f=>f.key)).size).toBe(results.length);
   expect(results.every(f=>f.severity==='info')).toBe(true);
   expect(get(results,'invoice-dispatch-rental').detail).toContain('does not confirm receipt');
   expect(get(results,'payment-evidence-utility').detail).toContain('not recipient Inbox confirmation');
   expect(get(results,'rental-pack-schedule').detail).toContain('does not prove');
   expect(get(results,'invoice-dispatch-utility').detail).toContain('No final approval');
   expect(queries.every(q=>q.limit!==undefined||q.single||q.options?.head)).toBe(true);
   expect(queries.map(q=>q.select).join(' ')).not.toMatch(/\*|token|email|signature|recipient|snapshot|photo|reading_value|sender/i);
   expect(queries.find(q=>q.table==='billing_payment_evidence_deliveries')?.filters).toContainEqual(['eq','month','2026-11-01']);
   expect(queries.find(q=>q.table==='billing_preview_runs'&&!q.single)?.filters).toContainEqual(['is','historical_balance',null]);
   expect(queries.filter(q=>q.table==='utility_meter_photo_readings').every(q=>q.options?.head&&q.options.count==='exact')).toBe(true);
 });
 it('isolates source failures and never exposes provider errors or reports healthy defaults',async()=>{
   const {db}=mockDb(q=>q.table==='supplier_mail_connections'?fail:q.table==='billing_preview_settings'?fail:normal(q));
   const results=await collectManagementFindings(db,now);
   for(const key of ['supplier-mail-heartbeat','rental-pack-schedule','meter-ocr-unavailable'])expect(get(results,key).severity).toBe('unknown');
   expect(get(results,'payment-mail-heartbeat').severity).toBe('info');
   expect(JSON.stringify(results)).not.toMatch(/PRIVATE|supplier@example|secret/);
 });
 it('distinguishes stale heartbeats, explicit failure, and a fresh incomplete cron',async()=>{
   const {db}=mockDb(q=>{
     if(q.table==='payment_mail_connections')return ok([{created_at:earlier(100),last_checked_at:earlier(40),last_error:'SECRET error detail'}]);
     if(q.table==='supplier_mail_connections')return ok([{created_at:earlier(100),last_checked_at:earlier(50)}]);
     if(q.table==='unifi_scheduled_mail_checks')return ok([{started_at:earlier(1),finished_at:null,state:'running',receipt_errors:0,receipt_remaining:0}]);
     return normal(q)
   });
   const results=await collectManagementFindings(db,now);
   expect(get(results,'payment-mail-heartbeat').severity).toBe('warning');
   expect(get(results,'supplier-mail-heartbeat').severity).toBe('warning');
   expect(get(results,'unifi-cron').severity).toBe('unknown');
   expect(JSON.stringify(results)).not.toContain('SECRET');
 });
 it('does not treat missing source rows, impossible timestamps, or multiple connections as healthy',async()=>{
   const {db}=mockDb(q=>{
     if(q.table==='payment_mail_connections')return ok([{created_at:earlier(100),last_checked_at:earlier(-10),last_error:null}]);
     if(q.table==='supplier_mail_connections')return ok([{created_at:earlier(200),last_checked_at:earlier(2)},{created_at:earlier(100),last_checked_at:earlier(1)}]);
     if(q.table==='unifi_scheduled_mail_checks')return ok([]);
     return normal(q)
   });
   const results=await collectManagementFindings(db,now);
   for(const key of ['payment-mail-heartbeat','supplier-mail-heartbeat','unifi-cron'])expect(get(results,key).severity).toBe('unknown');
 });
 it('keeps first-calendar-day collection delivery separate from the postponed rental invoice schedule',async()=>{
   const date=new Date('2026-11-01T01:31:00Z'); // Sunday.
   const {db,queries}=mockDb(q=>{
     if(q.table==='billing_preview_settings'&&!q.select.startsWith('utilityPeriod:'))return ok({...settings,holidays:['2026-11-02']});
     if(q.table==='billing_preview_runs')return ok(q.single?null:[]);
     return normal(q)
   });
   const results=await collectManagementFindings(db,date);
   expect(get(results,'rental-pack-schedule').severity).toBe('info');
   expect(get(results,'rental-pack-schedule').detail).toContain('2026-11-03');
   expect(queries.some(q=>q.table==='billing_preview_runs'&&q.single)).toBe(false);
   // Collection automation starts with November receipts and their December delivery.
   expect(queries.some(q=>q.table==='billing_payment_evidence_deliveries')).toBe(false);
 });
 it('checks prior-month delivery on a Sunday without requiring a postponed rental pack',async()=>{
   const {db,queries}=mockDb(q=>{
     if(q.table==='billing_payment_evidence_deliveries')return ok([]);
     if(q.table==='billing_preview_runs')return ok(q.single?null:[]);
     if(q.table==='billing_preview_settings'&&!q.select.startsWith('utilityPeriod:'))return ok({...settings,holidays:['2027-08-02']});
     return normal(q)
   });
   const results=await collectManagementFindings(db,new Date('2027-08-01T01:31:00Z')); // Sunday
   expect(get(results,'rental-pack-schedule')).toMatchObject({severity:'info',detail:expect.stringContaining('2027-08-03')});
   expect(get(results,'payment-evidence-rental')).toMatchObject({severity:'warning',detail:expect.stringContaining('2027-07')});
   expect(get(results,'payment-evidence-utility').severity).toBe('warning');
   expect(queries.some(q=>q.table==='billing_preview_runs'&&q.single)).toBe(false);
   expect(queries.find(q=>q.table==='billing_payment_evidence_deliveries')?.filters).toContainEqual(['eq','month','2027-07-01']);
 });
 it('reports an audited failed or overdue running Unifi check rather than inferring success from a scheduled route',async()=>{
   for(const row of [
     {started_at:earlier(8),finished_at:earlier(7),state:'failed',receipt_errors:0,receipt_remaining:0},
     {started_at:earlier(6),finished_at:null,state:'running',receipt_errors:0,receipt_remaining:0},
     {started_at:earlier(6),finished_at:earlier(5),state:'needs_review',receipt_errors:2,receipt_remaining:1},
   ]){
     const {db}=mockDb(q=>q.table==='unifi_scheduled_mail_checks'?ok([row]):normal(q));
     const results=await collectManagementFindings(db,now);
     expect(get(results,'unifi-cron').severity).toBe('warning');
   }
 });
 it('waits until 09:30 MYT before alleging absent monthly deliveries or pack, then reports both missing',async()=>{
   const mock=(q:Query)=>q.table==='billing_payment_evidence_deliveries'?ok([]):q.table==='billing_preview_runs'?ok(q.single?null:[]):normal(q);
   const early=mockDb(mock);
   const earlyResults=await collectManagementFindings(early.db,new Date('2026-12-01T01:29:59Z'));
   for(const key of ['payment-evidence-rental','payment-evidence-utility','rental-pack-schedule'])expect(get(earlyResults,key).severity).toBe('info');
   const late=mockDb(mock);
   const lateResults=await collectManagementFindings(late.db,new Date('2026-12-01T01:30:00Z'));
   for(const key of ['payment-evidence-rental','payment-evidence-utility','rental-pack-schedule'])expect(get(lateResults,key).severity).toBe('warning');
   expect(get(lateResults,'rental-pack-schedule').detail).toContain('empty eligible tenancy set');
 });
 it('reports an uncertain monthly delivery and a missing approved dispatch without suggesting a blind resend',async()=>{
   const {db}=mockDb(q=>{
     if(q.table==='billing_payment_evidence_deliveries')return ok([{kind:'rental',month:'2026-11-01',status:'uncertain',requested_at:earlier(100),sent_at:null,lease_until:null}]);
     if(q.table==='billing_mail_dispatch')return ok([]);
     return normal(q)
   });
   const results=await collectManagementFindings(db,now);
   expect(get(results,'payment-evidence-rental')).toMatchObject({severity:'warning',detail:expect.stringContaining('do not resend blindly')});
   expect(get(results,'payment-evidence-utility')).toMatchObject({severity:'warning',detail:expect.stringContaining('No 2026-11 delivery record')});
   expect(get(results,'invoice-dispatch-rental')).toMatchObject({severity:'warning',detail:expect.stringContaining('no linked dispatch')});
   expect(get(results,'invoice-dispatch-utility').severity).toBe('info');
 });
 it('never treats an unrelated or unconfirmed OCR result as a verified reading or charge',async()=>{
   const {db}=mockDb(q=>{
     if(q.table==='utility_meter_photo_readings')return {data:null,error:null,count:filters(q,'eq','status')==='unavailable'?19:24};
     return normal(q)
   });
   let results=await collectManagementFindings(db,now);
   expect(get(results,'meter-ocr-unavailable')).toMatchObject({severity:'warning',detail:expect.stringContaining('19 of 24')});
   expect(get(results,'meter-ocr-unavailable').detail).toContain('AI charges are unverified');
   const drift=mockDb(q=>q.table==='utility_meter_photo_readings'?{data:null,error:null,count:filters(q,'eq','status')==='unavailable'?19:1}:normal(q));
   results=await collectManagementFindings(drift.db,now);
   expect(get(results,'meter-ocr-unavailable').severity).toBe('unknown');
 });
 it('degrades safely on rejected queries or an invalid snapshot date',async()=>{
   const {db,queries}=mockDb(q=>{if(q.table==='unifi_scheduled_mail_checks')throw Error('PRIVATE failure');return normal(q)});
   const results=await collectManagementFindings(db,now);
   expect(get(results,'unifi-cron').severity).toBe('unknown');
   expect(JSON.stringify(results)).not.toContain('PRIVATE');
   const prior=queries.length;
   expect((await collectManagementFindings(db,new Date(NaN))).every(f=>f.severity==='unknown')).toBe(true);
   expect(queries).toHaveLength(prior);
 });
});
