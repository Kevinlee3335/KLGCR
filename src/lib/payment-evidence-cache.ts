import {createHash} from 'node:crypto';
import {createAdminClient} from './supabase/admin';
import type {PaymentListRow} from './membership-payment-list';
import {validPaymentListMonth} from './membership-payment-list';

type Database=ReturnType<typeof createAdminClient>;
type Input={kind:'membership'|'rental'|'utility';month:string;rows?:PaymentListRow[];scope:string;build:()=>Promise<Buffer>};
const bucket='gym-payment-evidence',limit=10*1024*1024;
const pending=new Map<string,Promise<Buffer>>();
const validPdf=(bytes:Buffer)=>bytes.length>5&&bytes.length<=limit&&bytes.subarray(0,5).toString()==='%PDF-';
/** Auth belongs to each endpoint. Cache is server-only/private and keyed by exact live sources. */
export async function cachedPaymentEvidencePdf(input:Input,db:Database=createAdminClient()):Promise<Buffer>{
 if(!validPaymentListMonth(input.month)||!['membership','rental','utility'].includes(input.kind))throw Error('Invalid evidence scope.');
 async function fingerprint(){
  const result=await db.rpc('payment_evidence_cache_fingerprint',{p_kind:input.kind,p_month:input.month+'-01',p_rows:input.rows||[]});
  if(result.error||typeof result.data!=='string'||!/^([a-f0-9]{64})$/.test(result.data))throw Error('Unable to verify payment document sources.');
  return result.data;
 }
 // During an additive migration/configuration outage, fresh rendering is safe; stale reuse is not.
 let version:string;
 try{version=await fingerprint();}catch{return input.build();}
 const revision=process.env.VERCEL_GIT_COMMIT_SHA||process.env.VERCEL_DEPLOYMENT_ID||process.env.VERCEL_URL;
 if(!revision)return input.build();
 const key=createHash('sha256').update(JSON.stringify([revision,input.kind,input.month,input.scope,version])).digest('hex');
 const path=`previews/v2/${input.kind}/${input.month}/${key}.pdf`;
 const running=pending.get(key);if(running)return running;
 const work=(async()=>{
  let bytes:Buffer|undefined;
  try{
   const file=await db.storage.from(bucket).download(path);
   if(!file.error&&file.data&&file.data.size<=limit){const value=Buffer.from(await file.data.arrayBuffer());if(validPdf(value))bytes=value;}
  }catch{ /* Cache unavailable: still prepare complete fresh evidence. */ }
  if(bytes){if(await fingerprint()!==version)throw Error('Payment sources changed. Please retry.');return bytes;}
  bytes=await input.build();
  if(!validPdf(bytes))throw Error('Invalid payment PDF.');
  if(await fingerprint()!==version)throw Error('Payment sources changed. Please retry.');
  // Best-effort reuse: failure to persist never removes an otherwise complete fresh PDF.
  try{await db.storage.from(bucket).upload(path,bytes,{contentType:'application/pdf',upsert:false});}catch{ /* Fresh PDF remains valid when optional reuse storage is unavailable. */ }
  return bytes;
 })();
 pending.set(key,work);
 try{return await work;}finally{if(pending.get(key)===work)pending.delete(key);}
}
