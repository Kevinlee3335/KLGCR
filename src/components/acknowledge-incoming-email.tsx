'use client';

import {useEffect,useState} from 'react';
import {acknowledgeIncomingEmail} from '@/app/(dashboard)/admin/acknowledge-incoming-email';
import {signalIncomingMail} from '@/lib/incoming-mail-events';
import {useNotificationAcknowledgement} from './notification-session';
import controls from './compliance-controls.module.css';

type SourceKind = 'supplier' | 'payment' | 'unifi_receipt';

export function AcknowledgeIncomingEmail(props: {sourceKind:SourceKind;sourceId:string;initialReplyStatus?:string|null}) {
  return <AcknowledgeButton key={`${props.sourceKind}:${props.sourceId}`} {...props}/>;
}

function AcknowledgeButton({sourceKind,sourceId,initialReplyStatus}: {sourceKind:SourceKind;sourceId:string;initialReplyStatus?:string|null}) {
  const [state,setState] = useState<'ready'|'saving'|'done'|'error'>('ready');
  const [reply,setReply] = useState<string|null>(initialReplyStatus??null);
  useEffect(()=>{if(initialReplyStatus!==undefined)setReply(initialReplyStatus);},[initialReplyStatus]);
  const record = useNotificationAcknowledgement();
  async function acknowledge() {
    if (state === 'saving' || state === 'done') return;
    setState('saving');
    try {
      const {owner,ids,replyStatus} = await acknowledgeIncomingEmail(sourceKind,sourceId);
      record?.(owner,ids);
      setReply(replyStatus);
      signalIncomingMail(sourceKind === 'supplier' ? '/documents/suppliers/' : sourceKind === 'payment' ? '/admin/payment-verification' : '/documents/unifi-receipts');
      setState('done');
    } catch {
      setState('error');
    }
  }
  return <div style={{marginTop:12}}>
    <button type="button" className={`${controls.button} ${state === 'done' ? controls.secondary : controls.primary}`} disabled={state === 'saving' || state === 'done'} onClick={()=>void acknowledge()}>
      {state === 'done' ? 'Acknowledged' : state === 'saving' ? 'Saving…' : '✓ Acknowledge'}
    </button>
    {state === 'error' && <p role="alert" className="error">Unable to save. Please try again.</p>}
    {state === 'done' && <p role="status">Email alert acknowledged. Original email and any required review are unchanged.</p>}
    {sourceKind==='supplier'&&reply&&<p role="status">{reply==='sent'?'Acknowledgement email sent to supplier.':reply==='pending'||reply==='sending'?'Supplier acknowledgement email queued.':reply==='blocked'||reply==='uncertain'?'Supplier acknowledgement email needs review. Do not send a duplicate.':'Supplier reply status unavailable.'}</p>}
  </div>;
}
