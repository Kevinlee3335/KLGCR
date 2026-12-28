'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { SupplierReviewLabel } from '@/lib/supplier-mail/rules';
import { reviewSupplierQuotation, retrySupplierQuotationMail } from '@/app/(dashboard)/documents/suppliers/actions';

export function SupplierQuotationAction({documentId,sourceMessageId,action,label:documentLabel='quotation'}:{label?:SupplierReviewLabel;documentId:string;sourceMessageId:string;action:'verify'|'approve'|'retry'}) {
 const router=useRouter(),dialog=useRef<HTMLDialogElement>(null);
 const [open,setOpen]=useState(false),[error,setError]=useState('');const [busy,start]=useTransition();
 useEffect(()=>{if(open)dialog.current?.showModal();else dialog.current?.close();},[open]);
 const label=action==='verify'?'Verify':action==='approve'?'Approve':'Retry email';
 return <><button type="button" className="supplier-small-action" disabled={busy} onClick={()=>setOpen(true)}>{busy?'Saving…':label}</button>
 {error&&<span role="alert">{error}</span>}
 <dialog ref={dialog} className="supplier-review-dialog" aria-labelledby={`confirm-${documentId}`} onCancel={()=>setOpen(false)}>
 <h3 id={`confirm-${documentId}`}>{label} {documentLabel}</h3>
 <p>{action==='verify'?(documentLabel==='quotation'?'Confirm that you agree with this quotation and its price. Your saved E-signature will be recorded and it will go directly to James for approval.':`Confirm that you have checked this supplier ${documentLabel}. Your saved E-signature will be recorded and it will go directly to James for approval.`):action==='approve'?`Approve this verified ${documentLabel}? The PDF with the actual verifier and James approval signatures will be emailed automatically to the supplier who sent it.`:`Retry the approved ${documentLabel} email using the same delivery reference. No new approval is created.`}</p>
 <div className="supplier-file-actions"><button type="button" className="supplier-small-action" disabled={busy} onClick={()=>setOpen(false)}>Cancel</button>
 <button type="button" className="supplier-small-action" disabled={busy} onClick={()=>start(async()=>{setError('');try{if(action==='retry')await retrySupplierQuotationMail(documentId);else await reviewSupplierQuotation(documentId,sourceMessageId,action);setOpen(false);router.refresh();}catch(e){setOpen(false);setError(e instanceof Error?e.message:'Unable to save. Please retry.');}})}>{busy?'Saving…':`Confirm ${label}`}</button></div>
 </dialog></>;
}
