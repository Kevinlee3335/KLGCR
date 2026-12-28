'use server';
import { createHash, randomBytes } from 'node:crypto';
import { requireRole } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
export async function prepareSupplierConnection() {
  const profile = await requireRole(['admin']);
  const token = randomBytes(32).toString('hex');
  const db = createAdminClient();
  // Each setup is independent. Do not revoke a working sync during setup/retries.
  const saved = await db.from('supplier_mail_connections').insert({token_hash:createHash('sha256').update(token).digest('hex'),created_by:profile.id});
  if (saved.error) throw new Error('Unable to prepare Gmail connection.');
  return token;
}
export async function revokeSupplierConnection(id: string) {
  await requireRole(['admin']);
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid connection.');
  const result = await createAdminClient().from('supplier_mail_connections').update({revoked_at:new Date().toISOString()}).eq('id',id);
  if (result.error) throw new Error('Unable to revoke connection.');
}
export async function supplierDocumentUrl(id: string) {
  await requireRole(['admin','management_viewer']);
  const db = await createClient();
  const doc = await db.from('supplier_mail_documents').select('storage_path,file_name,folder').eq('id',id).single();
  if (doc.error || !doc.data) throw new Error('Document not found.');
  {
    const review = await db.from('compliance_cycle_documents').select('source_message_id')
      .eq('supplier_document_id',id).in('kind',['quotation','supplier_document']).eq('source','supplier_email')
      .in('review_stage',['james','approved']).order('created_at').limit(1).maybeSingle();
    if (review.error) throw new Error('Unable to read the quotation review.');
    if (review.data?.source_message_id) return `/api/supplier-mail/documents/${id}?${new URLSearchParams({messageId:review.data.source_message_id})}`;
  }
  const signed = await db.storage.from('supplier-mail').createSignedUrl(doc.data.storage_path,300);
  if (signed.error) throw new Error('Unable to open document.');
  return signed.data.signedUrl;
}
export async function markSupplierEmailRead(id: string) {
  const profile = await requireRole(['admin','management_viewer']);
  if (!/^[0-9a-f]{10,40}$/.test(id)) throw new Error('Invalid email.');
  const db = await createClient();
  const result = await db.from('supplier_email_reads').upsert({message_id:id,user_id:profile.id},{onConflict:'user_id,message_id',ignoreDuplicates:true});
  if (result.error) throw new Error('Unable to mark email as read.');
}
export async function classifySupplierDocument(id: string, folder: string) {
  await requireRole(['admin','management_viewer']);
  const {folders}=await import('@/lib/supplier-mail/rules');
  if(!/^[a-f0-9-]{36}$/i.test(id)||!folders.some(f=>f===folder)) throw new Error('Invalid document category.');
  const db=await createClient();
  const saved=await db.from('supplier_mail_documents').update({folder}).eq('id',id).select('id').single();
  if(saved.error)throw new Error('Unable to save category.');
  const {revalidatePath}=await import('next/cache');
  revalidatePath('/documents/suppliers','layout');
}


export async function reviewSupplierQuotation(documentId: string, sourceMessageId: string, action: 'verify' | 'approve') {
  const actor = await requireRole(['admin']);
  const { documentReviewerStage } = await import('@/lib/document-review-status');
  const reviewer = documentReviewerStage(actor.id);
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(documentId)
      || !/^[a-f0-9]{10,40}$/.test(sourceMessageId)
      || !reviewer || !['verify','approve'].includes(action)
      || (action === 'approve' ? reviewer !== 'james' : reviewer === 'james')) throw Error('This action is for the assigned reviewer.');
  const db = createAdminClient();
  const {supplierQuotationReviewSignature} = await import('@/lib/supplier-quotation-review-signature');
  const signature = await supplierQuotationReviewSignature(actor.id);
  const result = await db.rpc('review_signed_supplier_document', {
    p_actor_id:actor.id,p_supplier_document_id:documentId,p_source_message_id:sourceMessageId,p_action:action,
    p_signature:signature,
  });
  if (result.error || !result.data) throw Error('Unable to save this review. Refresh and check the supplier document and original email.');
  const { after } = await import('next/server');
  const { dispatchComplianceApprovalEmail } = await import('@/lib/compliance-approval-delivery');
  const { dispatchDocumentReviewPushes } = await import('@/lib/document-review-notifications');
  after(async()=>{if(action==='approve')await dispatchComplianceApprovalEmail(result.data);else await dispatchDocumentReviewPushes(result.data);});
  const { revalidatePath } = await import('next/cache');
  revalidatePath('/documents/suppliers','layout');revalidatePath('/admin');revalidatePath('/admin/cert-servicing','layout');
}

export async function retrySupplierQuotationMail(documentId: string) {
  const actor=await requireRole(['admin']);
  const {documentReviewerStage}=await import('@/lib/document-review-status');
  if(documentReviewerStage(actor.id)!=='james')throw Error('Only James can retry an approved quotation email.');
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(documentId))throw Error('Invalid quotation.');
  const {data,error}=await createAdminClient().from('compliance_cycle_documents').select('id')
    .eq('id',documentId).in('kind',['quotation','supplier_document']).eq('source','supplier_email').eq('review_stage','approved').maybeSingle();
  if(error||!data)throw Error('James must approve this quotation before delivery.');
  const {dispatchComplianceApprovalEmail}=await import('@/lib/compliance-approval-delivery');
  await dispatchComplianceApprovalEmail(documentId);
  const {revalidatePath}=await import('next/cache');revalidatePath('/documents/suppliers','layout');
}
