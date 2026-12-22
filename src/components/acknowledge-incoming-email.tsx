'use client';

import {useState} from 'react';
import {acknowledgeIncomingEmail} from '@/app/(dashboard)/admin/acknowledge-incoming-email';
import {signalIncomingMail} from '@/lib/incoming-mail-events';
import {useNotificationAcknowledgement} from './notification-session';
import controls from './compliance-controls.module.css';

type SourceKind = 'supplier' | 'payment' | 'unifi_receipt';

export function AcknowledgeIncomingEmail(props: {sourceKind:SourceKind;sourceId:string}) {
  return <AcknowledgeButton key={`${props.sourceKind}:${props.sourceId}`} {...props}/>;
}

function AcknowledgeButton({sourceKind,sourceId}: {sourceKind:SourceKind;sourceId:string}) {
  const [state,setState] = useState<'ready'|'saving'|'done'|'error'>('ready');
  const record = useNotificationAcknowledgement();
  async function acknowledge() {
    if (state === 'saving' || state === 'done') return;
    setState('saving');
    try {
      const {owner,ids} = await acknowledgeIncomingEmail(sourceKind,sourceId);
      record?.(owner,ids);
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
  </div>;
}
