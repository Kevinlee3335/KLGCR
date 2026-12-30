import {NextResponse} from 'next/server';
import {z} from 'zod';
import {createHash,randomUUID} from 'node:crypto';
import {createAdminClient} from '@/lib/supabase/admin';
import {authenticatePaymentMailImporter} from '@/lib/payment-mail/connections';
import {PaymentMailError} from '@/lib/payment-mail/queries';
import {authenticatedJoey,parseJoeyReply,paymentForwardPdf,JOEY_EMAIL} from '@/lib/payment-mail/joey-rules';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const preferredRegion='sin1';
export const maxDuration=60;
const gmailId=z.string().regex(/^[a-f0-9]{1,64}$/);
const rfcId=z.string().regex(/^<[^<>\s\r\n]{1,500}>$/);
const uuid=z.string().uuid();
const requests=z.discriminatedUnion('op',[
 z.object({op:z.literal('config')}),
 z.object({op:z.literal('claim'),kind:z.enum(['forward','notice'])}),
 z.object({op:z.literal('poll'),offset:z.number().int().min(0).max(100000)}),
 z.object({op:z.literal('finish'),kind:z.enum(['forward','notice']),id:uuid,claim:uuid,state:z.enum(['sent','blocked','uncertain']),gmailId:gmailId.optional(),threadId:gmailId.optional(),rfcId:rfcId.optional()}),
 z.object({op:z.literal('reply'),id:uuid,gmailId,threadId:gmailId,inReplyTo:rfcId,sender:z.string().max(600),authentication:z.string().max(10000),autoSubmitted:z.string().max(100),body:z.string().max(60000),receivedAt:z.string().datetime({offset:true})}),
]);
type DB=ReturnType<typeof createAdminClient>;
function json(value:unknown,status=200){return NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});}
async function mark(db:DB,input:{kind:'forward'|'notice';id:string;claim:string;state:'sent'|'blocked'|'uncertain';gmailId?:string;threadId?:string;rfcId?:string}){
 const {kind,state}=input;
 if(state==='sent'&&(!input.gmailId||(kind==='forward'&&(!input.threadId||!input.rfcId))))throw new PaymentMailError('Missing Gmail sent identity',400);
 const values:Record<string,unknown>={[kind+'_state']:state};
 if(state==='sent'){
   values[kind+'_gmail_id']=input.gmailId;values[kind+'_sent_at']=new Date().toISOString();
   if(kind==='forward'){values.forward_thread_id=input.threadId;values.forward_rfc_id=input.rfcId;}
 }
 const result=await db.from('payment_joey_confirmations').update(values).eq('message_id',input.id).eq(kind+'_claim',input.claim).eq(kind+'_state','sending').select('message_id').maybeSingle();
 if(result.error)throw result.error;
 if(!result.data){
   const existing=await db.from('payment_joey_confirmations').select('*').eq('message_id',input.id).maybeSingle();
   if(existing.error||!existing.data||existing.data[kind+'_claim']!==input.claim||existing.data[kind+'_state']!==state
       ||state==='sent'&&existing.data[kind+'_gmail_id']!==input.gmailId)throw new PaymentMailError('Payment job is no longer current',409);
 }
 return {ok:true};
}
async function preparePdf(db:DB,id:string){
 const result=await db.from('payment_mail_attachments').select('id,gmail_part_id,status,storage_path,content_hash,mime_type,size_bytes').eq('message_id',id).order('gmail_part_id');
 if(result.error)throw result.error;
 const message=await db.from('payment_mail_messages').select('attachment_count').eq('id',id).single();
 if(message.error)throw message.error;
 // No missing/unsupported source parts, no partial evidence.
 if(message.data.attachment_count!==result.data.length||!result.data.some(row=>row.status==='ready')||result.data.some(row=>!['ready','ignored'].includes(row.status)))throw Error('Missing original payment proof');
 const distinct=new Set(result.data.filter(row=>row.status==='ready').map(row=>row.content_hash));
 if(distinct.size!==1)throw Error('Multiple distinct payment proofs require review');
 const storage=db.storage.from('billing-payments');
 const proofs=[];
 for(const row of result.data){
   if(!new RegExp('^payment-mail/'+id+'/[a-f0-9]{64}\\.(pdf|jpg|png)$').test(row.storage_path))throw Error('Invalid proof path');
   const downloaded=await storage.download(row.storage_path);
   if(downloaded.error)throw downloaded.error;
   const bytes=Buffer.from(await downloaded.data.arrayBuffer());
   if(bytes.length!==row.size_bytes)throw Error('Invalid proof length');
   proofs.push({bytes,mime:row.mime_type,hash:row.content_hash});
 }
 const pdf=await paymentForwardPdf(proofs),hash=createHash('sha256').update(pdf).digest('hex');
 const path='payment-joey/'+id+'/'+hash+'.pdf';
 const saved=await storage.upload(path,pdf,{contentType:'application/pdf',upsert:false});
 if(saved.error){
   const old=await storage.download(path);
   if(old.error||createHash('sha256').update(Buffer.from(await old.data.arrayBuffer())).digest('hex')!==hash)throw saved.error;
 }
 const link=await storage.createSignedUrl(path,180);
 if(link.error)throw link.error;
 return {url:link.data.signedUrl,hash,size:pdf.length,parts:result.data.map(row=>({id:row.gmail_part_id,hash:row.content_hash,size:row.size_bytes}))};
}

export async function POST(req:Request){
 try{
  const db=createAdminClient();
  await authenticatePaymentMailImporter(db,req.headers.get('authorization'));
  if(req.headers.get('content-type')?.split(';')[0]?.trim()!=='application/json')return json({error:'JSON required'},415);
  const body=await req.text();if(Buffer.byteLength(body)>250000)return json({error:'Request too large'},413);
  const input=requests.parse(JSON.parse(body));
  const settings=await db.from('payment_joey_control').select('enabled').eq('singleton',true).single();
  if(settings.error)throw settings.error;
  if(input.op==='config')return json({enabled:settings.data.enabled,recipient:JOEY_EMAIL,version:1});
  if(!settings.data.enabled)return json({disabled:true});
  // Finish callbacks remain safe to replay; no new send is initiated by a callback.
  if(input.op==='finish')return json(await mark(db,input));
  if(input.op==='claim'){
    const stale=await db.from('payment_joey_confirmations').update({[input.kind+'_state']:'uncertain'}).eq(input.kind+'_state','sending').lt(input.kind+'_attempted_at',new Date(Date.now()-10*60_000).toISOString());
    if(stale.error)throw stale.error;
    const claim=randomUUID();
    const result=await db.rpc('claim_joey_payment_job',{p_kind:input.kind,p_claim:claim});
    if(result.error)throw result.error;
    if(!result.data)return json({job:null});
    const job=result.data;
    try{return json({job:{...job,tenant:job.sender,recipient:input.kind==='forward'?JOEY_EMAIL:job.sender,
      ...(input.kind==='forward'?{pdf:await preparePdf(db,job.id)}:{})}});}
    catch{await mark(db,{kind:input.kind,id:job.id,claim,state:'blocked'});return json({job:null,blocked:true});}
  }
  if(input.op==='poll'){
    const result=await db.from('payment_joey_confirmations')
      .select('message_id,forward_thread_id,forward_gmail_id,forward_rfc_id,payment:payment_mail_messages!inner(status)')
      .eq('forward_state','sent').in('payment.status',['pending_verification','needs_review'])
      .order('message_id').range(input.offset,input.offset+24);
    if(result.error)throw result.error;
    return json({items:result.data});
  }
  if(!authenticatedJoey(input.sender,input.authentication,input.autoSubmitted))return json({accepted:false});
  const decision=parseJoeyReply(input.body);
  const result=await db.rpc('record_joey_payment_reply',{p_id:input.id,p_gmail_id:input.gmailId,p_thread_id:input.threadId,p_in_reply_to:input.inReplyTo,p_result:decision,p_received_at:input.receivedAt});
  if(result.error)throw result.error;
  return json({accepted:result.data===true});
 }catch(e){if(e instanceof PaymentMailError)return json({error:e.message},e.status);if(e instanceof z.ZodError||e instanceof SyntaxError)return json({error:'Invalid payment confirmation metadata'},400);return json({error:'Joey payment confirmation could not finish safely.'},503);}
}
