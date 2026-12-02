import {createHash} from 'node:crypto';
import {createAdminClient} from './supabase/admin';
import {financialPdf,type OfficialReceipt} from './official-receipt';

type Database=ReturnType<typeof createAdminClient>;
const bucketName='gym-payment-evidence';
export const officialReceiptArchiveMaxBytes=12*1024*1024;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// This is an original-document revision, not a cache version. A later code
// deployment must continue to read the exact PDF first issued for this source.
const originalVersion='official-receipt-original-v1';
const inFlight=new WeakMap<Database,Map<string,Promise<Buffer>>>();

export function officialReceiptArchivePath(receipt:OfficialReceipt):string{
 if(!uuid.test(receipt.id)||!['gym','rental','utility','billing'].includes(receipt.kind)||!receipt.receipt_no||!receipt.payer||!/^\d{4}-\d{2}-\d{2}$/.test(receipt.paid_on))throw Error('The original receipt reference needs review.');
 const amount=Number(receipt.amount),date=new Date(`${receipt.paid_on}T12:00:00Z`);
 if(!Number.isFinite(amount)||amount<=0||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==receipt.paid_on)throw Error('The original receipt details need review.');
 // Construct keys explicitly: JSONB property order, email delivery updates and
 // unrelated proof paths cannot change an already-issued official receipt.
 const signature=receipt.issuer_signature;
 const source={version:originalVersion,receipt_no:receipt.receipt_no,kind:receipt.kind,paid_on:receipt.paid_on,payer:receipt.payer,amount,description:receipt.description,bank_reference:receipt.bank_reference||'',issuer_signature:signature?{imageDataUrl:signature.imageDataUrl||null,strokes:signature.strokes||null}:null};
 const fingerprint=createHash('sha256').update(JSON.stringify(source)).digest('hex');
 return `originals/${receipt.id.toLowerCase()}/${fingerprint}.pdf`;
}
function storageError(error:unknown){return error&&typeof error==='object'?error as {status?:unknown;statusCode?:unknown;code?:unknown;error?:unknown;message?:unknown}:null;}
function missingObject(error:unknown){
 const e=storageError(error);if(!e)return false;
 const status=String(e.statusCode??e.status??'');
 if(status&&status!=='400'&&status!=='404')return false;
 return status==='404'||e.code==='NoSuchKey'||e.code==='not_found'||e.error==='not_found'||(status==='400'&&e.message==='Object not found');
}
function existingObject(error:unknown){
 const e=storageError(error);if(!e)return false;
 const status=String(e.statusCode??e.status??'');
 return status==='409'||((!status||status==='400')&&(e.code==='Duplicate'||e.error==='Duplicate'||e.code==='ResourceAlreadyExists'));
}
function validateBytes(bytes:Buffer){
 if(!bytes.length||bytes.length>officialReceiptArchiveMaxBytes||bytes.subarray(0,5).toString()!=='%PDF-')throw Error('The saved original receipt PDF needs review.');
 return bytes;
}
async function readBytes(file:Blob){
 if(!file.size||file.size>officialReceiptArchiveMaxBytes)throw Error('The saved original receipt PDF needs review.');
 return validateBytes(Buffer.from(await file.arrayBuffer()));
}

/** Reuse the immutable private original; only genuinely missing older receipts are backfilled. Never sends email. */
export async function getOfficialReceiptPdf(receipt:OfficialReceipt,db:Database=createAdminClient()):Promise<Buffer>{
 const path=officialReceiptArchivePath(receipt);
 let pending=inFlight.get(db);
 if(!pending){pending=new Map();inFlight.set(db,pending);}
 const existing=pending.get(path);
 if(existing)return Buffer.from(await existing);
 const prepare=(async()=>{
  const bucket=db.storage.from(bucketName),saved=await bucket.download(path);
  if(saved.data&&!saved.error)return readBytes(saved.data);
  if(!missingObject(saved.error))throw Error('Unable to read the saved original receipt PDF. Please retry.');
  const bytes=validateBytes(Buffer.from(await financialPdf({receipt})));
  const uploaded=await bucket.upload(path,bytes,{contentType:'application/pdf',upsert:false,cacheControl:'0'});
  if(!uploaded.error)return bytes;
  if(!existingObject(uploaded.error))throw Error('Unable to save the original receipt PDF. Please retry.');
  // Another request may have issued this source while we rendered it. Always
  // use its durable winning bytes; never overwrite or send an unarchived copy.
  const winner=await bucket.download(path);
  if(winner.error||!winner.data)throw Error('Unable to read the issued original receipt PDF. Please retry.');
  return readBytes(winner.data);
 })();
 pending.set(path,prepare);
 try{return Buffer.from(await prepare);}finally{if(pending.get(path)===prepare)pending.delete(path);}
}
