import {billingMailSummary} from './billing-mail-summary';
import {buildEmailContent} from './email-layout';
import {createHash} from 'node:crypto';
import {approvedBillingPdf,validateBillingPdf} from './billing-approved-pdf';
import {after} from 'next/server';
import {createAdminClient} from './supabase/admin';
import {withBillingApproval,type BillingApproval} from './billing-approval';
import {BILLING_MAIL_FROM,BILLING_MAIL_TO,BILLING_MAIL_CC,type BillingMailStatus} from './billing-mail-settings';
class BillingGatewayError extends Error {
 constructor(public code:string,message:string){super(message);}
}
export async function gmailGateway(payload:Record<string,unknown>,timeoutMs=15000){
 const url=process.env.KLGCR_GMAIL_WEB_APP_URL,secret=process.env.KLGCR_GMAIL_WEB_APP_SECRET;
 if(!url||!secret)throw new BillingGatewayError('missing_configuration','The website Gmail gateway URL or shared secret is not configured.');
 const mailPayload = typeof payload.subject === 'string' && typeof payload.text === 'string'
  ? {
     ...payload,
     ...buildEmailContent({
      subject: payload.subject,
      text: payload.text,
      html: typeof payload.html === 'string' ? payload.html : undefined,
     }),
    }
  : payload;
 let response:Response;
 try{response=await fetch(url,{method:'POST',signal:AbortSignal.timeout(timeoutMs),headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({...mailPayload,secret})});}
 catch(error){if(error instanceof Error&&['TimeoutError','AbortError'].includes(error.name))throw new BillingGatewayError('gateway_timeout','Gmail did not respond in time. Wait a moment and check again.');throw new BillingGatewayError('gateway_unreachable','The website could not reach the Gmail gateway. Please check again.');}
 if(!response.ok)throw new BillingGatewayError('gateway_http_error',`Gmail gateway returned HTTP ${response.status}. Check the existing Web App deployment and access settings.`);
 try{const result=await response.json();if(!result||typeof result!=='object'||Array.isArray(result))throw Error();return result;}
 catch{throw new BillingGatewayError('invalid_gateway_response','Gmail returned a page instead of a valid gateway response. Check Apps Script execution logs, authorization, Execute as Me and access Anyone.');}
}
export async function billingMailConnection(){
 const checkedAt=new Date().toISOString();
 // Public deployment identifier only; never return the URL query or gateway secret.
 const gatewayDeployment=process.env.KLGCR_GMAIL_WEB_APP_URL?.match(/^https:\/\/script\.google\.com\/macros\/s\/([A-Za-z0-9_-]+)\/exec(?:[?#].*)?$/)?.[1]??null;
 try{
  const result=await gmailGateway({action:'billing-capabilities'},12000);
  if(typeof result.sender==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.sender)&&result.sender!==BILLING_MAIL_FROM)return {ready:false,code:'wrong_sender',error:`The gateway is running as ${result.sender}. Redeploy as klgcr.noreply@gmail.com.`,checkedAt,gatewayDeployment};
  if(result.error==='Unauthorized'||result.status==='rejected')return {ready:false,code:'gateway_rejected',error:'Gmail rejected the connection check. Confirm the existing shared secret matches the website and the updated version is deployed.',checkedAt,gatewayDeployment};
  if(result.version!==3)return {ready:false,code:'outdated_gateway',error:'The website is still reaching an older Gmail gateway. Deploy a New version on the existing Web App URL, then check again.',checkedAt,gatewayDeployment};
  if(result.ok!==true||result.sender!==BILLING_MAIL_FROM||!Array.isArray(result.capabilities)||!['cc','billingPdf','idempotency'].every(v=>result.capabilities.includes(v)))return {ready:false,code:'incomplete_gateway',error:'The Gmail gateway has not confirmed the required sender, CC and signed invoice attachment support.',checkedAt,gatewayDeployment};
  return {ready:true,sender:BILLING_MAIL_FROM,code:'connected',checkedAt,gatewayDeployment};
 }catch(error){return {ready:false,code:error instanceof BillingGatewayError?error.code:'connection_failed',error:error instanceof BillingGatewayError?error.message:'Unable to verify Gmail. Please check again.',checkedAt,gatewayDeployment};}
}
export async function dispatchBillingMail(runId:string){
 const db=createAdminClient();
 const [pack,approval]=await Promise.all([db.from('billing_preview_runs').select('id,kind,period,snapshot').eq('id',runId).single(),db.from('billing_run_approvals').select('*').eq('run_id',runId).single()]);
 if(pack.error||approval.error)return {status:'blocked' as BillingMailStatus,error:'James approval is required before sending.'};
 const snapshot=withBillingApproval(pack.data.snapshot,approval.data as BillingApproval);
 if(!snapshot.approval)return {status:'blocked' as BillingMailStatus,error:'A valid James E-signature is required.'};
 // Also permits an explicit retry for an older approved pack; destinations are DB defaults, never request fields.
 const queue=await db.from('billing_mail_dispatch').upsert({run_id:runId},{onConflict:'run_id',ignoreDuplicates:true});
 if(queue.error)throw Error('Unable to queue approved invoice email.');
 const current=await db.from('billing_mail_dispatch').select('*').eq('run_id',runId).single();
 if(current.error)throw Error('Unable to read email status.');
 const event=current.data;
 if(event.status==='sent')return {status:'sent' as BillingMailStatus};
 if(event.status==='sending'){if(!event.attempted_at||Date.now()-Date.parse(event.attempted_at)<120000)return {status:'sending' as BillingMailStatus};const stale=await db.from('billing_mail_dispatch').update({status:'uncertain',error:'Previous delivery needs checking.'}).eq('run_id',runId).eq('status','sending').eq('attempted_at',event.attempted_at);if(stale.error)throw Error('Unable to review previous delivery.');}
 const check=await billingMailConnection();
 if(!check.ready){await db.from('billing_mail_dispatch').update({status:'blocked',error:check.error}).eq('run_id',runId).in('status',['pending','blocked','failed','uncertain']);return {status:'blocked' as BillingMailStatus,error:check.error};}
 const attemptedAt=new Date().toISOString();
 const claim=await db.from('billing_mail_dispatch').update({status:'sending',error:null,attempted_at:attemptedAt}).eq('run_id',runId).in('status',['pending','blocked','failed','uncertain']).select('*').maybeSingle();
 if(claim.error)throw Error('Unable to claim invoice email.');
 if(!claim.data)return {status:'sending' as BillingMailStatus};
 let status:BillingMailStatus='failed',error:string|null=null,sentAt:string|null=null,started=false;
 try{
  const pdf=await approvedBillingPdf(db,runId,snapshot);
  await validateBillingPdf(pdf,snapshot.lines.length);
  const sha256=createHash('sha256').update(pdf).digest('hex');
  const {subject,text}=billingMailSummary(snapshot);
  started=true;
  const result=await gmailGateway({action:'billing-send',key:event.delivery_key,from:BILLING_MAIL_FROM,to:BILLING_MAIL_TO,cc:[...BILLING_MAIL_CC],subject,text,pdfBase64:pdf.toString('base64'),sha256,fileName:`KLGCR-${pack.data.kind}-${pack.data.period}-approved.pdf`},20000);
  if(result.ok===true&&result.status==='sent'&&result.key===event.delivery_key&&result.sender===BILLING_MAIL_FROM&&result.to===BILLING_MAIL_TO&&result.sha256===sha256&&JSON.stringify(result.cc)===JSON.stringify([...BILLING_MAIL_CC])&&Number.isFinite(Date.parse(result.sentAt))){status='sent';sentAt=result.sentAt;}
  else{status=result.status==='rejected'?'failed':'uncertain';error=result.status==='rejected'?'Gateway rejected the message; check the mail connection.':'Delivery needs review. Retry checks the same delivery key and does not send another copy.';}
 }catch{status=started?'uncertain':'failed';error=started?'Gateway response was interrupted. Retry checks the same delivery key.':'Unable to prepare and archive the signed PDF. No email was sent.';}
 const saved=await db.from('billing_mail_dispatch').update({status,sent_at:sentAt,error}).eq('run_id',runId).eq('status','sending').eq('attempted_at',attemptedAt);
 if(saved.error)throw Error('Email status needs review before any retry.');
 return {status,error};
}

export function scheduleBillingMail(runId:string):void {
 try {
  after(async()=>{
   const started=Date.now();
   try {
    const {status}=await dispatchBillingMail(runId);
    console.info('Approved billing email attempt',{runId,status,durationMs:Date.now()-started});
   } catch {
    console.error('Approved billing email remains queued',{runId,durationMs:Date.now()-started});
   }
  });
 } catch {
  console.error('Unable to schedule approved billing email',{runId});
 }
}

export async function retryQueuedBillingMail() {
 const db=createAdminClient();
 const summary={claimed:0,sent:0};
 // Four attempts fit within the worker duration even when the gateway times out.
 for(let attempt=0;attempt<4;attempt++){
  const {data:runId,error}=await db.rpc('claim_due_billing_mail_retry');
  if(error)throw Error('Unable to claim pending billing email retries');
  if(!runId)break;
  summary.claimed++;
  try {
   const result=await dispatchBillingMail(runId);
   if(result.status==='sent')summary.sent++;
  } catch {
   console.error('Approved billing email retry failed',{runId});
  }
 }
 return summary;
}
