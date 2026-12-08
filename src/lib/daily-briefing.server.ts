import {createClient} from './supabase/server';
import {createAdminClient} from './supabase/admin';
import {pendingDocumentReviews} from './document-review';
import {documentReviewerStage} from './document-review-status';
import {listUnifiInvoices} from './unifi-invoices';
import {listUnifiReceipts} from './unifi-receipts';
import {unifiPaymentFollowups} from './unifi-receipt-details';
import {getUnifiInvoiceFollowUp} from './unifi-invoice-follow-up';
import {membershipEnabled} from './membership';
import {briefingDate,checkoutBriefingCounts,roomKey,type BriefingRoom,type BriefingSection,type DailyBriefingData} from './daily-briefing';
import type {Profile} from './types';

// Never silently truncate room totals at the Data API page limit.
export async function briefingRows<T>(query:(start:number,end:number)=>PromiseLike<{data:T[]|null;error:unknown}>) {
 const rows:T[]=[];
 for(let start=0;;start+=500){const result=await query(start,start+499);if(result.error)throw Error('Source unavailable');rows.push(...result.data??[]);if((result.data?.length??0)<500)return rows;}
}
async function count(query:PromiseLike<{count:number|null;error:unknown}>) {const result=await query;if(result.error||result.count===null)throw Error('Source unavailable');return result.count;}
const head={count:'exact' as const,head:true};
export async function loadDailyBriefing(profile:Profile):Promise<DailyBriefingData> {
 const db=await createClient(),admin=createAdminClient(),date=briefingDate(),stage=documentReviewerStage(profile.id);
 const seen=await admin.from('daily_briefing_views').select('user_id').eq('user_id',profile.id).eq('briefing_date',date).maybeSingle();
 if(seen.error)throw Error('Briefing history unavailable');
 const sections:BriefingSection[]=[];
 const section=async(title:string,load:()=>Promise<BriefingSection['items']>)=>{try{sections.push({title,items:await load()});}catch{sections.push({title,items:[],error:'Unable to refresh this section. Please retry.'});}};
 const jobs:Promise<void>[]=[];
 const isAdmin=profile.role==='admin',staff=profile.role==='maintenance_staff',cleaner=profile.role==='cleaner',viewer=profile.role==='management_viewer';
 // Every elevated read below follows a fresh active-profile check in the API.
 // Read-only identities receive only counts from their existing visible module.
 if(profile.role==='gym_patrol')jobs.push(section('Gym member status',async()=>{
  if(!membershipEnabled())return [];
  const [active,expired,blocked]=await Promise.all([
   count(admin.from('memberships').select('id',head).eq('status','active').gte('expires_on',date)),
   count(admin.from('memberships').select('id',head).eq('status','active').lt('expires_on',date)),
   count(admin.from('memberships').select('id',head).in('status',['suspended','cancelled'])),
  ]);
  return [{label:'Active members',count:active,href:'/gym?group=active'},{label:'Expired members',count:expired,href:'/gym?group=expired'},{label:'Suspended / cancelled',count:blocked,href:'/gym?group=blocked'}];
 }));
 if((isAdmin&&stage!=='james')||staff||viewer)jobs.push(section(isAdmin||viewer?'Complaints':'My complaint jobs',async()=>{
  if(isAdmin||viewer){
   const pending=await briefingRows<{id:string;block_id:number|null;room_no:string}>( (s,e)=>db.from('complaints').select('id,block_id,room_no').eq('status','new').order('id').range(s,e));
   const received=await count(db.from('complaints').select('id',head).gte('submitted_at',date+'T00:00:00+08:00').lt('submitted_at',new Date(Date.parse(date+'T00:00:00+08:00')+86400000).toISOString()));
   return [{label:'Rooms awaiting complaint assignment',count:new Set(pending.map(roomKey)).size,href:'/admin/complaints?status=new',detail:'Includes earlier pending rooms · Each room counted once'},{label:'Today received complaints',count:received,href:'/admin/complaints',detail:'Includes complaints already completed today'}];
  }
  const statuses=[['assigned','Pending Repair'],['in_progress','In Progress'],['pending_material','Pending Material'],['waiting_checkout','Waiting for check-out']] as const;
  const counts=await Promise.all(statuses.map(([status])=>count(db.from('maintenance_jobs').select('id',head).eq('assigned_to',profile.id).eq('status',status))));
  const monitoring=await count(db.from('maintenance_jobs').select('id',head).eq('assigned_to',profile.id).eq('status','under_monitoring').or(`monitoring_review_at.lt.${new Date(Date.parse(date+'T00:00:00+08:00')+86400000).toISOString()},monitoring_review_at.is.null`));
  return [...statuses.map(([status,label],i)=>({label,count:counts[i],href:'/staff/tasks?status='+status})),{label:'Monitoring review due',count:monitoring,href:'/staff/monitoring'}];
 }));
 if((isAdmin&&stage!=='james')||viewer||staff||cleaner||profile.role==='checkout_viewer')jobs.push(section('Check-out Rooms',async()=>{
  const external=profile.role==='checkout_viewer';
  const source=external?admin:db;
  const rooms=await briefingRows<BriefingRoom>((s,e)=>{
   let q=source.from('checkout_rooms').select('id,block_id,room_no,status,assigned_to,cleaner_id,cleaner:profiles!cleaner_id(full_name),checkout_defects(description,status,work_scope)').is('deleted_at',null).is('batch_archived_at',null).order('id').range(s,e);
   if(staff)q=q.eq('assigned_to',profile.id);if(cleaner)q=q.eq('cleaner_id',profile.id);return q;
  });
  const totals=checkoutBriefingCounts(rooms,external?'management_viewer':profile.role,profile.id),href=external?'/checkout-summary':isAdmin||viewer?'/admin/checkouts':'/staff/checkouts';
  if(external)return [{label:'Rooms with unfinished reported work',count:new Set(rooms.filter(r=>r.status!=='ready_for_occupancy'&&r.checkout_defects.some(d=>d.work_scope!=='utmspace_reference'&&d.status!=='rectified')).map(roomKey)).size,href},{label:'Ready for Occupancy',count:totals.ready,href}];
  const cleanerGroups=new Map<string,{name:string;rooms:Set<string>}>();
  if(isAdmin||viewer)for(const room of rooms){if(room.status!=='cleaning'||!room.cleaner_id)continue;const name=(Array.isArray(room.cleaner)?room.cleaner[0]:room.cleaner)?.full_name??'Assigned cleaner';const group=cleanerGroups.get(room.cleaner_id)??{name,rooms:new Set<string>()};group.rooms.add(roomKey(room));cleanerGroups.set(room.cleaner_id,group);}
  const cleanerDetail=[...cleanerGroups.values()].map(g=>`${g.name}: ${g.rooms.size}`).join(' · ');
  const items=[];
  if(!cleaner)items.push({label:'Rooms with unfinished repair defects',count:totals.repair,href,detail:staff?'Assigned to you · Each room counted once':'Current batch · Each room counted once'});
  if(!staff)items.push({label:'Rooms awaiting cleaning completion',count:totals.cleaning,href,detail:cleaner?'Handed over to you · Cleaning remains unfinished':cleanerDetail||'Handed over to cleaners · Cleaning remains unfinished'});
  if(isAdmin&&(profile.is_super_admin||['mary','fikri'].includes(profile.username))){const queue=await db.rpc('checkout_housekeeping_queue');if(queue.error)throw Error('Queue unavailable');const rooms=(queue.data as {rooms?:{id:string}[]}|null)?.rooms??[];items.push({label:'Rooms awaiting cleaner assignment',count:rooms.length,href:'/admin/checkouts',detail:'Repair and painting handover rules apply'});}
  return items;
 }));
 if((isAdmin&&stage!=='james')||staff||cleaner)jobs.push(section('Today and follow-up',async()=>{
  let tasks=db.from('admin_daily_tasks').select('id',head).lte('task_date',date).neq('status','completed');
  if(!isAdmin)tasks=tasks.eq('assigned_to',profile.id);
  let visits=db.from('appointments').select('id',head).eq('appointment_date',date).not('status','in','("completed","cancelled","no_show")');
  if(!isAdmin)visits=visits.eq('assigned_staff',profile.id);
  const [taskCount,appointmentCount]=await Promise.all([count(tasks),count(visits)]);
  const base=isAdmin?'/admin':'/staff';
  const items=[{label:isAdmin?'Unfinished daily tasks':'My unfinished daily tasks',count:taskCount,href:base+'/daily-tasks',detail:'Due today and carried forward'},{label:'Today’s appointments',count:appointmentCount,href:base+(isAdmin||cleaner?'/calendar':'/appointments')}];
  if(!cleaner){let requests=db.from('material_requests').select('id',head).in('status',isAdmin?['pending']:['pending','approved']);if(!isAdmin)requests=requests.eq('requested_by',profile.id);items.push({label:isAdmin?'Material requests awaiting review':'My pending / approved material requests',count:await count(requests),href:base+(isAdmin?'/material-requests':'/material-request'),detail:'Approved material is not necessarily issued'});}
  return items;
 }));
 if(isAdmin&&stage!=='james')jobs.push(section('Payment verification',async()=>{
  const payments=count(admin.from('payment_mail_messages').select('id',head).not('ingestion_completed_at','is',null).in('status',['pending_verification','needs_review']));
  const items=[{label:'Rental / Utilities payments to verify',count:await payments,href:'/admin/payment-verification'}];
  if(membershipEnabled()){
   const [registration,renewal,requests]=await Promise.all([count(admin.from('membership_payments').select('id',head).eq('status','pending_verification').eq('kind','registration')),count(admin.from('membership_payments').select('id',head).eq('status','pending_verification').eq('kind','renewal')),count(admin.from('membership_requests').select('id',head).eq('status','pending').eq('request_type','renew'))]);
   items.push({label:'Gym registrations to review',count:registration,href:'/admin/members#payment-verification'},{label:'Gym renewals to review',count:renewal+requests,href:'/admin/members'});
  }
  return items;
 }));
 if(isAdmin&&stage!=='james')jobs.push(section('Unifi follow-up',async()=>{
  const [invoices,receipts,followup]=await Promise.all([listUnifiInvoices(),listUnifiReceipts(),getUnifiInvoiceFollowUp()]);
  if(!['ready','reviewed'].includes(followup.health))throw Error('Unifi sync needs checking');
  return [{label:'Unifi bills requiring payment receipt checks',count:unifiPaymentFollowups(invoices,receipts).length,href:'/admin/unifi-invoices',detail:'Due within 7 days or overdue · Match payment evidence'}, {label:'Unifi bills not yet received',count:followup.missing.length,href:'/admin/unifi-invoices'}];
 }));
 if(isAdmin&&stage)jobs.push(section(stage==='james'?'Awaiting your approval':'Awaiting your verification',async()=>{
  // Read-only mode deliberately performs no generation, mail or push maintenance.
  const docs=await pendingDocumentReviews(profile.id,{readOnly:true});
  const items:BriefingSection['items']=[];
  for(const title of [...new Set(docs.map(d=>d.title))]){const group=docs.filter(d=>d.title===title);const amount=group.reduce((n,d)=>n+(d.amount??0),0);items.push({label:title,count:group.length,href:group[0].href,detail:new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR'}).format(amount)});}
  const stages=stage==='james'?['james']:['verification',stage];
  const [unifi,supplier,compliance]=await Promise.all([
   count(admin.from('unifi_invoices').select('id',head).in('review_stage',stages)),
   count(db.from('compliance_cycle_documents').select('id',head).is('cycle_id',null).eq('kind','quotation').eq('source','supplier_email').in('review_stage',stages)),
   count(db.from('compliance_cycle_documents').select('id',head).not('cycle_id','is',null).in('review_stage',stages)),
  ]);
  items.push({label:'Unifi bills',count:unifi,href:'/admin/unifi-invoices'},{label:'Supplier quotations',count:supplier,href:'/documents/suppliers'},{label:'Cert & Servicing documents',count:compliance,href:'/admin/cert-servicing'});
  if(stage==='james')items.push({label:'Purchase orders',count:await count(db.from('inventory_purchase_orders').select('id',head).is('approved_at',null)),href:'/admin/inventory/purchase-orders'});
  return items;
 }));
 await Promise.all(jobs);
 // Stable role-specific ordering, independent of which source finishes first.
 const order=['Complaints','My complaint jobs','Check-out Rooms','Payment verification','Awaiting your approval','Awaiting your verification','Unifi follow-up','Today and follow-up','Gym member status'];
 sections.sort((a,b)=>order.indexOf(a.title)-order.indexOf(b.title));
 return {owner:profile.id,name:profile.full_name,date,updatedAt:new Date().toISOString(),due:!seen.data,sections};
}
