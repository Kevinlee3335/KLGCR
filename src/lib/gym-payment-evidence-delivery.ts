import {createHash,randomUUID} from 'node:crypto';
import {createAdminClient} from './supabase/admin';
import {BILLING_APPROVER_ID} from './billing-approval';
import {BILLING_MAIL_FROM,BILLING_MAIL_TO} from './billing-mail-settings';
import {gmailGateway} from './billing-mail';
import {gymReportPdf} from './gym-report-pdf';
import {loadMembershipPaymentEvidence} from './membership-payment-evidence';
import {membershipPaymentEvidencePdf} from './membership-payment-evidence-pdf';
import type {PaymentListRow} from './membership-payment-list';
import type {Verification} from './document-review';
import type {Signature} from './purchase-orders/signature';

export type GymPaymentEvidenceDeliveryStatus={id:string|null;status:'not_sent'|'pending'|'sending'|'sent'|'uncertain';sent_at:string|null};
type Database=ReturnType<typeof createAdminClient>;
type FrozenReport={kind:string;month:string;snapshot:PaymentListRow[];approved_at:string;approver:string;signature:Signature;verifications:Verification[]};
type Attachment={fileName:string;path:string;sha256:string};
type Delivery={id:string;report_id:string;status:'pending'|'sending'|'sent'|'uncertain';sent_at:string|null;lease_token:string;report_snapshot:FrozenReport;attachments:Attachment[]|null};
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const bucket='gym-payment-evidence',maxBase64=16_000_000,maxFileBytes=12*1024*1024;
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
function status(row:Pick<Delivery,'id'|'status'|'sent_at'>|null):GymPaymentEvidenceDeliveryStatus{
 return row?{id:row.id,status:row.status,sent_at:row.sent_at}:{id:null,status:'not_sent',sent_at:null};
}
function checkId(id:string){if(!uuid.test(id))throw Error('Invalid payment report reference.');}
export async function getGymPaymentEvidenceDeliveryStatus(reportId:string,db:Database=createAdminClient()):Promise<GymPaymentEvidenceDeliveryStatus>{
 checkId(reportId);
 const result=await db.from('gym_payment_evidence_deliveries').select('id,status,sent_at').eq('report_id',reportId).maybeSingle();
 if(result.error)throw Error('Unable to load supplemental payment email status.');
 return status(result.data);
}
/** Explicit user action only. This function records authorization but does not send. */
export async function queueGymPaymentEvidenceDelivery(reportId:string,actorId:string,db:Database=createAdminClient()):Promise<GymPaymentEvidenceDeliveryStatus>{
 checkId(reportId);checkId(actorId);
 const result=await db.rpc('queue_gym_payment_evidence_delivery',{p_report:reportId,p_actor:actorId});
 if(result.error||!result.data?.id)throw Error('Unable to queue this payment report. A sent James-approved report and named active reviewer are required.');
 return status(result.data);
}
function attachmentPath(id:string,index:number){return id+'/'+(index===0?'payment-list':'supporting-documents')+'.pdf';}
async function archivedPdf(db:Database,path:string):Promise<Buffer>{
 const file=await db.storage.from(bucket).download(path);
 if(file.error||!file.data||!file.data.size||file.data.size>maxFileBytes)throw Error('Archived payment PDF is unavailable.');
 const bytes=Buffer.from(await file.data.arrayBuffer());
 if(bytes.length>maxFileBytes||bytes.subarray(0,5).toString()!=='%PDF-')throw Error('Archived payment PDF needs review.');
 return bytes;
}
async function archivePdf(db:Database,path:string,bytes:Buffer):Promise<Buffer>{
 if(bytes.length>maxFileBytes||bytes.subarray(0,5).toString()!=='%PDF-')throw Error('Payment PDF exceeds its supported limit.');
 const uploaded=await db.storage.from(bucket).upload(path,bytes,{contentType:'application/pdf',upsert:false});
 // A terminated worker may have archived this immutable path before pinning the manifest.
 if(uploaded.error)return archivedPdf(db,path);
 return bytes;
}
async function prepareAttachments(db:Database,delivery:Delivery):Promise<{fileName:string;pdfBase64:string;sha256:string}[]>{
 const report=delivery.report_snapshot;
 if(report.kind!=='payments'||report.approver!==BILLING_APPROVER_ID||!report.approved_at||!Array.isArray(report.snapshot)||!/^20\d{2}-(0[1-9]|1[0-2])-01$/.test(report.month))throw Error('Frozen approved report needs review.');
 const month=report.month.slice(0,7);
 let manifest=delivery.attachments;
 let bytes:Buffer[];
 if(manifest){
  if(!Array.isArray(manifest)||manifest.length!==2||manifest.some((file,index)=>file.path!==attachmentPath(delivery.id,index)||!/^\w[A-Za-z0-9 ._()-]*\.pdf$/.test(file.fileName)||!/^[0-9a-f]{64}$/.test(file.sha256)))throw Error('Archived payment manifest needs review.');
  bytes=[];
  for(const file of manifest){const value=await archivedPdf(db,file.path);if(sha(value)!==file.sha256)throw Error('Archived payment PDF hash changed.');bytes.push(value);}
 }else{
  const summary=await gymReportPdf(report);
  const entries=await loadMembershipPaymentEvidence(month,report.snapshot,db);
  const supporting=await membershipPaymentEvidencePdf({month,entries});
  if(summary.toString('base64').length+supporting.toString('base64').length>maxBase64)throw Error('Payment attachments exceed the email size limit.');
  const generated=[summary,supporting];bytes=[];
  for(let index=0;index<generated.length;index++)bytes.push(await archivePdf(db,attachmentPath(delivery.id,index),generated[index]));
  manifest=bytes.map((value,index)=>({fileName:index===0?'Monthly Payment List - '+month+'.pdf':'Monthly Payment Supporting Documents - '+month+'.pdf',path:attachmentPath(delivery.id,index),sha256:sha(value)}));
  const pinned=await db.from('gym_payment_evidence_deliveries').update({attachments:manifest}).eq('id',delivery.id).eq('status','sending').eq('lease_token',delivery.lease_token).is('attachments',null).select('id').maybeSingle();
  if(pinned.error||!pinned.data)throw Error('Payment attachment preparation needs a retry.');
 }
 const result=manifest.map((file,index)=>({fileName:file.fileName,pdfBase64:bytes[index].toString('base64'),sha256:file.sha256}));
 if(result.reduce((sum,file)=>sum+file.pdfBase64.length,0)>maxBase64)throw Error('Payment attachments exceed the email size limit.');
 return result;
}
/** Only an existing explicitly queued delivery can be processed; this never creates one. */
export async function deliverGymPaymentEvidenceDelivery(id:string,db:Database=createAdminClient()):Promise<GymPaymentEvidenceDeliveryStatus>{
 checkId(id);
 const claim=await db.rpc('claim_gym_payment_evidence_delivery',{p_id:id,p_lease:randomUUID()});
 if(claim.error)throw Error('Unable to claim the queued payment email.');
 if(!claim.data){
  const row=await db.from('gym_payment_evidence_deliveries').select('id,status,sent_at').eq('id',id).maybeSingle();
  if(row.error)throw Error('Unable to load payment delivery status.');
  return status(row.data);
 }
 const delivery=claim.data as Delivery;
 let next:'pending'|'sent'|'uncertain'='pending',sentAt:string|null=null,started=false,errorCode:string|null='preparation_pending';
 try{
  const capability=await gmailGateway({action:'gym-payments-capabilities'},12000);
  if(capability.ok!==true||capability.sender!==BILLING_MAIL_FROM||!Array.isArray(capability.capabilities)||!['paymentEvidencePdfs','idempotency'].every(name=>capability.capabilities.includes(name)))throw Error('Payment gateway is not ready.');
  const attachments=await prepareAttachments(db,delivery);
  // Verify this worker still owns the unexpired lease immediately before transmission.
  const ownership=await db.from('gym_payment_evidence_deliveries').select('id').eq('id',id).eq('status','sending').eq('lease_token',delivery.lease_token).gt('lease_until',new Date().toISOString()).maybeSingle();
  if(ownership.error||!ownership.data)throw Error('Payment delivery lease expired.');
  started=true;
  const title='Monthly Payment List - '+delivery.report_snapshot.month.slice(0,7),key='membership_'+id;
  const receipt=await gmailGateway({action:'gym-payments-send',key,from:BILLING_MAIL_FROM,to:BILLING_MAIL_TO,subject:'Supporting documents: '+title,
   text:'Dear Joey,\n\nAttached are the previously approved '+title+' and its supporting receipts and student-uploaded payment proofs. This supplemental email does not change the original report, approvals or original delivery.\n\nReceipts and payment proofs are visible directly inside the PDF, in receipt-number order. No links are needed. Unavailable historical documents are clearly marked.\n\nKLG Campus Residence',attachments},25000);
  if(receipt.ok===true&&receipt.status==='sent'&&receipt.key===key&&receipt.sender===BILLING_MAIL_FROM&&receipt.to===BILLING_MAIL_TO&&JSON.stringify(receipt.attachmentHashes)===JSON.stringify(attachments.map(file=>file.sha256))&&Number.isFinite(Date.parse(receipt.sentAt))){next='sent';sentAt=receipt.sentAt;errorCode=null;}
  else {next=receipt.status==='busy'||receipt.status==='rejected'?'pending':'uncertain';errorCode=next==='pending'?'gateway_pending':'delivery_uncertain';}
 }catch{next=started?'uncertain':'pending';errorCode=started?'delivery_uncertain':'preparation_pending';}
 const saved=await db.from('gym_payment_evidence_deliveries').update({status:next,sent_at:sentAt,last_error:errorCode,lease_token:null,lease_until:null}).eq('id',id).eq('status','sending').eq('lease_token',delivery.lease_token).select('id,status,sent_at').maybeSingle();
 if(saved.error||!saved.data)throw Error('Payment delivery status needs review.');
 return status(saved.data);
}
/** Retry only requests the user already queued; never select or queue other reports. */
export async function deliverDueGymPaymentEvidenceDeliveries(db:Database=createAdminClient()){
 const due=await db.from('gym_payment_evidence_deliveries').select('id').in('status',['pending','sending']).order('requested_at').limit(10);
 if(due.error)throw Error('Unable to load explicitly queued payment emails.');
 const results=[];
 for(const row of due.data||[])results.push(await deliverGymPaymentEvidenceDelivery(row.id,db));
 return results;
}
