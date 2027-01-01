import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { documentReviewerForStage } from './document-review-status';
import { signatureSchema, type Signature } from './purchase-orders/signature';
import { supplierQuotationReviewedPdf, validateSupplierQuotationReview } from './supplier-quotation-reviewed-pdf';
import { folders, supplierReviewLabel } from './supplier-mail/rules';
import type { createAdminClient } from './supabase/admin';

export type SupplierQuotationArtifactReview = {
  id: string;
  kind: string;
  supplier_review_folder?: string | null;
  source: string;
  sha256: string;
  file_name: string;
  review_stage: string;
  fikri_verified_by: string | null;
  fikri_verified_at: string | null;
  kevin_verified_by: string | null;
  kevin_verified_at: string | null;
  james_approved_by: string | null;
  james_approved_at: string | null;
  review_signatures: unknown;
};

type StorageClient = Pick<ReturnType<typeof createAdminClient>, 'storage'>;
export type SupplierQuotationReviewArtifact = {
  bytes: Uint8Array;
  sha256: string;
  storagePath: string;
  fileName: string;
  fingerprint: string;
  placement: 'mfe-original' | 'invoice-original' | 'approval-page';
};
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;
const MAX_BYTES = 12_000_000;
// Bump whenever the renderer or visible signature layout changes.
const ARTIFACT_VERSION = 'supplier-quotation-signatures-v2';
const BUCKET = 'compliance-documents';
const MISSING_SIGNATURE = 'The genuine quotation review signatures are missing or invalid.';

function hash(bytes: Uint8Array | string) {
  return createHash('sha256').update(bytes).digest('hex');
}
function validAt(value: string | null): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}
function artifactVersion(review: SupplierQuotationArtifactReview) {
  if (review.kind === 'invoice' || (review.kind === 'supplier_document' && review.supplier_review_folder === 'Invoice')) {
    return review.source === 'upload' ? 'uploaded-invoice-signatures-v2' : 'supplier-invoice-signatures-v2';
  }
  return review.source === 'upload' ? 'uploaded-document-signatures-v1' : review.kind === 'supplier_document' ? 'supplier-document-signatures-v1' : ARTIFACT_VERSION;
}
function snapshot(review: SupplierQuotationArtifactReview) {
  const upload = review.source === 'upload' && (review.kind === 'invoice' || review.kind === 'quotation');
  const supplier = review.source === 'supplier_email' && (review.kind === 'quotation' || (review.kind === 'supplier_document' && folders.some(f => f !== 'Quotation' && f === review.supplier_review_folder)));
  if (!UUID.test(review.id) || !HASH.test(review.sha256) || !(upload || supplier)
      || !['james', 'approved'].includes(review.review_stage)) throw Error('This supplier quotation has not been verified.');
  const signatures = review.review_signatures && typeof review.review_signatures === 'object' && !Array.isArray(review.review_signatures)
    ? review.review_signatures as Record<string, unknown> : {};
  const verifiers = (['fikri', 'kevin'] as const).filter(key => review[`${key}_verified_at`] !== null || review[`${key}_verified_by`] !== null);
  if (!verifiers.length || (!upload && verifiers.length !== 1)) throw Error(MISSING_SIGNATURE);
  const validVerifiers = verifiers.map(key => {
    const at = review[`${key}_verified_at`], userId = review[`${key}_verified_by`];
    const verifierSignature = signatureSchema.safeParse(signatures[key]);
    if (userId !== documentReviewerForStage[key].id || !validAt(at) || !verifierSignature.success) throw Error(MISSING_SIGNATURE);
    return {key,name:documentReviewerForStage[key].name,at,signature:verifierSignature.data};
  });
  const [verifier, additionalVerifier] = validVerifiers.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  let approver: { key: 'james'; name: string; at: string; signature: Signature } | null = null;
  if (review.review_stage === 'approved') {
    const approvedSignature = signatureSchema.safeParse(signatures.james);
    if (review.james_approved_by !== documentReviewerForStage.james.id || !validAt(review.james_approved_at)
        || Date.parse(review.james_approved_at) < Math.max(Date.parse(verifier.at), additionalVerifier ? Date.parse(additionalVerifier.at) : 0) || !approvedSignature.success) throw Error(MISSING_SIGNATURE);
    approver = { key: 'james', name: documentReviewerForStage.james.name, at: review.james_approved_at, signature: approvedSignature.data };
  } else if (review.james_approved_at !== null || review.james_approved_by !== null || signatures.james !== undefined) {
    throw Error('The quotation approval state is inconsistent.');
  }
  const signed = { verifier, ...(additionalVerifier ? {additionalVerifier} : {}), approver };
  validateSupplierQuotationReview(signed);
  return signed;
}

export function supplierQuotationArtifactFingerprint(review: SupplierQuotationArtifactReview) {
  const signed = snapshot(review);
  // Only validated fields are serialized, in a fixed order. Extra properties or
  // JSONB key ordering cannot change the document used by a safe delivery retry.
  const canonicalSignature = (signature: Signature) => ({ strokes: signature.strokes, imageDataUrl: signature.imageDataUrl ?? null });
  return hash(JSON.stringify({
    version: artifactVersion(review), ...(review.source === 'upload' ? {kind:review.kind} : {}), ...(review.kind === 'supplier_document' ? { folder: review.supplier_review_folder } : {}), id: review.id, sourceSha256: review.sha256, stage: review.review_stage,
    verifier: { key: signed.verifier.key, userId: review[`${signed.verifier.key}_verified_by`], at: signed.verifier.at, signature: canonicalSignature(signed.verifier.signature) },
    ...(signed.additionalVerifier ? {additionalVerifier:{key:signed.additionalVerifier.key,userId:review[`${signed.additionalVerifier.key}_verified_by`],at:signed.additionalVerifier.at,signature:canonicalSignature(signed.additionalVerifier.signature)}} : {}),
    approver: signed.approver && { userId: review.james_approved_by, at: signed.approver.at, signature: canonicalSignature(signed.approver.signature) },
  }));
}

function fileName(review: SupplierQuotationArtifactReview) {
  const base = review.file_name.replace(/[\r\n\\/\u0000-\u001f\u007f]/g, '_').replace(/\.pdf$/i, '').slice(0, 150);
  return (base || (review.kind === 'quotation' ? 'Supplier-quotation' : 'Supplier-document')) + (review.review_stage === 'approved' ? '-Verified-Approved.pdf' : '-Verified.pdf');
}
function missingObject(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const e = error as { status?: unknown; statusCode?: unknown; code?: unknown; error?: unknown; message?: unknown };
  return String(e.statusCode ?? e.status) === '404' || e.code === 'NoSuchKey' || e.code === 'not_found' || e.error === 'not_found'
    || (String(e.statusCode ?? e.status) === '400' && e.message === 'Object not found');
}
async function validateArtifact(bytes: Uint8Array, fingerprint: string, version: string, originalPageCount: number) {
  if (bytes.length > MAX_BYTES || !Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')) throw Error('The signed quotation PDF is invalid or too large.');
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const marker = `${version}:${fingerprint}:`;
  const subject = pdf.getSubject() ?? '';
  const placement = subject.startsWith(marker) ? subject.slice(marker.length) : '';
  const invoice = version === 'uploaded-invoice-signatures-v2' || version === 'supplier-invoice-signatures-v2';
  if (pdf.getPageCount() < 1 || (invoice ? placement !== 'invoice-original' || pdf.getPageCount() !== originalPageCount
    : !['mfe-original', 'approval-page'].includes(placement))) throw Error('The saved signed quotation does not match this review.');
  return placement as SupplierQuotationReviewArtifact['placement'];
}

/** Creates or reads an immutable private derivative. Never changes original PDFs or reviews. */
export async function ensureSupplierQuotationReviewArtifact(db: StorageClient, review: SupplierQuotationArtifactReview, originalBytes: Uint8Array): Promise<SupplierQuotationReviewArtifact> {
  const signed = snapshot(review), fingerprint = supplierQuotationArtifactFingerprint(review), version = artifactVersion(review);
  if (originalBytes.length > MAX_BYTES || hash(originalBytes) !== review.sha256 || !Buffer.from(originalBytes.subarray(0, 1024)).includes('%PDF-')) {
    throw Error('The original quotation PDF could not be verified.');
  }
  const originalPageCount = (await PDFDocument.load(originalBytes,{updateMetadata:false})).getPageCount();
  const storagePath = `${review.source === 'upload' ? 'uploaded-reviews' : review.kind === 'quotation' ? 'supplier-quotations' : 'supplier-documents'}/${review.id}/${fingerprint}.pdf`;
  const bucket = db.storage.from(BUCKET);
  const result = (bytes: Uint8Array, placement: SupplierQuotationReviewArtifact['placement']) => ({
    bytes, sha256: hash(bytes), storagePath, fileName: fileName(review), fingerprint, placement,
  });
  const cached = await bucket.download(storagePath);
  if (cached.data && !cached.error) {
    const bytes = new Uint8Array(await cached.data.arrayBuffer());
    return result(bytes, await validateArtifact(bytes, fingerprint, version, originalPageCount));
  }
  if (!missingObject(cached.error)) throw Error('Unable to check the saved signed quotation PDF.');

  const label = review.kind === 'invoice' ? 'invoice' : review.kind === 'quotation' ? 'quotation' : supplierReviewLabel(review.supplier_review_folder);
  const rendered = review.source === 'upload' ? await supplierQuotationReviewedPdf(originalBytes,signed,label,true) : await supplierQuotationReviewedPdf(originalBytes,signed,label);
  const pdf = await PDFDocument.load(rendered.bytes, { updateMetadata: false });
  pdf.setSubject(`${version}:${fingerprint}:${rendered.placement}`);
  const bytes = await pdf.save();
  await validateArtifact(bytes, fingerprint, version, originalPageCount);
  const uploaded = await bucket.upload(storagePath, bytes, { contentType: 'application/pdf', upsert: false, cacheControl: '0' });
  if (!uploaded.error) return result(bytes, rendered.placement);
  // A concurrent preview/send may have created this exact immutable review.
  // Use the winning saved bytes; never send a newly generated alternative.
  const winner = await bucket.download(storagePath);
  if (winner.error || !winner.data) throw Error('Unable to save the signed quotation PDF.');
  const saved = new Uint8Array(await winner.data.arrayBuffer());
  return result(saved, await validateArtifact(saved, fingerprint, version, originalPageCount));
}

