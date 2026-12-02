'use client';

import {useEffect,useState} from 'react';

type Delivery={id:string|null;status:'not_sent'|'pending'|'sending'|'sent'|'uncertain';sent_at:string|null;receipt_count?:number|null;total_amount?:number|null;last_error?:string|null};
const labels={not_sent:'Not sent',pending:'Queued',sending:'Sending',sent:'Sent',uncertain:'Delivery needs checking'};

export function BillingPaymentEvidenceStatus({kind,month,canManage}:{kind:string;month:string;canManage:boolean}){
 const [delivery,setDelivery]=useState<Delivery|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const currentMonth=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()).slice(0,7);
 const closed=month<currentMonth,eligible=month>='2026-11';
 const endpoint=`/api/billing-payment-evidence/delivery?kind=${kind}&month=${month}`;
 useEffect(()=>{
  const controller=new AbortController();setDelivery(null);setError('');
  if(!eligible)return ()=>controller.abort();
  fetch(endpoint,{cache:'no-store',signal:controller.signal}).then(async response=>{
   if(!response.ok)throw Error();const result=await response.json();
   if(!controller.signal.aborted)setDelivery(result);
  }).catch(()=>{if(!controller.signal.aborted)setError('Unable to check the monthly email.');});
  return ()=>controller.abort();
 },[endpoint,eligible]);
 async function check(send:boolean){
  if(busy)return;setBusy(true);setError('');
  try{
   const response=await fetch(endpoint,send?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirm:true}),signal:AbortSignal.timeout(30000)}:{cache:'no-store',signal:AbortSignal.timeout(30000)});
   if(!response.ok)throw Error();setDelivery(await response.json());
  }catch{setError('Unable to update the email status. Check again before retrying.');}
  finally{setBusy(false);}
 }
 return <div className="billing-history">
  <div><strong>{kind==='rental'?'Rental':'Utilities'} · {month} · Joey</strong><small role="status" aria-live="polite">Monthly receipts &amp; payment proofs: {!eligible?'Monthly email starts with November 2026':!closed?'Scheduled after this payment month closes':delivery?labels[delivery.status]:'Checking…'}{delivery?.sent_at&&<> · {new Date(delivery.sent_at).toLocaleString('en-GB',{timeZone:'Asia/Kuala_Lumpur'})} MYT</>}</small>{delivery?.last_error&&<small>Saved documents or delivery need checking. The same email reference is retained.</small>}{error&&<small role="alert">{error}</small>}</div>
  <div className="billing-payment-actions">
   {eligible&&closed&&canManage&&delivery&&['not_sent','pending','uncertain'].includes(delivery.status)&&<button className="button secondary" type="button" disabled={busy} onClick={()=>void check(true)}>Send / check email</button>}
   {eligible&&closed&&<button className="button secondary" type="button" disabled={busy} onClick={()=>void check(false)}>{busy?'Checking…':'Check email status'}</button>}
  </div>
 </div>;
}
