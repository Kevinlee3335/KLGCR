import {createAdminClient} from './supabase/admin';
import type {OfficialReceipt} from './official-receipt';
import {getOfficialReceiptPdf} from './official-receipt-archive';
import {paymentListRange, validPaymentListMonth} from './membership-payment-list';
import {paymentEvidencePdfLimits, type PaymentEvidenceEntry} from './membership-payment-evidence-pdf';

/** Read original receipts once by collection date; invoice months must not duplicate a payment. */
export async function loadBillingPaymentEvidence(kind:'rental'|'utility',month:string,db=createAdminClient()):Promise<PaymentEvidenceEntry[]> {
 if(!['rental','utility'].includes(kind)||!validPaymentListMonth(month))throw Error('Invalid billing payment month.');
 const {start,end}=paymentListRange(month),receipts:OfficialReceipt[]=[];
 for(let offset=0;;offset+=100){
  const result=await db.from('official_receipts').select('*').eq('kind',kind).gte('paid_on',start).lt('paid_on',end).order('id').range(offset,offset+99);
  if(result.error)throw Error('Unable to load original billing receipts.');
  const batch=(result.data||[]) as OfficialReceipt[];receipts.push(...batch);
  if(receipts.length>paymentEvidencePdfLimits.entries)throw Error('Too many payments for one PDF.');
  if(batch.length<100)break;
 }
 const seen=new Set<string>(),entries:PaymentEvidenceEntry[]=[];let inputBytes=0;
 for(const receipt of receipts){
  if(seen.has(receipt.id)||receipt.kind!==kind||receipt.paid_on.slice(0,7)!==month)throw Error('The billing receipt needs review.');
  seen.add(receipt.id);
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
  entries.push({id:receipt.id,full_name:receipt.payer,receipt_no:receipt.receipt_no,collected_on:receipt.paid_on,amount:Number(receipt.amount),member_reference:receipt.description,kind,originalReceipt,paymentProof});
 }
 return entries;
}
