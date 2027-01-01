import { INVOICE_SIGNATURE_SPACE_ERROR } from './supplier-quotation-reviewed-pdf';
import { createHash } from 'node:crypto';
import { gmailGateway } from './billing-mail';
import { BILLING_MAIL_FROM, BILLING_MAIL_TO } from './billing-mail-settings';
import { documentReviewers } from './document-review-status';
import { mailbox, supplierForSender, supplierReviewLabel } from './supplier-mail/rules';
import { createAdminClient } from './supabase/admin';
import { ensureSupplierQuotationReviewArtifact, supplierQuotationArtifactFingerprint, type SupplierQuotationArtifactReview } from './supplier-quotation-review-artifact';

type AdminClient = ReturnType<typeof createAdminClient>;
type GatewayKind = 'quotation' | 'invoice';
type DocumentKind = GatewayKind | 'supplier_document';
type ApprovalDocument = {
  id: string;
  cycle_id: string | null;
  kind: DocumentKind;
  source: string;
  source_message_id: string | null;
  supplier_document_id: string | null;
  storage_path: string | null;
  size_bytes: number;
  sha256: string;
  file_name: string;
} & SupplierQuotationArtifactReview;
type DeliveryStatus = 'pending' | 'sending' | 'sent' | 'blocked' | 'failed' | 'uncertain';
type DeliveryResult = { status: DeliveryStatus; error?: string };
type DeliveryEvent = {
  document_id: string;
  status: DeliveryStatus;
  recipient: string | null;
  attempted_at: string | null;
  attachment_sha256: string | null;
  attachment_storage_path: string | null;
};
type Destination = { recipient: string; bucket: string; path: string };

const ATTEMPT_LEASE_MS = 120_000;
const MAX_PDF_BYTES = 12_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNCERTAIN = 'Gmail could not confirm delivery. Retry checks the same delivery key.';
const RECIPIENT_REQUIRED = 'A verified reply address for this supplier is required.';

function sha256(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex');
}

function supplierReplyAddress(sender: string | null | undefined) {
  if (!sender || /[\r\n]/.test(sender)) return null;
  const address = (sender.match(/^[^<>]*<([^<>]+)>\s*$/)?.[1] ?? sender).trim().toLowerCase();
  if (address.length > 254 || !/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(address)) return null;
  const [local, domain] = address.split('@');
  if (
    address === mailbox || address === BILLING_MAIL_FROM || address === 'klgcampus@gmail.com'
    || /^(?:[^.]+\.)*(?:keanlenggroup\.com|klgresidence\.com)$/.test(domain)
    || (domain === 'gmail.com' && local.startsWith('klgcr.'))
    || /^(?:no[._-]?reply|do[._-]?not[._-]?reply)(?:[+._-]|$)/.test(local)
  ) return null;
  return address;
}

function isSupplierInvoice(document: ApprovalDocument) {
  return (document.kind === 'invoice' && ['upload','supplier_email'].includes(document.source)) || (document.source === 'supplier_email' && document.kind === 'supplier_document' && document.supplier_review_folder === 'Invoice');
}

async function resolveDestination(db: AdminClient, document: ApprovalDocument): Promise<Destination | null> {
  // Uploaded invoices are internal accounts documents. Their exact original
  // upload path and real approved review are verified, independently of any
  // supplier contact or incoming message. Never send the invoice externally.
  if (document.source === 'upload' && document.kind === 'invoice') {
    const path = document.storage_path;
    if (!document.cycle_id || document.supplier_document_id || document.source_message_id ||
      path !== `${document.cycle_id}/${document.sha256}.pdf`) return null;
    return {recipient:BILLING_MAIL_TO,bucket:'compliance-documents',path};
  }
  let company: string | null = null;
  let sender: string | null = null;
  if (document.cycle_id) {
    const cycle = await db.from('compliance_cycles').select('record_id').eq('id', document.cycle_id).single();
    if (cycle.error) throw Error('Unable to read the related compliance cycle.');
    const record = await db.from('compliance_records').select('supplier_key,contact_email').eq('id', cycle.data.record_id).single();
    if (record.error) throw Error('Unable to read the related compliance record.');
    company = record.data.supplier_key;
    sender = record.data.contact_email;
  } else if (!['quotation','supplier_document'].includes(document.kind) || document.source !== 'supplier_email' || !document.supplier_document_id) {
    return null;
  }
  let bucket = 'compliance-documents';
  let path = document.storage_path;

  if (document.supplier_document_id) {
    if (!document.source_message_id) return null;
    const [archived, message] = await Promise.all([
      db.from('supplier_mail_documents').select('company,storage_path,content_hash').eq('id', document.supplier_document_id).single(),
      db.from('supplier_emails').select('company,sender').eq('id', document.source_message_id).single(),
    ]);
    if (document.kind === 'supplier_document') {
      const link = await db.from('supplier_mail_attachments').select('document_id')
        .eq('document_id', document.supplier_document_id).eq('message_id', document.source_message_id)
        .is('issue', null).limit(1).maybeSingle();
      if (link.error) throw Error('Unable to verify the original supplier email attachment.');
      if (!link.data) return null;
    }
    if (archived.error || message.error) throw Error('Unable to read the original supplier attachment.');
    if (
      archived.data.company !== message.data.company
      || (company && company !== message.data.company)
      || document.sha256 !== archived.data.content_hash
    ) return null;
    company = message.data.company;
    sender = message.data.sender;
    bucket = 'supplier-mail';
    path = archived.data.storage_path;
  } else if (document.source !== 'upload') {
    return null;
  }

  const recipient = supplierReplyAddress(sender);
  if (!company || !recipient || !path) return null;
  const rules = await db.from('supplier_mail_sender_rules').select('rule,supplier_id').eq('supplier_id', company);
  if (rules.error) throw Error('Unable to check the supplier sender registry.');
  return supplierForSender(recipient, rules.data) === company ? { recipient: isSupplierInvoice(document) ? BILLING_MAIL_TO : recipient, bucket, path } : null;
}

type GatewayReadiness = { ready: true } | { ready: false; error: string };

async function gatewayReady(kind: GatewayKind, joeyOnly = false): Promise<GatewayReadiness> {
  const waiting = (reason: string): GatewayReadiness => ({
    ready: false,
    error: reason + ' Delivery will retry automatically after the connection is ready.',
  });
  try {
    const result = await gmailGateway({ action: joeyOnly ? 'finance-capabilities' : 'compliance-capabilities' }, 12_000);
    if (result.status === 'rejected' || result.error === 'Unauthorized') {
      return waiting('The company Gmail gateway rejected its connection check. Check the existing website connection key and Web App deployment.');
    }
    if (typeof result.sender === 'string' && result.sender !== BILLING_MAIL_FROM) {
      return waiting('The company Gmail gateway is using the wrong sender. Redeploy the existing Web App as ' + BILLING_MAIL_FROM + '.');
    }
    if (!Array.isArray(result.capabilities) || !(joeyOnly ? ['financePdf', 'customerInvoicePdf', 'idempotency'] : ['compliancePdf', 'idempotency']).every(value => result.capabilities.includes(value))) {
      return waiting('The company Gmail gateway does not support approved supplier ' + kind + ' PDF emails yet. Update the existing Web App to the current version.');
    }
    if (!joeyOnly && kind === 'invoice' && (result.invoiceCc !== BILLING_MAIL_TO || !result.capabilities.includes('invoiceCc'))) {
      return waiting('The company Gmail gateway has not confirmed the required invoice CC. Update the existing Web App before retrying.');
    }
    if (result.ok !== true || result.sender !== BILLING_MAIL_FROM) {
      return waiting('The company Gmail gateway did not confirm its sender and authorization. Check its existing deployment and account authorization.');
    }
    return { ready: true };
  } catch (cause) {
    // Only known error codes become user-facing reasons. Never expose exception
    // messages or remote payloads, which may include connection secrets or URLs.
    const code = cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string' ? cause.code : '';
    const reasons: Record<string, string> = {
      missing_configuration: 'The website company Gmail connection is not configured. Check its existing connection settings.',
      gateway_timeout: 'The company Gmail gateway timed out during its connection check.',
      gateway_unreachable: 'The website could not reach the company Gmail gateway. Check its existing Web App connection.',
      gateway_http_error: 'The company Gmail gateway returned an HTTP error. Check the existing Web App deployment and access settings.',
      invalid_gateway_response: 'The company Gmail gateway returned an invalid response. Update the existing Web App deployment and check its authorization.',
    };
    return waiting(Object.hasOwn(reasons, code) ? reasons[code] : 'Unable to check the company Gmail gateway. Check its existing connection and authorization.');
  }
}

export async function dispatchComplianceApprovalEmail(documentId: string): Promise<DeliveryResult> {
  if (!UUID.test(documentId)) return { status: 'blocked', error: 'Invalid compliance document.' };
  const db = createAdminClient();
  const [review, job] = await Promise.all([
    db.from('compliance_cycle_documents').select('id,cycle_id,kind,source,source_message_id,supplier_document_id,storage_path,size_bytes,sha256,file_name,review_stage,fikri_verified_by,fikri_verified_at,kevin_verified_by,kevin_verified_at,james_approved_by,james_approved_at,review_signatures,supplier_review_folder')
      .eq('id', documentId).eq('review_stage', 'approved').eq('james_approved_by', documentReviewers[2].id)
      .in('kind', ['quotation', 'invoice', 'supplier_document']).maybeSingle(),
    db.from('compliance_document_delivery').select('document_id,status,recipient,attempted_at,attachment_sha256,attachment_storage_path').eq('document_id', documentId).maybeSingle(),
  ]);
  if (review.error || job.error) throw Error('Unable to load the compliance approval delivery.');
  if (!review.data || !job.data) return { status: 'blocked', error: 'James must approve the quotation or invoice before email delivery.' };

  const document = review.data as ApprovalDocument;
  const event = job.data as DeliveryEvent;
  if (event.status === 'sent') return { status: 'sent' };
  if (event.status === 'sending' && event.attempted_at && Date.now() - Date.parse(event.attempted_at) < ATTEMPT_LEASE_MS) {
    return { status: 'sending' };
  }

  const attemptedAt = new Date().toISOString();
  const claim = db.from('compliance_document_delivery').update({ status: 'sending', attempted_at: attemptedAt, error: null })
    .eq('document_id', documentId).eq('status', event.status);
  const claimed = await (event.attempted_at ? claim.eq('attempted_at', event.attempted_at) : claim.is('attempted_at', null))
    .select('document_id').maybeSingle();
  if (claimed.error) throw Error('Unable to claim the compliance approval delivery.');
  if (!claimed.data) return { status: 'sending' };

  let result: DeliveryResult;
  let recipient = event.recipient;
  let sentAt: string | null = null;
  let started = false;
  const previousUncertain = event.status === 'uncertain' || event.status === 'sending';
  const joeyOnly = isSupplierInvoice(document);
  const signedQuotation = (['quotation','supplier_document'].includes(document.kind) || joeyOnly) && ['supplier_email','upload'].includes(document.source);
  const artifactReview: SupplierQuotationArtifactReview = joeyOnly && document.kind === 'invoice' && document.source === 'supplier_email'
    ? { ...document, kind: 'supplier_document', supplier_review_folder: 'Invoice' } : document;
  // The existing gateway's no-CC supplier transport is retained; business type,
  // PDF label and email subject still reflect the genuine archived document.
  const gatewayKind: GatewayKind = document.kind === 'supplier_document' ? 'quotation' : document.kind;
  const label = document.kind === 'supplier_document' ? supplierReviewLabel(document.supplier_review_folder) : document.kind;
  try {
    result = await (async (): Promise<DeliveryResult> => {
      if (signedQuotation) {
        try { supplierQuotationArtifactFingerprint(artifactReview); }
        catch { return { status: 'blocked', error: 'The genuine verifier and James approval signatures are missing or invalid. The approval email was not sent.' }; }
      }
      const destination = await resolveDestination(db, document);
      if (!destination || (recipient && recipient !== destination.recipient)) return { status: 'blocked', error: RECIPIENT_REQUIRED };
      if (document.size_bytes > MAX_PDF_BYTES) return { status: 'blocked', error: 'The original PDF exceeds the Gmail gateway attachment limit.' };
      const readiness = await gatewayReady(gatewayKind, joeyOnly);
      if (!readiness.ready) return { status: 'pending', error: readiness.error };
      const attachment = await db.storage.from(destination.bucket).download(destination.path);
      const original = attachment.data && Buffer.from(await attachment.data.arrayBuffer());
      if (attachment.error || !original || original.length > MAX_PDF_BYTES || !original.subarray(0, 1024).includes('%PDF-') || sha256(original) !== document.sha256) {
        return { status: 'failed', error: 'The original PDF is missing, too large or could not be verified.' };
      }
      const signed = signedQuotation ? await ensureSupplierQuotationReviewArtifact(db, artifactReview, original) : null;
      const pdf = signed ? Buffer.from(signed.bytes) : original;
      const attachmentHash = signed?.sha256 ?? document.sha256;
      const attachmentPath = signed?.storagePath ?? null;
      if (joeyOnly && (!signed || pdf.subarray(0,5).toString() !== '%PDF-')) return { status: 'blocked', error: 'The signed invoice is invalid; no email was sent.' };
      if (pdf.length > MAX_PDF_BYTES) return { status: 'blocked', error: 'The signed PDF exceeds the Gmail gateway attachment limit.' };
      if (signedQuotation && ((event.attachment_sha256 && event.attachment_sha256 !== attachmentHash)
          || (event.attachment_storage_path && event.attachment_storage_path !== attachmentPath))) {
        return { status: 'blocked', error: 'The signed quotation differs from the already queued attachment. Check its existing delivery before retrying.' };
      }
      // Pin recipient and signed bytes together before contacting Gmail. A retry
      // cannot switch either the recipient or the PDF behind its delivery key.
      const pinned = await db.from('compliance_document_delivery').update({
        recipient: destination.recipient,
        ...(signed && { attachment_sha256: attachmentHash, attachment_storage_path: attachmentPath }),
      }).eq('document_id', documentId).eq('status', 'sending').eq('attempted_at', attemptedAt).select('document_id').maybeSingle();
      if (pinned.error || !pinned.data) throw Error('Unable to save the supplier reply address and attachment.');
      recipient = destination.recipient;
      const cc = !joeyOnly && document.kind === 'invoice' ? [BILLING_MAIL_TO] : [];
      let correction = false;
      if (signed && document.kind === 'quotation') {
        const originalReceipt = await db.from('compliance_document_delivery_history').select('document_id')
          .eq('document_id', documentId).eq('delivery_kind', 'original').limit(1).maybeSingle();
        if (originalReceipt.error) throw Error('Unable to check the original quotation delivery receipt.');
        correction = Boolean(originalReceipt.data);
      }
      // Signed corrections deliberately use a different PDF hash from the old
      // unsigned original; retries always reuse the same immutable signed bytes.
      const key = joeyOnly ? 'invoice_' + document.id : 'compliance_' + sha256([gatewayKind, recipient, attachmentHash].join('\n'));
      const text = [
        joeyOnly ? 'Dear Joey,' : 'Dear Supplier,',
        'KLG Campus Residence management has approved the attached ' + label + (label === 'invoice' ? ' for processing.' : '.'),
        correction ? 'Please use the attached signed quotation in place of our earlier unsigned attachment. The quotation and approval remain unchanged.'
          : signed ? `The verified and approved ${label} PDF, including the genuine review signatures, is attached for your reference.` : 'The original PDF is attached for your reference.',
        'Thank you,\nKLG Campus Residence Management',
      ].join('\n\n');
      started = true;
      const response = await gmailGateway({
        action: joeyOnly ? 'finance-send' : 'compliance-send', key, ...(joeyOnly ? {} : { kind: gatewayKind, cc }), from: BILLING_MAIL_FROM, to: recipient,
        subject: correction ? 'Corrected approved supplier quotation | KLG Campus Residence' : 'Approved supplier ' + label + ' | KLG Campus Residence',
        text, fileName: signed?.fileName ?? document.file_name, sha256: attachmentHash, pdfBase64: pdf.toString('base64'),
      }, 25_000);
      if (response.ok === true && response.status === 'sent' && response.key === key && (joeyOnly || response.kind === gatewayKind)
          && response.sender === BILLING_MAIL_FROM && response.to === recipient
          && (joeyOnly || (JSON.stringify(response.cc) === JSON.stringify(cc) && response.sha256 === attachmentHash))
          && typeof response.sentAt === 'string' && Number.isFinite(Date.parse(response.sentAt))) {
        sentAt = response.sentAt;
        if (signed) {
          const history = await db.from('compliance_document_delivery_history').upsert({
            document_id: documentId, delivery_kind: 'signed', recipient,
            sent_at: sentAt, file_name: signed.fileName, source_sha256: document.sha256,
            attachment_sha256: attachmentHash, attachment_storage_path: attachmentPath,
          }, { onConflict: 'document_id,attachment_sha256', ignoreDuplicates: true });
          if (history.error) throw Error('Unable to retain the signed quotation delivery receipt.');
        }
        return { status: 'sent' };
      }
      if (response.status === 'busy') return { status: 'pending', error: 'The company Gmail gateway is busy. The email remains queued.' };
      if (response.status === 'rejected') return { status: 'failed', error: 'The company Gmail gateway could not accept the email. Retry the delivery.' };
      return { status: 'uncertain', error: UNCERTAIN };
    })();
  } catch (cause) {
    result = started ? { status: 'uncertain', error: UNCERTAIN } : cause instanceof Error && cause.message === INVOICE_SIGNATURE_SPACE_ERROR
      ? { status: 'blocked', error: INVOICE_SIGNATURE_SPACE_ERROR + ' The approval email was not sent.' }
      : { status: 'failed', error: 'Unable to prepare the supplier approval email.' };
  }

  if (previousUncertain && result.status !== 'sent') result = { status: 'uncertain', error: UNCERTAIN };
  const saved = await db.from('compliance_document_delivery')
    .update({ status: result.status, recipient, sent_at: sentAt, error: result.error ?? null })
    .eq('document_id', documentId).eq('status', 'sending').eq('attempted_at', attemptedAt);
  if (saved.error) throw Error('Unable to record the compliance approval delivery result.');
  return result;
}

export async function retryQueuedComplianceMail() {
  const staleBefore = new Date(Date.now() - ATTEMPT_LEASE_MS).toISOString();
  const queue = await createAdminClient().from('compliance_document_delivery').select('document_id')
    .or('status.eq.pending,and(status.eq.sending,attempted_at.lte.' + staleBefore + ')')
    .order('created_at').order('document_id').limit(2);
  if (queue.error) throw Error('Unable to read the compliance approval delivery queue.');
  for (const { document_id } of queue.data) {
    try {
      await dispatchComplianceApprovalEmail(document_id);
    } catch {
      console.error('Queued compliance approval email needs review', { documentId: document_id });
    }
  }
}


export async function retryQueuedSupplierQuotations() {
  const staleBefore=new Date(Date.now()-ATTEMPT_LEASE_MS).toISOString();
  const queue=await createAdminClient().from('compliance_document_delivery')
    .select('document_id,compliance_cycle_documents!inner(kind,source,review_stage)')
    .in('compliance_cycle_documents.kind',['quotation','supplier_document']).eq('compliance_cycle_documents.source','supplier_email')
    .eq('compliance_cycle_documents.review_stage','approved')
    .or('status.eq.pending,and(status.eq.sending,attempted_at.lte.'+staleBefore+')')
    .order('created_at').order('document_id').limit(2);
  if(queue.error)throw Error('Unable to read supplier quotation delivery queue.');
  for(const {document_id} of queue.data)await dispatchComplianceApprovalEmail(document_id);
}

