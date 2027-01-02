// Read-only operational evidence. Never sends mail, writes business records,
// calls OCR, or discloses source messages, document contents or error strings.
import {z} from 'zod';
import {daySchema, defaultBillingConfig, malaysiaClock, monthSchema} from './billing-preview';
import {automaticRentalDecision} from './rental-automation';
import {PAYMENT_MAIL_HEARTBEAT_MS} from './payment-mail/rules';
import type {ManagementRole} from './ai-management-roles';
import type {createAdminClient} from './supabase/admin';

export type ManagementFinding = {
  key:string;
  agent:ManagementRole;
  severity:'critical'|'warning'|'info'|'unknown';
  title:string;
  detail:string;
  href?:string;
};
type Db=ReturnType<typeof createAdminClient>;
type Base=Omit<ManagementFinding,'severity'|'detail'>;
type Kind='rental'|'utility';
const kinds:Kind[]=['rental','utility'];
const minute=60_000;
// Expected 5-minute checks; allow scheduling and provider jitter.
const unifiHeartbeatGrace=20*minute;
const supplierHeartbeatGrace=45*minute;
const deliveryGrace=30*minute;
const labels:Record<Kind,string>={rental:'Rental',utility:'Utilities'};
const paymentHeartbeat:Base={key:'payment-mail-heartbeat',agent:'it',title:'Payment mailbox scan',href:'/admin/payment-verification'};
const supplierHeartbeat:Base={key:'supplier-mail-heartbeat',agent:'it',title:'Supplier mailbox scan',href:'/documents/suppliers'};
const unifiCheck:Base={key:'unifi-cron',agent:'it',title:'Unifi scheduled mailbox check',href:'/admin/unifi-invoices'};
const rentalGeneration:Base={key:'rental-pack-schedule',agent:'it',title:'Scheduled rental invoice pack',href:'/admin/billing'};
const ocrCheck:Base={key:'meter-ocr-unavailable',agent:'it',title:'Utility meter photo recognition',href:'/admin/billing'};
const evidenceBase=(kind:Kind):Base=>({key:`payment-evidence-${kind}`,agent:'manager',title:`${labels[kind]} monthly receipt and proof delivery`,href:'/admin/billing/payment-evidence'});
const invoiceBase=(kind:Kind):Base=>({key:`invoice-dispatch-${kind}`,agent:'manager',title:`${labels[kind]} approval-to-dispatch reconciliation`,href:'/admin/billing'});

const finding=(base:Base,severity:ManagementFinding['severity'],detail:string):ManagementFinding=>({...base,severity,detail});
const unknown=(base:Base)=>finding(base,'unknown','Source evidence is unavailable or incomplete. No success or failure can be confirmed.');
const timestamp=z.string().min(1);
const stamp=(value:string|null|undefined,now:Date):number|null=>{
  if(!value)return null;
  const t=Date.parse(value);
  return Number.isFinite(t)&&t<=+now?t:null;
};
const elapsed=(t:number,now:Date)=>Math.floor((+now-t)/minute);
const dueAt=(day:string,time:string)=>Date.parse(day+'T'+time+':00+08:00');
const kindSchema=z.enum(['rental','utility']);
const heartbeatSchema=z.object({created_at:timestamp,last_checked_at:timestamp.nullable(),last_error:z.string().nullable().optional()});

function readRows<T>(result:{data:unknown;error:unknown},schema:z.ZodType<T>):T[]{
  if(result.error)throw Error('Source unavailable');
  return z.array(schema).parse(result.data);
}
function readOne<T>(result:{data:unknown;error:unknown},schema:z.ZodType<T>):T|null{
  if(result.error)throw Error('Source unavailable');
  return result.data===null?null:schema.parse(result.data);
}

// Isolate checks: one unavailable source cannot hide findings from other modules.
// Errors never become a raw provider error, a default success, or a use of an
// unverified fallback configuration.
async function guarded(bases:Base[],fn:()=>Promise<ManagementFinding|ManagementFinding[]>):Promise<ManagementFinding[]>{
  try{const results=await fn();return Array.isArray(results)?results:[results]}
  catch{return bases.map(unknown)}
}

async function checkHeartbeat(db:Db,now:Date,scope:'payment'|'supplier'):Promise<ManagementFinding>{
  const base=scope==='payment'?paymentHeartbeat:supplierHeartbeat;
  // Keep the existing payment/supplier connection freshness thresholds.
  const grace=scope==='payment'?PAYMENT_MAIL_HEARTBEAT_MS:supplierHeartbeatGrace;
  const result=await db.from(scope==='payment'?'payment_mail_connections':'supplier_mail_connections')
    .select(scope==='payment'?'created_at,last_checked_at,last_error':'created_at,last_checked_at')
    .is('revoked_at',null).order('created_at',{ascending:false}).limit(2);
  const rows=readRows(result,heartbeatSchema);
  if(rows.length===0)return finding(base,'unknown','No active scan connection is recorded.');
  if(scope==='payment'&&rows.some(r=>r.last_error))return finding(base,'warning','An active payment scan connection reports an error. Inspect the connection status in the existing verification page.');
  if(rows.length>1)return finding(base,'unknown','Multiple active scan connections are recorded. The expected connection must be confirmed before scan health can be assessed.');
  const record=rows[0],created=stamp(record.created_at,now);
  if(created===null)return unknown(base);
  if(!record.last_checked_at){
    return finding(base,+now-created>grace?'warning':'unknown','No completed scan heartbeat is recorded for the active connection.');
  }
  const last=stamp(record.last_checked_at,now);
  if(last===null||last<created)return unknown(base);
  if(+now-last>grace)return finding(base,'warning',`No scan heartbeat has been recorded for ${elapsed(last,now)} minutes. The expected scan interval is 5 minutes; the monitoring grace is ${grace/minute} minutes.`);
  return finding(base,'info',`A scan heartbeat was recorded ${elapsed(last,now)} minutes ago. This does not verify individual message or PDF completeness.`);
}

const unifiSchema=z.object({
  started_at:timestamp,finished_at:timestamp.nullable(),
  state:z.enum(['running','completed','needs_review','not_connected','failed']),
  receipt_errors:z.number().int().nonnegative(),
  receipt_remaining:z.number().int().nonnegative(),
});
async function checkUnifi(db:Db,now:Date):Promise<ManagementFinding>{
  const result=await db.from('unifi_scheduled_mail_checks')
    .select('started_at,finished_at,state,receipt_errors,receipt_remaining')
    .order('started_at',{ascending:false}).limit(1);
  const [row]=readRows(result,unifiSchema);
  if(!row)return finding(unifiCheck,'unknown','No scheduled Unifi mailbox-check audit is recorded.');
  const start=stamp(row.started_at,now),end=stamp(row.finished_at,now);
  if(start===null)return unknown(unifiCheck);
  if(row.state==='running'){
    if(row.finished_at!==null)return unknown(unifiCheck);
    return +now-start>5*minute
      ?finding(unifiCheck,'warning',`The latest scheduled check has not finished after ${elapsed(start,now)} minutes. Inspect the scheduled task; no completion is assumed.`)
      :finding(unifiCheck,'unknown','The latest scheduled check is still running. Its outcome is not yet recorded.');
  }
  if(end===null||end<start)return unknown(unifiCheck);
  if(row.state==='failed'||row.state==='not_connected'){
    return finding(unifiCheck,'warning',`The latest recorded scheduled check ${row.state==='failed'?'failed':'reported that the mailbox was not connected'}. The last completion was recorded ${elapsed(end,now)} minutes ago.`);
  }
  if(+now-start>unifiHeartbeatGrace)return finding(unifiCheck,'warning',`No newer scheduled check is recorded for ${elapsed(start,now)} minutes. The last check does not establish current mailbox health.`);
  if(row.receipt_errors>0)return finding(unifiCheck,'warning','The latest scheduled check recorded receipt import errors. Review the existing Unifi queue for unresolved items.');
  if(row.state==='needs_review'||row.receipt_remaining>0)return finding(unifiCheck,'info','The latest scheduled check recorded review or remaining receipt work. This is not confirmation that every document was imported.');
  return finding(unifiCheck,'info',`A completed scheduled mailbox check was recorded ${elapsed(end,now)} minutes ago. Individual message, attachment and receipt completeness are not verified by this check.`);
}

const scheduleSchema=z.object({
  enabled:z.boolean(),
  time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  startPeriod:monthSchema,
  holidays:z.array(daySchema).max(400),
});
async function checkRentalGeneration(db:Db,now:Date):Promise<ManagementFinding>{
  const result=await db.from('billing_preview_settings')
    .select('enabled:config->enabled,time:config->time,startPeriod:config->startPeriod,holidays:config->holidays')
    .eq('id',1).maybeSingle();
  const settings=readOne(result,scheduleSchema);
  if(!settings)return unknown(rentalGeneration);
  const clock=malaysiaClock(now);
  const decision=automaticRentalDecision({...defaultBillingConfig,...settings},clock);
  if(decision.status==='disabled'||decision.status==='before_start')return finding(rentalGeneration,'info','The configured rental automation is not due to run for this period.');
  if(decision.status==='calendar_review_required')return finding(rentalGeneration,'unknown','Rental calendar review is required before a due date can be assessed.');
  if(+now<dueAt(decision.due,settings.time)+deliveryGrace)return finding(rentalGeneration,'info',`Configured eligible rental date/time: ${decision.due} ${settings.time} MYT. The monitoring grace period has not elapsed.`);
  const run=readOne(await db.from('billing_preview_runs').select('id')
    .eq('kind','rental').eq('period',decision.period).is('historical_balance',null).maybeSingle(),z.object({id:z.string().min(1)}));
  return run
    ?finding(rentalGeneration,'info',`A regular ${decision.period} rental invoice pack is saved. Its presence does not prove that the scheduled execution itself succeeded.`)
    :finding(rentalGeneration,'warning',`No regular ${decision.period} rental invoice pack is recorded after the configured eligible date and grace period. Confirm eligible tenancies and the automation audit; an empty eligible tenancy set may legitimately produce no pack.`);
}

const evidenceSchema=z.object({
  kind:kindSchema,month:daySchema,status:z.enum(['pending','sending','sent','uncertain']),
  requested_at:timestamp,sent_at:timestamp.nullable(),lease_until:timestamp.nullable(),
});
async function checkReceiptEvidence(db:Db,now:Date):Promise<ManagementFinding[]>{
  const clock=malaysiaClock(now);
  const period=clock.date.slice(0,7);
  const prev=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5))-2,1)).toISOString().slice(0,10);
  const due=dueAt(period+'-01','09:00');
  if(prev<'2026-11-01'||+now<due+deliveryGrace)
    return kinds.map(kind=>finding(evidenceBase(kind),'info','The previous-month automatic delivery obligation has not reached its monitoring deadline.'));
  const rows=readRows(await db.from('billing_payment_evidence_deliveries')
    .select('kind,month,status,requested_at,sent_at,lease_until').eq('month',prev).in('kind',kinds).limit(3),evidenceSchema);
  return kinds.map(kind=>{
    const base=evidenceBase(kind),matching=rows.filter(row=>row.kind===kind&&row.month===prev);
    if(matching.length>1)return unknown(base);
    const row=matching[0],month=prev.slice(0,7);
    if(!row)return finding(base,'warning',`No ${month} delivery record exists after the calendar-first 09:00 MYT deadline and 30-minute monitoring grace. Check the report queue; no email has been assumed or sent.`);
    const requested=stamp(row.requested_at,now);
    if(requested===null)return unknown(base);
    if(row.status==='sent'){
      const sent=stamp(row.sent_at,now);
      if(sent===null||sent<requested)return unknown(base);
      return finding(base,sent>due+deliveryGrace?'warning':'info',`The ${month} delivery has a recorded sent outcome${sent>due+deliveryGrace?' after the monitoring deadline':''}. This is not recipient Inbox confirmation. Do not resend a recorded completed delivery.`);
    }
    if(row.sent_at!==null)return unknown(base);
    if(row.status==='uncertain')return finding(base,'warning',`The ${month} delivery outcome is uncertain. Inspect the original gateway/Sent evidence before any retry; do not resend blindly.`);
    if(row.status==='sending'){
      const lease=Date.parse(row.lease_until??'');
      if(!Number.isFinite(lease))return unknown(base);
      if(lease>=+now)return finding(base,'warning',`The ${month} delivery has not completed by the deadline; the existing delivery is in progress. Do not start another send.`);
      return finding(base,'warning',`The ${month} delivery remains in sending state after its lease expired. Verify gateway outcome before retrying the existing delivery.`);
    }
    return finding(base,'warning',`The ${month} delivery remains pending after the deadline. Review the existing delivery and required original PDF evidence; do not create a duplicate.`);
  });
}

const runSchema=z.object({id:z.string().min(1),kind:kindSchema,period:monthSchema});
const approvalSchema=z.object({run_id:z.string().min(1),approved_at:timestamp});
const dispatchSchema=z.object({run_id:z.string().min(1),status:z.enum(['pending','sending','sent','blocked','failed','uncertain']),sent_at:timestamp.nullable(),attempted_at:timestamp.nullable()});

async function reconcileCurrentInvoices(db:Db,now:Date):Promise<ManagementFinding[]>{
  const period=malaysiaClock(now).date.slice(0,7);
  const runRows=readRows(await db.from('billing_preview_runs').select('id,kind,period')
    .eq('period',period).is('historical_balance',null).in('kind',kinds).limit(3),runSchema);
  if(runRows.length===0)return kinds.map(kind=>finding(invoiceBase(kind),'info',`No regular ${period} invoice pack is recorded for this reconciliation. No approval-triggered dispatch is inferred.`));
  if(runRows.length>2||runRows.some(r=>r.period!==period)||new Set(runRows.map(r=>r.kind)).size!==runRows.length)return kinds.map(kind=>unknown(invoiceBase(kind)));
  const approvals=readRows(await db.from('billing_run_approvals').select('run_id,approved_at')
    .in('run_id',runRows.map(r=>r.id)).limit(3),approvalSchema);
  const dispatches=approvals.length?readRows(await db.from('billing_mail_dispatch')
    .select('run_id,status,sent_at,attempted_at').in('run_id',approvals.map(a=>a.run_id)).limit(3),dispatchSchema):[];
  return kinds.map(kind=>{
    const base=invoiceBase(kind),run=runRows.find(r=>r.kind===kind);
    if(!run)return finding(base,'info',`No regular ${period} invoice pack is recorded. No approval-triggered dispatch is inferred.`);
    const matches=approvals.filter(a=>a.run_id===run.id);
    if(!matches.length)return finding(base,'info',`No final approval is recorded for the ${period} pack. No automatic dispatch is expected from this evidence.`);
    if(matches.length!==1)return unknown(base);
    const approval=stamp(matches[0].approved_at,now);
    if(approval===null)return unknown(base);
    const queued=dispatches.filter(d=>d.run_id===run.id);
    if(queued.length>1)return unknown(base);
    const row=queued[0],aged=+now-approval>deliveryGrace;
    if(!row)return finding(base,aged?'warning':'unknown',`Final approval exists for ${period}, but no linked dispatch record is recorded${aged?' after the 30-minute monitoring grace':''}. Verify the original approval workflow; do not create a second delivery.`);
    if(row.status==='sent'){
      const sent=stamp(row.sent_at,now);
      if(sent===null||sent<approval)return unknown(base);
      return finding(base,'info',`The ${period} pack has a matching final approval and a recorded sent dispatch. This does not confirm receipt or independently validate the PDF.`);
    }
    if(row.sent_at!==null)return unknown(base);
    if(row.status==='uncertain')return finding(base,'warning',`The ${period} approved pack has an uncertain dispatch outcome. Verify gateway/Sent before retrying; never resend blindly.`);
    if(row.status==='blocked'||row.status==='failed')return finding(base,'warning',`The ${period} approved pack has a recorded ${row.status} dispatch. Review its existing document and delivery status; no resend is performed.`);
    if(!aged)return finding(base,'unknown',`The ${period} pack has final approval and a ${row.status} dispatch. Its delivery outcome is not yet confirmed.`);
    return finding(base,'warning',`The ${period} pack has final approval, but its dispatch is still ${row.status} after the 30-minute monitoring grace. Inspect the existing dispatch; do not create another one.`);
  });
}

const ocrPeriodSchema=z.object({utilityPeriod:monthSchema});
async function checkOcr(db:Db):Promise<ManagementFinding>{
  const config=readOne(await db.from('billing_preview_settings').select('utilityPeriod:config->utilityPeriod').eq('id',1).maybeSingle(),ocrPeriodSchema);
  if(!config)return unknown(ocrCheck);
  // Exact counts on the period key, not rows, photos or reading values.
  const [totalResult,unavailableResult]=await Promise.all([
    db.from('utility_meter_photo_readings').select('status',{count:'exact',head:true})
      .eq('period',config.utilityPeriod).in('status',['read','manual','unavailable']),
    db.from('utility_meter_photo_readings').select('status',{count:'exact',head:true})
      .eq('period',config.utilityPeriod).eq('status','unavailable'),
  ]);
  if(totalResult.error||unavailableResult.error)return unknown(ocrCheck);
  const countSchema=z.number().int().nonnegative();
  const completed=countSchema.parse(totalResult.count),unavailable=countSchema.parse(unavailableResult.count);
  // A concurrent capture or review can change the totals between reads. Do
  // not present impossible data or pretend these are a single transaction.
  if(unavailable>completed)return unknown(ocrCheck);
  if(completed===0)return finding(ocrCheck,'unknown',`No completed recognition outcomes are recorded for the configured ${config.utilityPeriod} utility period.`);
  // A manual result represents an intentional manual review, not OCR failure.
  // Do not infer quota/budget or overwrite confirmed readings from these statuses.
  if(unavailable>=3&&unavailable/completed>=0.5)
    return finding(ocrCheck,'warning',`${unavailable} of ${completed} completed photo records for ${config.utilityPeriod} report recognition unavailable. The cause and AI charges are unverified; manual confirmation remains available. Inspect the existing recognition service before further automatic retries.`);
  if(unavailable>0)return finding(ocrCheck,'warning',`Recognition is recorded unavailable on ${unavailable} completed photo record(s) for ${config.utilityPeriod}. The cause is unknown; manual confirmation remains available.`);
  return finding(ocrCheck,'info',`No current completed photo record is marked recognition unavailable for ${config.utilityPeriod}. This does not verify reading accuracy, service capacity or charges.`);
}

const reviewBase:Base={key:'monitoring-due',agent:'manager',title:'Maintenance monitoring follow-up',href:'/admin/jobs'};
const workBase:Base={key:'operational-workload',agent:'manager',title:'Maintenance workload',href:'/admin/jobs'};
const roomBase:Base={key:'checkout-workload',agent:'manager',title:'Check-out room progress',href:'/admin/checkouts'};
const head={count:'exact',head:true} as const;
function exactCount(result:{count:number|null;error:unknown}):number {
  if(result.error)throw Error('Source unavailable');
  return z.number().int().nonnegative().parse(result.count);
}
async function checkReviewDue(db:Db,now:Date):Promise<ManagementFinding>{
  const local=malaysiaClock(now).date;
  const end=new Date(Date.parse(local+'T00:00:00+08:00')+86400000).toISOString();
  const count=exactCount(await db.from('maintenance_jobs').select('id',head)
     .eq('status','under_monitoring').or(`and(or(monitoring_review_at.lt.${end},monitoring_review_at.is.null),or(work_state.is.null,work_state.neq.kiv))`));
  return finding(reviewBase,count?'warning':'info',count
    ?`${count} under-monitoring job(s) have a review due by today MYT or no recorded review date. Review the original job; no status is changed.`
    :'No under-monitoring job is recorded as due by today MYT or missing a review date.');
}
async function checkWorkload(db:Db):Promise<ManagementFinding>{
  const statuses=['assigned','in_progress','pending_material','under_monitoring','waiting_checkout'] as const;
  // Exact independent counts; a KIV or completed job is never counted as active.
  // These are workload observations, not service deadlines or staff performance scores.
  const results=await Promise.all(statuses.map(status=>db.from('maintenance_jobs').select('id',head)
    .eq('status',status).or('work_state.is.null,work_state.neq.kiv')));
  const [assigned,progress,materials,monitoring,waiting]=results.map(exactCount);
  return finding(workBase,'info',`Recorded jobs: Assigned ${assigned}; In Progress ${progress}; Pending Material ${materials}; Under Monitoring ${monitoring}; Waiting Checkout ${waiting}. Excludes completed and held work; counts are separate queries.`);
}
async function checkCheckout(db:Db):Promise<ManagementFinding>{
  const statuses=['second_inspection','rectification','cleaning','verification','ready_for_occupancy'] as const;
  const results=await Promise.all(statuses.map(status=>db.from('checkout_rooms').select('id',head)
    .is('deleted_at',null).is('batch_archived_at',null).eq('status',status)));
  const [inspection,repair,cleaning,verification,ready]=results.map(exactCount);
  return finding(roomBase,'info',`Active room records: Second Inspection ${inspection}; Rectification ${repair}; Cleaning ${cleaning}; Verification ${verification}; Ready for Occupancy ${ready}. Ready status alone does not establish that cleaning occurred; occupancy exceptions remain intact.`);
}

/** A snapshot of independent read-only operational checks; never a health guarantee. */
export async function collectManagementFindings(db:Db,now:Date):Promise<ManagementFinding[]>{
  const bases=[paymentHeartbeat,supplierHeartbeat,unifiCheck,rentalGeneration,ocrCheck,...kinds.map(evidenceBase),...kinds.map(invoiceBase),reviewBase,workBase,roomBase];
  if(!Number.isFinite(+now))return bases.map(unknown);
  return (await Promise.all([
    guarded([paymentHeartbeat],()=>checkHeartbeat(db,now,'payment')),
    guarded([supplierHeartbeat],()=>checkHeartbeat(db,now,'supplier')),
    guarded([unifiCheck],()=>checkUnifi(db,now)),
    guarded([rentalGeneration],()=>checkRentalGeneration(db,now)),
    guarded([ocrCheck],()=>checkOcr(db)),
    guarded(kinds.map(evidenceBase),()=>checkReceiptEvidence(db,now)),
    guarded(kinds.map(invoiceBase),()=>reconcileCurrentInvoices(db,now)),
    guarded([reviewBase],()=>checkReviewDue(db,now)),
    guarded([workBase],()=>checkWorkload(db)),
    guarded([roomBase],()=>checkCheckout(db)),
  ])).flat();
}
