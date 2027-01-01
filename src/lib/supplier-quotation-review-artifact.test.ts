// @vitest-environment node
import { createHash } from 'node:crypto';
import { PDFDocument, rgb } from 'pdf-lib';
import { beforeEach, expect, it, vi } from 'vitest';
import { documentReviewerForStage } from './document-review-status';

const mocks = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock('./supplier-quotation-reviewed-pdf', async importOriginal => ({
  ...await importOriginal<typeof import('./supplier-quotation-reviewed-pdf')>(),
  supplierQuotationReviewedPdf: mocks.render,
}));
import { ensureSupplierQuotationReviewArtifact, supplierQuotationArtifactFingerprint, type SupplierQuotationArtifactReview } from './supplier-quotation-review-artifact';

const signature = { strokes: [[[0.1, 0.2], [0.7, 0.8]]] };
let original: Uint8Array;
let review: SupplierQuotationArtifactReview;
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function storage() {
  const objects = new Map<string, Uint8Array>();
  const download = vi.fn(async (path: string) => objects.has(path)
    ? { data: new Blob([Uint8Array.from(objects.get(path)!)]), error: null }
    : { data: null, error: { statusCode: '404' } });
  const upload = vi.fn(async (path: string, bytes: Uint8Array) => { objects.set(path, Uint8Array.from(bytes)); return { error: null }; });
  const from = vi.fn(() => ({ download, upload }));
  const db = { storage: { from } } as unknown as Parameters<typeof ensureSupplierQuotationReviewArtifact>[0];
  return { db, objects, download, upload, from };
}
beforeEach(async () => {
  vi.resetAllMocks();
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  page.drawText('Original supplier quotation. Total RM 4320.00', { x: 30, y: 700, size: 12 });
  pdf.setCreationDate(new Date('2026-01-01T00:00:00Z'));
  original = await pdf.save();
  review = {
    id: '11111111-1111-4111-8111-111111111111', kind: 'quotation', source: 'supplier_email',
    sha256: hash(original), file_name: 'Quote R1.pdf', review_stage: 'approved',
    fikri_verified_by: null, fikri_verified_at: null,
    kevin_verified_by: documentReviewerForStage.kevin.id, kevin_verified_at: '2026-11-30T08:00:00Z',
    james_approved_by: documentReviewerForStage.james.id, james_approved_at: '2026-12-01T07:53:05Z',
    review_signatures: { kevin: signature, james: signature },
  };
  mocks.render.mockImplementation(async (bytes: Uint8Array, _review, label) => {
    const p = await PDFDocument.load(bytes, { updateMetadata: false });
    p.getPage(0).drawLine({ start: { x: 240, y: 100 }, end: { x: 280, y: 130 }, color: rgb(0, 0, 0), thickness: 2 });
    return { bytes: await p.save(), placement: label === 'invoice' ? 'invoice-original' : 'mfe-original' };
  });
});

it('caches one private derivative and reuses its exact signed bytes across preview/send retries', async () => {
  const s = storage(), sourceHash = hash(original);
  const first = await ensureSupplierQuotationReviewArtifact(s.db, review, original);
  const second = await ensureSupplierQuotationReviewArtifact(s.db, review, original);
  expect(mocks.render).toHaveBeenCalledOnce();
  expect(s.upload).toHaveBeenCalledOnce();
  expect(s.from).toHaveBeenCalledWith('compliance-documents');
  expect(s.upload.mock.calls[0]).toEqual([first.storagePath, expect.any(Uint8Array), { contentType: 'application/pdf', upsert: false, cacheControl: '0' }]);
  expect(first.storagePath).toBe(`supplier-quotations/${review.id}/${first.fingerprint}.pdf`);
  expect(first.fileName).toBe('Quote R1-Verified-Approved.pdf');
  expect(first.sha256).not.toBe(review.sha256);
  expect(second.sha256).toBe(first.sha256);
  expect(second.bytes).toEqual(first.bytes);
  expect(hash(original)).toBe(sourceHash);
  expect((await PDFDocument.load(second.bytes)).getPageCount()).toBe(1);
});

it('binds source, real decision timestamps and actual verifier snapshots into the cache identity', () => {
  const first = supplierQuotationArtifactFingerprint(review);
  expect(supplierQuotationArtifactFingerprint({ ...review, sha256: 'a'.repeat(64) })).not.toBe(first);
  expect(supplierQuotationArtifactFingerprint({ ...review, james_approved_at: '2026-12-01T07:54:05Z' })).not.toBe(first);
  expect(supplierQuotationArtifactFingerprint({ ...review, review_signatures: { kevin: { strokes: [[[0.2, 0.1], [0.6, 0.7]]] }, james: signature } })).not.toBe(first);
  expect(supplierQuotationArtifactFingerprint({ ...review,
    kevin_verified_at: null, kevin_verified_by: null,
    fikri_verified_at: review.kevin_verified_at, fikri_verified_by: documentReviewerForStage.fikri.id,
    review_signatures: { fikri: signature, james: signature },
  })).not.toBe(first);
  expect(supplierQuotationArtifactFingerprint({ ...review, review_signatures: {
    james: { unused: true, ...signature }, kevin: { unused: 'ignored', ...signature },
  } })).toBe(first);
});

it.each([
  { review_signatures: {} },
  { review_signatures: { kevin: signature } },
  { review_signatures: { kevin: { strokes: [[[0.1, 0.1], [0.1, 0.1]]] }, james: signature } },
  { kevin_verified_by: documentReviewerForStage.fikri.id },
  { james_approved_by: documentReviewerForStage.kevin.id },
  { james_approved_at: '2026-11-29T08:00:00Z' },
  { fikri_verified_at: '2026-11-29T08:00:00Z', fikri_verified_by: documentReviewerForStage.fikri.id },
  { review_stage: 'verification' },
  { kind: 'invoice' },
  { source: 'unsupported' },
])('rejects unsigned, inconsistent or unrelated reviews before touching storage', async change => {
  const s = storage();
  await expect(ensureSupplierQuotationReviewArtifact(s.db, { ...review, ...change }, original)).rejects.toThrow();
  expect(s.from).not.toHaveBeenCalled();
  expect(mocks.render).not.toHaveBeenCalled();
});

it('rejects a source hash mismatch before reading or generating a derivative', async () => {
  const s = storage();
  await expect(ensureSupplierQuotationReviewArtifact(s.db, review, new Uint8Array([...original, 32]))).rejects.toThrow('original quotation');
  expect(s.download).not.toHaveBeenCalled();
  expect(mocks.render).not.toHaveBeenCalled();
});

it('does not regenerate or accept a cached PDF whose fingerprint marker differs', async () => {
  const s = storage(), path = `supplier-quotations/${review.id}/${supplierQuotationArtifactFingerprint(review)}.pdf`;
  s.objects.set(path, original);
  await expect(ensureSupplierQuotationReviewArtifact(s.db, review, original)).rejects.toThrow('does not match this review');
  expect(mocks.render).not.toHaveBeenCalled();
  expect(s.upload).not.toHaveBeenCalled();
});

it('fails closed on cache access errors rather than generating a potentially different retry attachment', async () => {
  const s = storage();
  s.download.mockResolvedValueOnce({ data: null, error: { statusCode: '503' } });
  await expect(ensureSupplierQuotationReviewArtifact(s.db, review, original)).rejects.toThrow('Unable to check');
  expect(mocks.render).not.toHaveBeenCalled();
});

it('takes the immutable winning bytes after another worker creates the same review concurrently', async () => {
  const s = storage(), fingerprint = supplierQuotationArtifactFingerprint(review);
  const winner = await PDFDocument.load(original, { updateMetadata: false });
  winner.setSubject(`supplier-quotation-signatures-v2:${fingerprint}:approval-page`);
  const winningBytes = await winner.save();
  s.upload.mockImplementationOnce(async path => { s.objects.set(path, winningBytes); return { error: { statusCode: '409' } } as never; });
  const artifact = await ensureSupplierQuotationReviewArtifact(s.db, review, original);
  expect(artifact.bytes).toEqual(winningBytes);
  expect(artifact.sha256).toBe(hash(winningBytes));
  expect(artifact.placement).toBe('approval-page');
  expect(s.download).toHaveBeenCalledTimes(2);
});

it('renders a verified-only preview without inventing James approval or reusing the approved artifact', async () => {
  const s = storage(), pending = { ...review, review_stage: 'james', james_approved_by: null, james_approved_at: null, review_signatures: { kevin: signature } };
  const artifact = await ensureSupplierQuotationReviewArtifact(s.db, pending, original);
  expect(artifact.fileName).toBe('Quote R1-Verified.pdf');
  expect(artifact.fingerprint).not.toBe(supplierQuotationArtifactFingerprint(review));
  expect(mocks.render.mock.calls[0][1].approver).toBeNull();
  expect(mocks.render.mock.calls[0][1].verifier).toMatchObject({ key: 'kevin', at: review.kevin_verified_at, signature });
});

it('creates a v2 derivative while retaining the immutable v1 artifact and original review facts', async () => {
  const s = storage(), snapshot = structuredClone(review);
  const canonical = { strokes: signature.strokes, imageDataUrl: null };
  const legacyFingerprint = createHash('sha256').update(JSON.stringify({
    version: 'supplier-quotation-signatures-v1', id: review.id, sourceSha256: review.sha256, stage: review.review_stage,
    verifier: { key: 'kevin', userId: review.kevin_verified_by, at: review.kevin_verified_at, signature: canonical },
    approver: { userId: review.james_approved_by, at: review.james_approved_at, signature: canonical },
  })).digest('hex');
  const legacy = await PDFDocument.load(original, { updateMetadata: false });
  legacy.setSubject(`supplier-quotation-signatures-v1:${legacyFingerprint}:mfe-original`);
  const legacyBytes = await legacy.save(), legacyPath = `supplier-quotations/${review.id}/${legacyFingerprint}.pdf`;
  s.objects.set(legacyPath, legacyBytes);
  const artifact = await ensureSupplierQuotationReviewArtifact(s.db, review, original);
  expect(artifact.fingerprint).not.toBe(legacyFingerprint);
  expect((await PDFDocument.load(artifact.bytes)).getSubject()).toBe(`supplier-quotation-signatures-v2:${artifact.fingerprint}:mfe-original`);
  expect(s.objects.get(legacyPath)).toEqual(legacyBytes);
  expect(s.objects.size).toBe(2);
  expect(review).toEqual(snapshot);
  expect(mocks.render).toHaveBeenCalledOnce();
  expect(s.download).toHaveBeenCalledWith(artifact.storagePath);
  expect(s.download).not.toHaveBeenCalledWith(legacyPath);
});

it('rejects a stale v1 marker misplaced at the v2 path instead of silently showing the old small signatures', async () => {
  const s = storage(), fingerprint = supplierQuotationArtifactFingerprint(review);
  const stale = await PDFDocument.load(original, { updateMetadata: false });
  stale.setSubject(`supplier-quotation-signatures-v1:${fingerprint}:mfe-original`);
  s.objects.set(`supplier-quotations/${review.id}/${fingerprint}.pdf`, await stale.save());
  await expect(ensureSupplierQuotationReviewArtifact(s.db, review, original)).rejects.toThrow('does not match this review');
  expect(mocks.render).not.toHaveBeenCalled(); expect(s.upload).not.toHaveBeenCalled();
});

it('separates the standalone invoice fingerprint and immutable PDF from quotation artifacts',async()=>{
 const invoice={...review,kind:'supplier_document',supplier_review_folder:'Invoice'};
 expect(supplierQuotationArtifactFingerprint(invoice)).not.toBe(supplierQuotationArtifactFingerprint(review));
 const s=storage();
 const first=await ensureSupplierQuotationReviewArtifact(s.db,invoice,original);
 const second=await ensureSupplierQuotationReviewArtifact(s.db,invoice,original);
 expect(first.storagePath).toContain('supplier-documents/');
 expect(second.sha256).toBe(first.sha256);
 expect(mocks.render.mock.calls[0][2]).toBe('invoice');
 expect(()=>supplierQuotationArtifactFingerprint({...invoice,supplier_review_folder:null})).toThrow();
});


it('preserves both genuine historical upload verifiers and James, with a distinct immutable artifact', async () => {
  const s = storage();
  const uploaded = { ...review, source:'upload', kind:'invoice', fikri_verified_at:'2026-11-29T08:00:00Z', fikri_verified_by:documentReviewerForStage.fikri.id, review_signatures:{fikri:signature,kevin:signature,james:signature} };
  const artifact = await ensureSupplierQuotationReviewArtifact(s.db, uploaded, original);
  expect(artifact.storagePath).toMatch(/^uploaded-reviews\//);
  expect(mocks.render.mock.calls[0][1]).toMatchObject({verifier:{key:'fikri'},additionalVerifier:{key:'kevin'},approver:{key:'james'}});
  expect(mocks.render.mock.calls[0].slice(2)).toEqual(['invoice',true]);
  expect(()=>supplierQuotationArtifactFingerprint({...uploaded,review_signatures:{kevin:signature,james:signature}})).toThrow();
});

it('rejects even a correctly labelled invoice derivative with an extra page', async()=>{
 const invoice={...review,kind:'supplier_document',supplier_review_folder:'Invoice'};
 const s=storage();
 mocks.render.mockImplementationOnce(async (bytes:Uint8Array)=>{
  const p=await PDFDocument.load(bytes);p.addPage();
  return {bytes:await p.save(),placement:'invoice-original'};
 });
 await expect(ensureSupplierQuotationReviewArtifact(s.db,invoice,original)).rejects.toThrow('does not match this review');
 expect(s.upload).not.toHaveBeenCalled();
});
