import {createHash,randomUUID} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
import {createAdminClient} from './supabase/admin';
import {gmailGateway} from './billing-mail';
import {BILLING_MAIL_FROM,BILLING_MAIL_TO} from './billing-mail-settings';
import {loadBillingPaymentEvidence} from './billing-payment-evidence';
import {membershipPaymentEvidencePdf,comparePaymentEvidenceReceipts,paymentEvidencePdfLimits} from './membership-payment-evidence-pdf';
import {cachedPaymentEvidencePdf} from './payment-evidence-cache';
import {paymentListMonthLabel} from './membership-payment-list';

export type BillingPaymentEvidenceKind='rental'|'utility';
export type BillingPaymentEvidenceDeliveryStatus={
 id:string|null;status:'not_sent'|'pending'|'sending'|'sent'|'uncertain';sent_at:string|null;
 attempts:number;last_error:string|null;receipt_count:number|null;total_amount:number|null;
};
type Database=ReturnType<typeof createAdminClient>;
type ReceiptSummary={id:string;receipt_no:string;payer:string;paid_on:string;amount:number};
type Manifest={version:1;fileName:string;path:string;sha256:string;sourceFingerprint:string;receiptCount:number;totalAmount:number;receipts:ReceiptSummary[]};
type Delivery={id:string;kind:BillingPaymentEvidenceKind;month:string;sender:string;recipient:string;status:'pending'|'sending'|'sent'|'uncertain';sent_at:string|null;attempts:number;last_error:string|null;lease_token:string;attachments:Manifest|null};
const table='billing_payment_evidence_deliveries',bucket='gym-payment-evidence';
const firstMonth='2026-11',uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,digest=/^[0-9a-f]{64}$/;
const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
function checkScope(kind:string,month:string){if(!['rental','utility'].includes(kind)||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||month<firstMonth)throw Error('Select Rental or Utilities and a payment month from November 2026.');}
function checkId(id:string){if(!uuid.test(id))throw Error('Invalid monthly payment delivery reference.');}
function malaysiaMonth(now:Date){
 if(!Number.isFinite(now.getTime()))throw Error('Invalid schedule date.');
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit'}).formatToParts(now);
 return parts.find(part=>part.type==='year')!.value+'-'+parts.find(part=>part.type==='month')!.value;
}
function nextMonth(month:string){const [year,value]=month.split('-').map(Number);return `${value===12?year+1:year}-${String(value===12?1:value+1).padStart(2,'0')}`;}
function status(row:Partial<Delivery>|null):BillingPaymentEvidenceDeliveryStatus{
 return {id:row?.id||null,status:row?.status||'not_sent',sent_at:row?.sent_at||null,attempts:row?.attempts||0,last_error:row?.last_error||null,
  receipt_count:row?.attachments?.receiptCount??null,total_amount:row?.attachments?.totalAmount??null};
}
export async function getBillingPaymentEvidenceDeliveryStatus(kind:BillingPaymentEvidenceKind,month:string,db:Database=createAdminClient()):Promise<BillingPaymentEvidenceDeliveryStatus>{
 checkScope(kind,month);
 const result=await db.from(table).select('id,status,sent_at,attempts,last_error,attachments').eq('kind',kind).eq('month',month+'-01').maybeSingle();
 if(result.error)throw Error('Unable to load the monthly payment email status.');
 return status(result.data);
}
/** Queue only; unique kind/month also deduplicates explicit catch-up and scheduled requests. */
export async function queueBillingPaymentEvidenceDelivery(kind:BillingPaymentEvidenceKind,month:string,actorId?:string,db:Database=createAdminClient()):Promise<BillingPaymentEvidenceDeliveryStatus>{
 checkScope(kind,month);if(actorId)checkId(actorId);
 if(month>=malaysiaMonth(new Date()))throw Error('Only a completed payment month can be sent.');
 const result=await db.rpc('queue_billing_payment_evidence_delivery',{p_kind:kind,p_month:month+'-01',p_actor:actorId||null});
 if(result.error||!result.data?.id)throw Error('Unable to queue the monthly payment email. An active administrator and completed month are required.');
 return status(result.data);
}
/** Recover missed first-of-month runs as well as the ordinary previous-month queue. */
export async function queueDueBillingPaymentEvidenceDeliveries(now:Date=new Date(),db:Database=createAdminClient()){
 const current=malaysiaMonth(now),due:BillingPaymentEvidenceDeliveryStatus[]=[];
 if(current<=firstMonth)return due;
 const existing=await db.from(table).select('kind,month').gte('month',firstMonth+'-01').lt('month',current+'-01');
 if(existing.error)throw Error('Unable to check scheduled monthly payment emails.');
 const keys=new Set((existing.data||[]).map(row=>row.kind+':'+String(row.month).slice(0,7)));
 // Bound catch-up work. Additional missed periods are picked up on the next run.
 for(let month=firstMonth;month<current&&due.length<24;month=nextMonth(month))for(const kind of ['rental','utility'] as const){
  if(keys.has(kind+':'+month))continue;
  const result=await db.rpc('queue_billing_payment_evidence_delivery',{p_kind:kind,p_month:month+'-01',p_actor:null});
  if(result.error||!result.data?.id)throw Error('Unable to queue scheduled monthly payment emails.');
  due.push(status(result.data));
 }
 return due;
}
async function sourceFingerprint(db:Database,kind:BillingPaymentEvidenceKind,month:string){
 const result=await db.rpc('payment_evidence_cache_fingerprint',{p_kind:kind,p_month:month+'-01',p_rows:[]});
 if(result.error||typeof result.data!=='string'||!digest.test(result.data))throw Error('Unable to verify the complete payment sources.');
 return result.data;
}
function fileName(delivery:Delivery){return `KLGCR-${delivery.kind}-Receipts-Payment-Proofs-${delivery.month.slice(0,7)}.pdf`;}
function archivePath(id:string,sha256:string){return `billing-monthly/${id}/${sha256}.pdf`;}
async function validatePdf(bytes:Buffer){
 if(bytes.length>paymentEvidencePdfLimits.outputBytes||bytes.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid monthly payment PDF.');
 const pdf=await PDFDocument.load(bytes,{ignoreEncryption:false,updateMetadata:false});
 if(!pdf.getPageCount())throw Error('Empty monthly payment PDF.');
}
function checkManifest(delivery:Delivery,value:Manifest){
 if(value.version!==1||value.fileName!==fileName(delivery)||!digest.test(value.sha256)||!digest.test(value.sourceFingerprint)||value.path!==archivePath(delivery.id,value.sha256)||
  !Number.isInteger(value.receiptCount)||value.receiptCount<0||value.receiptCount>paymentEvidencePdfLimits.entries||!Number.isFinite(value.totalAmount)||value.totalAmount<0||
  !Array.isArray(value.receipts)||value.receipts.length!==value.receiptCount)throw Error('Archived monthly payment details need review.');
 const seen=new Set<string>();let total=0;
 for(const receipt of value.receipts){
  if(!uuid.test(receipt.id)||seen.has(receipt.id)||!receipt.receipt_no?.trim()||!receipt.payer?.trim()||receipt.paid_on?.slice(0,7)!==delivery.month.slice(0,7)||!Number.isFinite(receipt.amount)||receipt.amount<0)throw Error('Archived monthly payment details need review.');
  seen.add(receipt.id);total+=Math.round(receipt.amount*100);
 }
 if(total!==Math.round(value.totalAmount*100))throw Error('Archived monthly payment total needs review.');
}
async function archivedPdf(db:Database,manifest:Manifest){
 const file=await db.storage.from(bucket).download(manifest.path);
 if(file.error||!file.data||!file.data.size||file.data.size>paymentEvidencePdfLimits.outputBytes)throw Error('The archived monthly payment PDF is unavailable.');
 const bytes=Buffer.from(await file.data.arrayBuffer());
 if(hash(bytes)!==manifest.sha256)throw Error('The archived monthly payment PDF changed.');
 await validatePdf(bytes);return bytes;
}
async function prepareAttachment(db:Database,delivery:Delivery):Promise<{manifest:Manifest;bytes:Buffer}>{
 if(delivery.attachments){checkManifest(delivery,delivery.attachments);return {manifest:delivery.attachments,bytes:await archivedPdf(db,delivery.attachments)};}
 const month=delivery.month.slice(0,7),before=await sourceFingerprint(db,delivery.kind,month);
 const entries=await loadBillingPaymentEvidence(delivery.kind,month,db);
 if(entries.some(entry=>!entry.originalReceipt||!entry.paymentProof||!entry.receipt_no.trim()||entry.amount===null))throw Error('An original Receipt or payment proof is missing.');
 const bytes=await cachedPaymentEvidencePdf({kind:delivery.kind,month,scope:delivery.kind,build:()=>membershipPaymentEvidencePdf({month,entries,category:delivery.kind})},db);
 await validatePdf(bytes);
 if(await sourceFingerprint(db,delivery.kind,month)!==before)throw Error('Payment sources changed during preparation.');
 const receipts=entries.slice().sort(comparePaymentEvidenceReceipts).map(entry=>({id:entry.id,receipt_no:entry.receipt_no,payer:entry.full_name,paid_on:entry.collected_on,amount:entry.amount!}));
 const manifest:Manifest={version:1,fileName:fileName(delivery),sha256:hash(bytes),path:archivePath(delivery.id,hash(bytes)),sourceFingerprint:before,
  receiptCount:entries.length,totalAmount:receipts.reduce((sum,receipt)=>sum+Math.round(receipt.amount*100),0)/100,receipts};
 checkManifest(delivery,manifest);
 const uploaded=await db.storage.from(bucket).upload(manifest.path,bytes,{contentType:'application/pdf',upsert:false});
 // Content-addressed paths allow safe recovery of a completed upload after a worker stops.
 if(uploaded.error)await archivedPdf(db,manifest);
 const pinned=await db.from(table).update({attachments:manifest}).eq('id',delivery.id).eq('status','sending').eq('lease_token',delivery.lease_token).is('attachments',null).select('id').maybeSingle();
 if(pinned.error||!pinned.data)throw Error('Monthly payment preparation needs a retry.');
 return {manifest,bytes};
}
/** Only existing queued rows can send. Every retry uses the same finance gateway key and archived PDF. */
export async function deliverBillingPaymentEvidenceDelivery(id:string,db:Database=createAdminClient()):Promise<BillingPaymentEvidenceDeliveryStatus>{
 checkId(id);
 const claim=await db.rpc('claim_billing_payment_evidence_delivery',{p_id:id,p_lease:randomUUID()});
 if(claim.error)throw Error('Unable to claim the monthly payment email.');
 if(!claim.data){
  const row=await db.from(table).select('id,status,sent_at,attempts,last_error,attachments').eq('id',id).maybeSingle();
  if(row.error)throw Error('Unable to load the monthly payment delivery.');return status(row.data);
 }
 const delivery=claim.data as Delivery;
 let next:'pending'|'sent'|'uncertain'='pending',sentAt:string|null=null,started=false,errorCode:string|null='preparation_pending';
 try{
  checkScope(delivery.kind,delivery.month.slice(0,7));
  if(delivery.sender!==BILLING_MAIL_FROM||delivery.recipient!==BILLING_MAIL_TO||delivery.month.slice(0,7)>=malaysiaMonth(new Date()))throw Error('Monthly payment destination or period needs review.');
  const capability=await gmailGateway({action:'finance-capabilities'},12000);
  if(capability.ok!==true||capability.sender!==BILLING_MAIL_FROM||!Array.isArray(capability.capabilities)||!['financePdf','idempotency'].every(value=>capability.capabilities.includes(value)))throw Error('Finance gateway is not ready.');
  const {manifest,bytes}=await prepareAttachment(db,delivery);
  const ownership=await db.from(table).select('id').eq('id',id).eq('status','sending').eq('lease_token',delivery.lease_token).gt('lease_until',new Date().toISOString()).maybeSingle();
  if(ownership.error||!ownership.data)throw Error('The monthly payment delivery lease expired.');
  const title=delivery.kind==='rental'?'Rental':'Utilities',month=delivery.month.slice(0,7),key='statement_'+id;
  const summary=manifest.receipts.length?manifest.receipts.map(receipt=>`${receipt.receipt_no} | ${receipt.payer} | ${receipt.paid_on} | RM ${receipt.amount.toFixed(2)}`).join('\n'):'No payments were recorded for this month.';
  started=true;
  const receipt=await gmailGateway({action:'finance-send',key,from:BILLING_MAIL_FROM,to:BILLING_MAIL_TO,
   subject:`${title} receipts & payment proofs - ${paymentListMonthLabel(month)}`,
   text:`Dear Joey,\n\nAttached are the ${title.toLowerCase()} official receipts and payment proofs for payments received in ${paymentListMonthLabel(month)}.\n\n${summary}\n\nTotal: ${manifest.receiptCount} payment(s) | RM ${manifest.totalAmount.toFixed(2)}\n\nThe original receipts and payment proofs are visible directly inside the PDF, in receipt-number order. Report amounts are the allocations to ${title.toLowerCase()}; combined Rental and Utilities receipts retain their full original amount on the original receipt. This report follows the actual payment date, including payments covering more than one invoice month.\n\nKLG Campus Residence Management`,
   fileName:manifest.fileName,pdfBase64:bytes.toString('base64')},25000);
  if(receipt.ok===true&&receipt.status==='sent'&&receipt.key===key&&receipt.sender===BILLING_MAIL_FROM&&receipt.to===BILLING_MAIL_TO&&Number.isFinite(Date.parse(receipt.sentAt))){next='sent';sentAt=receipt.sentAt;errorCode=null;}
  else{next=receipt.status==='busy'||receipt.status==='rejected'?'pending':'uncertain';errorCode=next==='pending'?'gateway_pending':'delivery_uncertain';}
 }catch{next=started?'uncertain':'pending';errorCode=started?'delivery_uncertain':'preparation_pending';}
 const saved=await db.from(table).update({status:next,sent_at:sentAt,last_error:errorCode,lease_token:null,lease_until:null,
  next_attempt_at:new Date(Date.now()+(next==='uncertain'?60:15)*60_000).toISOString()}).eq('id',id).eq('status','sending').eq('lease_token',delivery.lease_token).select('id,status,sent_at,attempts,last_error,attachments').maybeSingle();
 if(saved.error||!saved.data)throw Error('Monthly payment email status needs review. Retry checks the same delivery key.');
 return status(saved.data);
}
export async function deliverDueBillingPaymentEvidenceDeliveries(db:Database=createAdminClient()){
 const due=await db.from(table).select('id').in('status',['pending','sending','uncertain']).lte('next_attempt_at',new Date().toISOString()).order('next_attempt_at').limit(2);
 if(due.error)throw Error('Unable to load scheduled monthly payment emails.');
 const results:BillingPaymentEvidenceDeliveryStatus[]=[];
 for(const row of due.data||[]){
  try{results.push(await deliverBillingPaymentEvidenceDelivery(row.id,db));}
  catch{console.error('Monthly payment email remains queued',{id:row.id});}
 }
 return results;
}
