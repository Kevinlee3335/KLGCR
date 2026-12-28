import { randomUUID } from 'node:crypto';
import { renderEmailBody } from '../email-layout';
import { mailbox, supplierForSender, type SupplierSenderRule } from './rules';
import type { createAdminClient } from '../supabase/admin';

type DB=ReturnType<typeof createAdminClient>;
export const ACKNOWLEDGEMENT_TEXT='Dear Sir/Madam,\n\nThank you for your email. We have noted the contents and will review them accordingly.\n\nBest regards,\nManagement\nKLG Campus Residence';

export function acknowledgementRecipient(sender:string,rules:readonly SupplierSenderRule[],company:string) {
  if(/[\r\n]/.test(sender))return null;
  const address=(sender.match(/^[^<>]*<([^<>]+)>\s*$/)?.[1]??sender).trim().toLowerCase();
  if(!/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(address) || address.length>254)return null;
  const [local,domain]=address.split('@');
  if(address===mailbox||address==='klgcampus@gmail.com'||(domain==='gmail.com'&&local.startsWith('klgcr.'))||
    /^(?:[^.]+\.)*(?:keanlenggroup\.com|klgresidence\.com)$/.test(domain)||
    /^(?:no[._-]?reply|do[._-]?not[._-]?reply)(?:[+._-]|$)/.test(local))return null;
  return supplierForSender(address,rules)===company?address:null;
}

// Never reclaim a sending/uncertain row automatically. An interrupted Gmail
// response needs Sent verification instead of another external send.
export async function claimAcknowledgement(db:DB){
  const stale=await db.from('supplier_acknowledgement_outbox').update({status:'uncertain',error:'Gmail confirmation interrupted; check Sent before retry.'})
    .eq('status','sending').lt('attempted_at',new Date(Date.now()-10*60_000).toISOString());
  if(stale.error)throw stale.error;
  const pending=await db.from('supplier_acknowledgement_outbox').select('message_id').eq('status','pending').order('requested_at').order('message_id').limit(1).maybeSingle();
  if(pending.error)throw pending.error;
  if(!pending.data)return {job:null};
  const id=pending.data.message_id;
  const email=await db.from('supplier_emails').select('sender,subject,company').eq('id',id).single();
  if(email.error)throw email.error;
  const rules=await db.from('supplier_mail_sender_rules').select('rule,supplier_id');
  if(rules.error)throw rules.error;
  const recipient=acknowledgementRecipient(email.data.sender,rules.data,email.data.company);
  if(!recipient){
    const blocked=await db.from('supplier_acknowledgement_outbox').update({status:'blocked',error:'Original sender is not an eligible registered supplier.'}).eq('message_id',id).eq('status','pending');
    if(blocked.error)throw blocked.error;
    return {job:null};
  }
  const claimToken=randomUUID();
  const claimed=await db.from('supplier_acknowledgement_outbox').update({status:'sending',claim_token:claimToken,attempted_at:new Date().toISOString(),error:null})
    .eq('message_id',id).eq('status','pending').select('message_id').maybeSingle();
  if(claimed.error)throw claimed.error;
  if(!claimed.data)return {job:null};
  const subject=email.data.subject||'(No subject)';
  return {job:{id,claimToken,recipient,text:ACKNOWLEDGEMENT_TEXT,html:renderEmailBody({subject,text:ACKNOWLEDGEMENT_TEXT}).replace('Sent from klgcr.noreply@gmail.com','Sent from '+mailbox)}};
}
export async function recordAcknowledgement(db:DB,input:{id:string;claimToken:string;status:'sent'|'blocked'|'uncertain';gmailId?:string}){
  const values=input.status==='sent'?{status:'sent',gmail_message_id:input.gmailId,sent_at:new Date().toISOString(),error:null}:
    {status:input.status,error:input.status==='blocked'?'Gmail original message or safe reply address could not be verified.':'Gmail send confirmation interrupted; check Sent before retry.'};
  const result=await db.from('supplier_acknowledgement_outbox').update(values).eq('message_id',input.id).eq('claim_token',input.claimToken)
     .in('status',['sending','uncertain']).select('message_id').maybeSingle();
  if(result.error)throw result.error;
  // A repeat callback after a successful database write is safe and sends nothing.
  return {ok:true};
}
