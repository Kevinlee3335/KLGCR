import {createAdminClient} from './supabase/admin';
import type {OfficialReceipt} from './official-receipt';
import {getOfficialReceiptPdf} from './official-receipt-archive';
import {paymentListRange, validPaymentListMonth} from './membership-payment-list';
import {paymentEvidencePdfLimits, type PaymentEvidenceEntry} from './membership-payment-evidence-pdf';

type Allocation={receipt_id:string;run_id:string;line_index:number;amount:number|string;billing_preview_runs:{kind:string}|{kind:string}[]|null};
function cents(value:unknown){
 const amount=typeof value==='number'||typeof value==='string'?Number(value):NaN;
 if(!Number.isFinite(amount)||amount<=0||amount>1_000_000_000||Math.abs(amount*100-Math.round(amount*100))>.00001)throw Error('The billing payment allocation needs review.');
 return Math.round(amount*100);
}
/** A combined bank deposit remains one genuine Receipt. Only its allocated
 * share contributes to each category total; original Receipt/proof stay whole. */
async function combinedAmounts(receipts:OfficialReceipt[],kind:'rental'|'utility',db:ReturnType<typeof createAdminClient>){
 const combined=receipts.filter(receipt=>receipt.kind==='billing'),allocations=new Map<string,Allocation[]>();
 let count=0;
 for(let offset=0;offset<combined.length;offset+=100){
  const ids=combined.slice(offset,offset+100).map(receipt=>receipt.id);
  for(let page=0;;page+=1000){
   const result=await db.from('billing_payment_allocations').select('receipt_id,run_id,line_index,amount,billing_preview_runs(kind)').in('receipt_id',ids).order('receipt_id').order('run_id').order('line_index').range(page,page+999);
   if(result.error)throw Error('Unable to load combined billing payment allocations.');
   const batch=(result.data||[]) as unknown as Allocation[];count+=batch.length;
   if(count>paymentEvidencePdfLimits.entries*120)throw Error('Too many combined billing payment allocations.');
   for(const allocation of batch){
    if(!ids.includes(allocation.receipt_id))throw Error('The billing payment allocation needs review.');
    const rows=allocations.get(allocation.receipt_id)||[];rows.push(allocation);allocations.set(allocation.receipt_id,rows);
   }
   if(batch.length<1000)break;
  }
 }
 const amounts=new Map<string,number>();
 for(const receipt of combined){
  const rows=allocations.get(receipt.id)||[],seen=new Set<string>();let total=0,share=0;
  if(!rows.length)throw Error('The combined billing payment allocation needs review.');
  for(const allocation of rows){
   const run=Array.isArray(allocation.billing_preview_runs)?allocation.billing_preview_runs.length===1?allocation.billing_preview_runs[0]:null:allocation.billing_preview_runs;
   const key=allocation.run_id+':'+allocation.line_index;
   if(!allocation.run_id||!Number.isInteger(allocation.line_index)||allocation.line_index<0||seen.has(key)||!run||!['rental','utility'].includes(run.kind))throw Error('The billing payment allocation needs review.');
   seen.add(key);const amount=cents(allocation.amount);total+=amount;if(run.kind===kind)share+=amount;
  }
  if(total!==cents(receipt.amount))throw Error('The combined billing payment total needs review.');
  amounts.set(receipt.id,share/100);
 }
 return amounts;
}

/** Read original receipts once by collection date; invoice months must not duplicate a payment. */
export async function loadBillingPaymentEvidence(kind:'rental'|'utility',month:string,db=createAdminClient()):Promise<PaymentEvidenceEntry[]> {
 if(!['rental','utility'].includes(kind)||!validPaymentListMonth(month))throw Error('Invalid billing payment month.');
 const {start,end}=paymentListRange(month),receipts:OfficialReceipt[]=[];
 for(let offset=0;;offset+=100){
  const result=await db.from('official_receipts').select('*').in('kind',[kind,'billing']).gte('paid_on',start).lt('paid_on',end).order('id').range(offset,offset+99);
  if(result.error)throw Error('Unable to load original billing receipts.');
  const batch=(result.data||[]) as OfficialReceipt[];receipts.push(...batch);
  if(receipts.length>paymentEvidencePdfLimits.entries)throw Error('Too many payments for one PDF.');
  if(batch.length<100)break;
 }
 const amounts=await combinedAmounts(receipts,kind,db);
 const seen=new Set<string>(),entries:PaymentEvidenceEntry[]=[];let inputBytes=0;
 for(const receipt of receipts){
  if(seen.has(receipt.id)||![kind,'billing'].includes(receipt.kind)||receipt.paid_on.slice(0,7)!==month)throw Error('The billing receipt needs review.');
  seen.add(receipt.id);
  const amount=receipt.kind==='billing'?amounts.get(receipt.id)!:cents(receipt.amount)/100;
  if(receipt.kind==='billing'&&amount===0)continue;
  const originalReceipt={bytes:await getOfficialReceiptPdf(receipt,db),mimeType:'application/pdf'};
  let paymentProof:PaymentEvidenceEntry['paymentProof']=null;
  if(receipt.proof_path){
   const path=receipt.proof_path;
   if(path.startsWith('/')||path.includes('..')||path.includes('\\')||/^[a-z][a-z0-9+.-]*:/i.test(path))throw Error('Invalid payment proof storage reference.');
   const file=await db.storage.from('billing-payments').download(path);
   if(file.error||!file.data)throw Error('Unable to load saved payment proof.');
   if(!file.data.size||file.data.size>paymentEvidencePdfLimits.sourceBytes)throw Error('Invalid payment proof size.');
   paymentProof={bytes:new Uint8Array(await file.data.arrayBuffer()),mimeType:file.data.type};
  }
  inputBytes+=originalReceipt.bytes.length+(paymentProof?.bytes.length||0);
  if(inputBytes>paymentEvidencePdfLimits.totalInputBytes)throw Error('Too much evidence for one PDF.');
  const reference=receipt.kind==='billing'?`${kind==='rental'?'Rental':'Utilities'} allocation RM ${amount.toFixed(2)} of combined Receipt RM ${Number(receipt.amount).toFixed(2)}. ${receipt.description}`:receipt.description;
  entries.push({id:receipt.id,full_name:receipt.payer,receipt_no:receipt.receipt_no,collected_on:receipt.paid_on,amount,member_reference:reference,kind,originalReceipt,paymentProof});
 }
 return entries;
}
