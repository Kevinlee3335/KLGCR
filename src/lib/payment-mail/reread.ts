import {createHash} from 'node:crypto';
import {createAdminClient} from '@/lib/supabase/admin';
import {aggregatePaymentExtractions,extractPaymentAttachment,paymentExtractionSchema,unclearPayment} from './extract';
import {loadPaymentMailItem,PaymentMailError} from './queries';
import {PAYMENT_MAIL_MAX_BYTES,paymentFileMagic} from './rules';

/** Only the route's active Admin can request a read. This never calls payment/Receipt/mail code. */
export async function rereadPaymentProof(actorId:string,input:{id:string;proofId:string;requestId:string}) {
 const db=createAdminClient();
 const claim=await db.rpc('begin_payment_mail_read',{p_id:input.requestId,p_message:input.id,p_proof:input.proofId,p_actor:actorId});
 if(claim.error)throw new PaymentMailError(claim.error.code==='P0001'?claim.error.message:'Unable to start the proof reading',409);
 if(claim.data!=='claimed')return {ok:true,item:await loadPaymentMailItem(input.id),reading:claim.data};
 try {
  const item=await loadPaymentMailItem(input.id);
  const proof=item.attachments.find(a=>a.id===input.proofId&&a.status==='ready');
  if(!proof||!new RegExp(`^payment-mail/${input.id}/[a-f0-9]{64}\\.(pdf|jpg|png)$`).test(proof.storage_path))throw new PaymentMailError('Saved proof is unavailable',409);
  const saved=await db.storage.from('billing-payments').download(proof.storage_path);
  if(saved.error||!saved.data)throw new PaymentMailError('Unable to open the saved proof; try again later',503);
  if(saved.data.size>PAYMENT_MAIL_MAX_BYTES)throw new PaymentMailError('Saved proof exceeds the reading limit',409);
  const bytes=Buffer.from(await saved.data.arrayBuffer());
  if(bytes.length!==proof.size_bytes||!paymentFileMagic(bytes,proof.mime_type)||createHash('sha256').update(bytes).digest('hex')!==proof.content_hash)throw new PaymentMailError('Saved proof integrity check failed; original record was preserved',409);
  const extraction=await extractPaymentAttachment({bytes,mimeType:proof.mime_type,actorId});
  const all=await db.from('payment_mail_attachments').select('id,extraction_details').eq('message_id',input.id);
  if(all.error)throw new PaymentMailError('Unable to refresh the other proof files',503);
  const results=all.data.map(a=>a.id===input.proofId?extraction:paymentExtractionSchema.safeParse(a.extraction_details).data||unclearPayment('Automatic reading result is unavailable'));
  const summary=aggregatePaymentExtractions(results,`${item.subject}\n${item.body_text}`);
  // Re-reading must never silently hide a pending queue item as unrelated mail.
  const pendingSummary=summary.status==='ignored'?{...summary,status:'needs_review',extraction_status:'needs_review',review_reasons:['This attachment was not identified as a payment proof; review the original manually']}:summary;
  const completed=await db.rpc('finish_payment_mail_read',{p_id:input.requestId,p_actor:actorId,p_extraction:extraction,p_summary:pendingSummary,p_issue:null});
  if(completed.error)throw new PaymentMailError('Reading finished but could not be saved. Refresh before trying again.',503);
  return {ok:true,item:await loadPaymentMailItem(input.id),reading:completed.data};
 } catch(cause) {
  // A failed read retains its attempt and the previous fields; no proof is overwritten or payment posted.
  try { await db.rpc('finish_payment_mail_read',{p_id:input.requestId,p_actor:actorId,p_extraction:null,p_summary:null,p_issue:'Saved proof re-reading did not complete; original payment fields preserved'}); } catch { /* The running attempt expires safely; never repeat AI automatically here. */ }
  throw cause;
 }
}
