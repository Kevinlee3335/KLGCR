import { createAdminClient } from './supabase/admin';
import type { OfficialReceipt } from './official-receipt';
import { getOfficialReceiptPdf } from './official-receipt-archive';
import { depositReceiptPdf } from './deposit-document-pdf';
import type { DepositReceiptRecord } from './deposit-documents';
import { paymentListRange, validPaymentListMonth, type PaymentListRow } from './membership-payment-list';
import { paymentEvidencePdfLimits, type PaymentEvidenceEntry, type PaymentEvidenceSource } from './membership-payment-evidence-pdf';

type Database = ReturnType<typeof createAdminClient>;
type LedgerLink = {id:string;payment_id:string|null;source:string;kind:string|null};
type PaymentLink = {id:string;member_id:string;status:string;kind:string;period_start:string;receipt_path:string|null};
type ReceiptLink = OfficialReceipt & {source_key:string};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const chunkSize = 200;
const evidenceConcurrency = 4;

function checkMonth(month:string) {
  if (!validPaymentListMonth(month)) throw new Error('Invalid payment evidence month.');
}
function indexById<T extends {id:string}>(rows:T[]) {
  const result=new Map<string,T>();
  for(const row of rows){
    if(result.has(row.id))throw new Error('Duplicate payment evidence record.');
    result.set(row.id,row);
  }
  return result;
}
async function selectIn<T>(db:Database,table:string,selection:string,column:string,ids:string[]):Promise<T[]> {
  const rows:T[]=[];
  for(let offset=0;offset<ids.length;offset+=chunkSize){
    const result=await db.from(table).select(selection).in(column,ids.slice(offset,offset+chunkSize));
    if(result.error)throw new Error('Unable to load payment evidence records.');
    rows.push(...(result.data||[]) as unknown as T[]);
  }
  return rows;
}
function checkStoredPath(path:string) {
  // Storage paths only. Never resolve a remote URL or trust a browser-provided link.
  if(!path||path.startsWith('/')||path.includes('..')||path.includes('\\')||/^[a-z][a-z0-9+.-]*:/i.test(path))throw new Error('The payment evidence storage reference needs review.');
}
async function storedSource(db:Database,bucket:string,path:string,maxBytes:number,reserveBytes:(size:number)=>void):Promise<PaymentEvidenceSource> {
  checkStoredPath(path);
  const file=await db.storage.from(bucket).download(path);
  if(file.error||!file.data)throw new Error('Unable to open a saved payment evidence file. Please retry.');
  if(file.data.size>maxBytes)throw new Error('The payment evidence file exceeds its supported size.');
  reserveBytes(file.data.size);
  const bytes=new Uint8Array(await file.data.arrayBuffer());
  if(!bytes.length||bytes.length>maxBytes||bytes.length!==file.data.size)throw new Error('The payment evidence file is empty or exceeds its supported size.');
  return {bytes,mimeType:file.data.type||undefined};
}
function sameAmount(left:number|string|null,right:number|string|null) {
  return left!==null&&right!==null&&Number.isFinite(Number(left))&&Number.isFinite(Number(right))&&Math.round(Number(left)*100)===Math.round(Number(right)*100);
}

/** Live month reader. Saved approval snapshots must instead be passed unchanged to the loader. */
export async function readMonthlyPaymentEvidenceRows(month:string,db:Database=createAdminClient()):Promise<PaymentListRow[]> {
  checkMonth(month);
  const {start,end}=paymentListRange(month),rows:PaymentListRow[]=[];
  for(let offset=0;;offset+=500){
    const result=await db.from('membership_payment_ledger')
      .select('id,collected_on,full_name,member_reference,member_type,source,approved_at,receipt_no,amount,kind')
      .is('deleted_at',null).gte('collected_on',start).lt('collected_on',end)
      .order('collected_on').order('approved_at',{nullsFirst:true}).order('source_row',{nullsFirst:false}).order('id')
      .range(offset,offset+499);
    if(result.error)throw new Error('Unable to load monthly payment evidence.');
    const batch=(result.data||[]) as PaymentListRow[];
    rows.push(...batch);
    if(batch.length<500)break;
  }
  return rows;
}

/**
 * Resolve evidence only through the snapshot's exact ledger ID and linked payment.
 * Keep deleted historical ledger links available to their already-saved snapshots.
 * No member-name lookup, new receipt issuance or email occurs here. Older
 * receipts without an original PDF archive are pinned by the shared archive helper.
 */
export async function loadMembershipPaymentEvidence(month:string,rows:PaymentListRow[],db:Database=createAdminClient()):Promise<PaymentEvidenceEntry[]> {
  checkMonth(month);
  if(rows.length>paymentEvidencePdfLimits.entries)throw new Error('Split this month into smaller payment evidence batches.');
  const ids=rows.map(row=>row.id);
  if(new Set(ids).size!==ids.length||ids.some(id=>!uuid.test(id))||rows.some(row=>row.collected_on.slice(0,7)!==month))throw new Error('The payment evidence snapshot needs review.');
  const ledger=indexById(await selectIn<LedgerLink>(db,'membership_payment_ledger','id,payment_id,source,kind','id',ids));
  if(ledger.size!==rows.length||ids.some(id=>!ledger.has(id)))throw new Error('A payment evidence ledger reference is unavailable.');
  const paymentIds=[...new Set([...ledger.values()].flatMap(row=>row.payment_id?[row.payment_id]:[]))];
  const depositIds=[...ledger.values()].filter(row=>row.kind==='access_card_deposit').map(row=>row.id);
  const [paymentRows,receiptRows,depositRows]=await Promise.all([
    selectIn<PaymentLink>(db,'membership_payments','id,member_id,status,kind,period_start,receipt_path','id',paymentIds),
    selectIn<ReceiptLink>(db,'official_receipts','*','source_key',paymentIds.map(id=>'gym:'+id)),
    selectIn<DepositReceiptRecord>(db,'deposit_receipts','*','id',depositIds),
  ]);
  const payments=indexById(paymentRows),deposits=indexById(depositRows),receipts=new Map<string,ReceiptLink>();
  for(const row of receiptRows){
    if(receipts.has(row.source_key))throw new Error('Duplicate official receipt evidence.');
    receipts.set(row.source_key,row);
  }
  // Validate the whole snapshot before rendering/downloading any original. A
  // mismatch late in the month must not silently yield a partial evidence pack.
  const plans=rows.map(row=>{
    const link=ledger.get(row.id)!;
    let receipt:ReceiptLink|undefined,deposit:DepositReceiptRecord|undefined;
    if(link.payment_id){
      const payment=payments.get(link.payment_id);
      receipt=receipts.get('gym:'+link.payment_id);
      if(!payment||payment.status!=='approved'||!['registration','renewal'].includes(payment.kind)||!uuid.test(payment.member_id))throw new Error('The linked payment approval needs review.');
      if(!receipt||receipt.kind!=='gym'||receipt.receipt_no!==row.receipt_no||receipt.paid_on!==row.collected_on||!sameAmount(receipt.amount,row.amount))throw new Error('The original receipt does not match this payment-list entry.');
      if(receipt.proof_path){
        if(receipt.proof_path!==payment.receipt_path)throw new Error('The saved payment proof does not match the linked approved payment.');
        checkStoredPath(receipt.proof_path);
      }
    }else if(link.kind==='access_card_deposit'&&deposits.has(row.id)){
      deposit=deposits.get(row.id)!;
      if(deposit.source_module!=='gym'||deposit.receipt_no!==row.receipt_no||deposit.received_on!==row.collected_on||!sameAmount(deposit.amount,row.amount))throw new Error('The deposit receipt does not match this payment-list entry.');
      if(deposit.pdf_path&&deposit.pdf_path!==`receipts/${deposit.id}.pdf`)throw new Error('The archived deposit document needs review.');
    }else if(link.source!=='legacy'&&!(link.kind==='access_card_deposit'&&link.source==='manual')){
      throw new Error('The payment evidence source needs review.');
    }
    return {row,link,receipt,deposit};
  });
  let inputBytes=0;
  function reserveBytes(size:number){
    if(!Number.isSafeInteger(size)||size<=0||size>paymentEvidencePdfLimits.sourceBytes)throw new Error('The payment evidence file is empty or exceeds its supported size.');
    if(inputBytes+size>paymentEvidencePdfLimits.totalInputBytes)throw new Error('Split this month into smaller payment evidence batches.');
    inputBytes+=size;
  }
  async function load(plan:typeof plans[number]):Promise<PaymentEvidenceEntry>{
    const {row,link,receipt,deposit}=plan;
    let originalReceipt:PaymentEvidenceSource|null=null,paymentProof:PaymentEvidenceSource|null=null;
    if(receipt){
      // Reuse the immutable issued PDF. The archive helper prepares and pins an
      // original only for older receipts that do not yet have an archived PDF.
      originalReceipt={bytes:await getOfficialReceiptPdf(receipt,db),mimeType:'application/pdf'};
      reserveBytes(originalReceipt.bytes.byteLength);
      if(receipt.proof_path)paymentProof=await storedSource(db,'membership-receipts',receipt.proof_path,3*1024*1024,reserveBytes);
    }else if(deposit){
      if(deposit.pdf_path)originalReceipt=await storedSource(db,'deposit-documents',deposit.pdf_path,12*1024*1024,reserveBytes);
      else{
        originalReceipt={bytes:await depositReceiptPdf({...deposit,amount:Number(deposit.amount)}),mimeType:'application/pdf'};
        reserveBytes(originalReceipt.bytes.byteLength);
      }
      // Cash deposits have no student bank-transfer screenshot.
    }
    return {id:row.id,full_name:row.full_name,receipt_no:row.receipt_no,collected_on:row.collected_on,
      amount:row.amount,member_reference:row.member_reference,kind:link.kind,originalReceipt,paymentProof};
  }
  // Four workers overlap network/renderer IO without launching a promise for
  // every member. Slot assignment preserves exact snapshot order regardless of
  // which download finishes first; the PDF builder applies receipt sorting.
  const result:PaymentEvidenceEntry[]=new Array(plans.length);
  let next=0,failed=false,failure:unknown;
  async function worker(){
    while(!failed){
      const index=next++;
      if(index>=plans.length)return;
      try{result[index]=await load(plans[index]);}
      catch(error){if(!failed){failed=true;failure=error;}}
    }
  }
  await Promise.all(Array.from({length:Math.min(evidenceConcurrency,plans.length)},()=>worker()));
  if(failed)throw failure;
  return result;
}
