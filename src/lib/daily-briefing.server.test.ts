// @vitest-environment node
import {beforeEach,describe,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({calls:[] as {client:string;table:string;filters:[string,unknown[]][]}[],fail:'',rooms:[] as unknown[],docs:vi.fn(async()=>[])}));
function database(client:string){return {from(table:string){const call={client,table,filters:[] as [string,unknown[]][]};h.calls.push(call);const q=new Proxy({}, {get(_,method){if(method==='then')return (resolve:(v:unknown)=>void)=>resolve({data:table==='daily_briefing_views'?null:table==='checkout_rooms'?h.rooms:[],count:table==='payment_mail_messages'?4:0,error:table===h.fail?{message:'offline'}:null});return(...args:unknown[])=>{call.filters.push([String(method),args]);return q;};}});return q;},rpc:vi.fn(async()=>({data:{rooms:[]},error:null}))};}
vi.mock('./supabase/server',()=>({createClient:async()=>database('session')}));
vi.mock('./supabase/admin',()=>({createAdminClient:()=>database('server')}));
vi.mock('./document-review',()=>({pendingDocumentReviews:h.docs}));
vi.mock('./membership',()=>({membershipEnabled:()=>false}));
vi.mock('./unifi-invoices',()=>({listUnifiInvoices:async()=>[]}));
vi.mock('./unifi-receipts',()=>({listUnifiReceipts:async()=>[]}));
vi.mock('./unifi-invoice-follow-up',()=>({getUnifiInvoiceFollowUp:async()=>({health:'ready',missing:[]})}));
import {briefingRows,loadDailyBriefing} from './daily-briefing.server';
import type {Profile} from './types';
const profile=(role:Profile['role'],id='staff-a'):Profile=>({id,role,username:'employee',full_name:'Employee',is_active:true});
beforeEach(()=>{h.calls=[];h.fail='';h.rooms=[];h.docs.mockReset().mockResolvedValue([]);});
describe('daily briefing reads',()=>{
 it('scopes staff work and appointments to their own identity without reading finance',async()=>{
  const result=await loadDailyBriefing(profile('maintenance_staff'));
  for(const call of h.calls.filter(c=>['maintenance_jobs','checkout_rooms','appointments','admin_daily_tasks','material_requests'].includes(c.table))){expect(call.filters).toContainEqual(['eq',[call.table==='appointments'?'assigned_staff':call.table==='material_requests'?'requested_by':'assigned_to','staff-a']]);}
  expect(result.sections.some(s=>s.error)).toBe(false);expect(h.calls.some(c=>c.table==='payment_mail_messages')).toBe(false);expect(h.docs).not.toHaveBeenCalled();
 });
 it('uses cleaner handover ownership and never reads payment queues',async()=>{
  const result=await loadDailyBriefing(profile('cleaner','cleaner-a'));
  expect(result.sections.flatMap(s=>s.items).find(i=>i.label==='Today’s appointments')?.href).toBe('/staff/calendar');
  expect(h.calls.find(c=>c.table==='checkout_rooms')?.filters).toContainEqual(['eq',['cleaner_id','cleaner-a']]);expect(h.docs).not.toHaveBeenCalled();
 });
 it('shows James only his current approval queues and reads documents without side effects',async()=>{
  const result=await loadDailyBriefing(profile('admin','eeab5f04-30c3-42bd-a095-58e56c814358'));
  expect(result.sections.map(s=>s.title)).toEqual(['Awaiting your approval']);expect(h.docs).toHaveBeenCalledWith('eeab5f04-30c3-42bd-a095-58e56c814358',{readOnly:true});
  expect(h.calls.find(c=>c.table==='unifi_invoices')).toMatchObject({client:'server'});
  expect(h.calls.find(c=>c.table==='unifi_invoices')?.filters).toContainEqual(['in',['review_stage',['james']]]);
 });
 it('counts pending payment sources, excluding resolved or incomplete intake',async()=>{
  const result=await loadDailyBriefing(profile('admin'));
  expect(result.sections.find(s=>s.title==='Payment verification')?.items[0].count).toBe(4);
  const filters=h.calls.find(c=>c.table==='payment_mail_messages')?.filters;
  expect(filters).toContainEqual(['in',['status',['pending_verification','needs_review']]]);expect(filters).toContainEqual(['not',['ingestion_completed_at','is',null]]);
 });
 it('fails each unavailable source visibly without producing a zero',async()=>{
  h.fail='checkout_rooms';const result=await loadDailyBriefing(profile('maintenance_staff'));
  expect(result.sections.find(s=>s.title==='Check-out Rooms')).toMatchObject({items:[],error:expect.any(String)});
 });
 it('limits UTMSPACE to its permitted current-batch summary',async()=>{
  const result=await loadDailyBriefing(profile('checkout_viewer'));
  expect(result.sections.map(s=>s.title)).toEqual(['Check-out Rooms']);expect(h.calls.map(c=>c.table)).toEqual(['daily_briefing_views','checkout_rooms']);
  expect(h.calls[1].filters).toContainEqual(['is',['batch_archived_at',null]]);expect(result.sections[0].items.every(i=>i.href==='/checkout-summary')).toBe(true);
 });
 it('paginates beyond 1000 and discards an incomplete result on error',async()=>{
  const query=vi.fn(async(s:number)=>({data:Array.from({length:s<1000?500:2},(_,i)=>s+i),error:null}));expect(await briefingRows(query)).toHaveLength(1002);expect(query).toHaveBeenCalledTimes(3);
  await expect(briefingRows(async(s)=>({data:s?null:Array(500).fill(1),error:s?{}:null}))).rejects.toThrow();
 });
});

it('shows deduplicated Maintenance and Cleaner owners with matching filtered detail links',async()=>{
 const room={id:'a101',block_id:1,room_no:'A101',status:'rectification',assigned_to:'staff-a',cleaner_id:null,assignee:{full_name:'Abdullah'},checkout_defects:[{description:'Socket damaged',status:'open',work_scope:'maintenance'}]};
 h.rooms=[room,{...room,id:'copy'}, {...room,id:'a102',room_no:'A102',status:'cleaning',cleaner_id:'cleaner-a',cleaner:{full_name:'Ariffin'},checkout_defects:[]}];
 const result=await loadDailyBriefing(profile('admin'));
 expect(result.sections.find(s=>s.title==='Check-out Rooms')?.items).toEqual([
 {label:'Rooms with unfinished repair defects',count:1,href:'/admin/checkouts/outstanding?work=maintenance',detail:'Abdullah: 1'},
 {label:'Rooms awaiting cleaning completion',count:1,href:'/admin/checkouts/outstanding?work=cleaner',detail:'Ariffin: 1'},
 ]);
});
