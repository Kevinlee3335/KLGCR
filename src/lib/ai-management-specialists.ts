import {z} from 'zod';
import type {createAdminClient} from './supabase/admin';
import type {ManagementFinding} from './ai-management-findings';
import type {ManagementRole} from './ai-management-roles';
type DB=ReturnType<typeof createAdminClient>;
export type CountResult={count:number|null;error:unknown};
const head={count:'exact',head:true} as const;
const count=(r:CountResult)=>{if(r.error)throw Error('Source unavailable');return z.number().int().nonnegative().parse(r.count);};
function localDay(now:Date){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);}
const make=(key:string,agent:ManagementRole,title:string,href:string,detail:string,severity:ManagementFinding['severity']='info'):ManagementFinding=>({key,agent,title,href,detail,severity});
async function check(key:string,agent:ManagementRole,title:string,href:string,read:()=>Promise<{detail:string;warning?:boolean}>):Promise<ManagementFinding>{
 try{const info=await read();return make(key,agent,title,href,info.detail,info.warning?'warning':'info');}
 catch{return make(key,agent,title,href,'Source records could not be verified for this check. Review the source page; no zero count or completion is assumed.','unknown');}
}
export async function collectSpecialistFindings(db:DB,now:Date):Promise<ManagementFinding[]>{
 const today=localDay(now),month=today.slice(0,7);
 // Separate source failures. Bound stock scan to 2000 active entries; no raw item names or financial documents.
 return Promise.all([
  check('manager-priorities','manager','Management work review','/admin/daily-tasks',async()=>{
   const n=count(await db.from('admin_daily_tasks').select('id',head).lte('task_date',today).in('status',['pending','accepted','in_progress']));
   return {detail:`${n} recorded Admin task(s) are due today or earlier and not marked completed. Review their recorded status; no work is reassigned.`,warning:n>0};
  }),
  check('maintenance-intake','maintenance','Today received complaints','/admin/complaints',async()=>{
   const n=count(await db.from('complaints').select('id',head).gte('submitted_at',today+'T00:00:00+08:00').lte('submitted_at',now.toISOString()));
   return {detail:`${n} complaints received today MYT, irrespective of subsequent completion. This count does not imply all complaints are unresolved.`};
  }),
  check('maintenance-urgent','maintenance','Urgent repair and intake queue','/admin/jobs',async()=>{
   const [jobs,intake]=await Promise.all([
    db.from('maintenance_jobs').select('id',head).eq('priority','urgent').in('status',['assigned','in_progress','pending_material','under_monitoring','waiting_checkout']).or('work_state.is.null,work_state.neq.kiv'),
    db.from('complaints').select('id',head).eq('priority','urgent').in('status',['new','under_review']),
   ]).then(a=>a.map(count));
   return {detail:`Urgent active repair jobs: ${jobs}; urgent complaint records awaiting review: ${intake}. Review original priority and assignments.`,warning:jobs+intake>0};
  }),
  check('housekeeping-pending','housekeeping','Cleaning and verification queue','/admin/checkouts',async()=>{
   const q=(status:string)=>db.from('checkout_rooms').select('id',head).is('deleted_at',null).is('batch_archived_at',null).eq('status',status);
   const [cleaning,verification]=await Promise.all([q('cleaning'),q('verification')]).then(a=>a.map(count));
   return {detail:`Active recorded rooms: ${cleaning} at Cleaning and ${verification} at Verification. Painting and maintenance handover requirements stay unchanged.`,warning:cleaning+verification>0};
  }),
  check('finance-review','finance','Gym payments pending review','/admin/members',async()=>{
   const n=count(await db.from('membership_payments').select('id',head).eq('status','pending_verification'));
   return {detail:`${n} membership payment record(s) have Pending Verification status. This does not verify money receipt or authorize payment.`,warning:n>0};
  }),
  check('finance-balances','finance','Approved rental and utilities invoice balances','/admin/billing',async()=>{
   const r=await db.rpc('klgcr_ai_management_invoice_balances');
   if(r.error)throw Error('Unverified balances');
   const x=z.object({rentalBilled:z.number().nonnegative(),rentalOutstanding:z.number().nonnegative(),utilityBilled:z.number().nonnegative(),utilityOutstanding:z.number().nonnegative()}).parse(r.data);
   if(x.rentalOutstanding>x.rentalBilled||x.utilityOutstanding>x.utilityBilled)throw Error('Unverified balances');
   return {detail:`Recorded approved balance: Rental RM ${x.rentalOutstanding.toFixed(2)} of RM ${x.rentalBilled.toFixed(2)} billed; Utilities RM ${x.utilityOutstanding.toFixed(2)} of RM ${x.utilityBilled.toFixed(2)} billed. Based on recorded allocations; not an aged arrears or bank confirmation.`,warning:x.rentalOutstanding+x.utilityOutstanding>0};
  }),
  check('inventory-reorder','inventory','Inventory reorder and quantity review','/admin/inventory',async()=>{
   const r=await db.from('inventory_items').select('balance_qty,reorder_level,quantity_unverified',{count:'exact'}).eq('is_active',true).limit(2000);
   if(r.error||r.count===null||r.count>2000||r.data?.length!==r.count)throw Error('Incomplete stock coverage');
   const rows=z.array(z.object({balance_qty:z.number(),reorder_level:z.number().nullable(),quantity_unverified:z.boolean().nullable()})).parse(r.data);
   const verified=rows.filter(x=>!x.quantity_unverified&&x.reorder_level!==null);
   const low=verified.filter(x=>x.balance_qty<=x.reorder_level!);
   const unverified=rows.length-verified.length;
   return {detail:`${rows.length} active items, ${low.length} at or below recorded reorder level; ${unverified} need quantity/reorder verification. No inventory adjustment is made.`,warning:low.length+unverified>0};
  }),
  check('purchasing-orders','purchasing','Purchase-order approval queue','/admin/material-requests',async()=>{
   const n=count(await db.from('inventory_purchase_orders').select('id',head).not('requested_at','is',null).is('approved_at',null));
   return {detail:`${n} submitted purchase order(s) have no recorded approval timestamp. Review existing PO workflow; no approval or order is generated.`,warning:n>0};
  }),
  check('purchasing-quotations','purchasing','Quotation approval queue','/admin/quotations',async()=>{
   // Read-only JSON projection from the existing registry; do not use registry loader, which may seed.
   const r=await db.from('quotation_registry').select('items:value->quotes').eq('id',1).maybeSingle();
   if(r.error||!r.data)throw Error('Missing registry');
   const rows=z.array(z.object({approvedAt:z.string().optional().nullable()})).max(2000).parse(r.data.items);
   const pending=rows.filter(x=>!x.approvedAt).length;
   return {detail:`${pending} of ${rows.length} quotation records have no recorded approval timestamp. Existing quotation approval rules remain unchanged.`,warning:pending>0};
  }),
  check('purchasing-supplier-approval','purchasing','Supplier quotation review','/admin/document-review',async()=>{
   const n=count(await db.from('compliance_cycle_documents').select('id',head).eq('kind','quotation').eq('source','supplier_email').neq('review_stage','approved'));
   return {detail:`${n} linked supplier quotations are not marked approved. Original supplier files and existing verification steps remain unchanged.`,warning:n>0};
  }),
  check('safety-checks','safety','Current month fire inspection evidence','/admin/cert-servicing',async()=>{
   const q=(scope:string)=>db.from('fire_safety_compliance_checks').select('record_id',head).eq('period',month).eq('scope',scope);
   const [ab,cd]=await Promise.all([q('ab'),q('cd')]).then(a=>a.map(count));
   return {detail:`Recorded fire inspection check rows for ${month}: AB ${ab}, CD ${cd}. A recorded check is not proof every required inspection or repair is complete.`,warning:ab===0||cd===0};
  }),
  check('safety-cycles','safety','Certificate and inspection due review','/admin/cert-servicing',async()=>{
   const n=count(await db.from('compliance_cycles').select('id,compliance_records!inner(record_type)',head).eq('status','open').neq('compliance_records.record_type','servicing').lte('due_date',today));
   return {detail:`${n} open non-servicing compliance cycle(s) are due by today MYT. Check official inspection and certificate evidence.`,warning:n>0};
  }),
  check('contractor-cycles','contractor','Contractor scheduled service follow-up','/admin/cert-servicing',async()=>{
   const q=(scheduled:boolean)=>{const query=db.from('compliance_cycles').select('id,compliance_records!inner(record_type)',head).eq('status','open').eq('compliance_records.record_type','servicing').lte('due_date',today);
    return scheduled?query.not('scheduled_on','is',null):query.is('scheduled_on',null);};
   const [unscheduled,scheduled]=await Promise.all([q(false),q(true)]).then(a=>a.map(count));
   return {detail:`${unscheduled} open servicing cycle(s) due by today without a scheduled date; ${scheduled} have a scheduled date. Scheduled does not mean completed or overdue; inspect existing records.`,warning:unscheduled>0};
  }),
 ]);
}
