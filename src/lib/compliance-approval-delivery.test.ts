// @vitest-environment node
import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { BILLING_MAIL_FROM, BILLING_MAIL_TO } from './billing-mail-settings';
import { documentReviewers } from './document-review-status';

const mocks = vi.hoisted(() => ({ db: vi.fn(), gateway: vi.fn(), artifact: vi.fn() }));
vi.mock('./supabase/admin', () => ({ createAdminClient: mocks.db }));
vi.mock('./billing-mail', () => ({ gmailGateway: mocks.gateway }));
vi.mock('./supplier-quotation-review-artifact', async importOriginal => ({
  ...await importOriginal<typeof import('./supplier-quotation-review-artifact')>(),
  ensureSupplierQuotationReviewArtifact: mocks.artifact,
}));
import { dispatchComplianceApprovalEmail, retryQueuedComplianceMail, retryQueuedSupplierQuotations } from './compliance-approval-delivery';

const documentId = '11111111-1111-4111-8111-111111111111';
const recipient = 'accounts@supplier.example.com';
const pdf = Buffer.from('%PDF-1.7 unmodified supplier document');
const hash = createHash('sha256').update(pdf).digest('hex');
const senderRule = { supplier_id: 'supplier', rule: recipient };
const record = { supplier_key: 'supplier', contact_email: recipient };
const archived = { company: 'supplier', storage_path: 'supplier/original.pdf', content_hash: hash };
const message = { company: 'supplier', sender: 'Supplier <' + recipient + '>' };
const signature = { strokes: [[[0.1, 0.2], [0.5, 0.8]]] };
const approval = {
  id: documentId, cycle_id: 'cycle', kind: 'invoice', source: 'supplier_email',
  source_message_id: 'supplier-message', supplier_document_id: 'supplier-document',
  storage_path: archived.storage_path, size_bytes: pdf.length, sha256: hash, file_name: 'Original.pdf',
  review_stage: 'approved', fikri_verified_at: null, fikri_verified_by: null,
  kevin_verified_at:'2026-11-10T08:00:00Z', kevin_verified_by:documentReviewers[1].id,
  james_approved_at:'2026-11-11T08:00:00Z', james_approved_by:documentReviewers[2].id,
  review_signatures:{kevin:signature,james:signature},
};
const signedPdf = Buffer.from('%PDF-1.7 signed supplier quotation');
const signedHash = createHash('sha256').update(signedPdf).digest('hex');
const signedPath = 'supplier-quotations/' + documentId + '/review-fingerprint.pdf';
const quotation = {
  ...approval, kind: 'quotation', cycle_id: null, review_stage: 'approved',
  fikri_verified_at: null, fikri_verified_by: null,
  kevin_verified_at: '2026-11-10T08:00:00Z', kevin_verified_by: documentReviewers[1].id,
  james_approved_at: '2026-11-11T08:00:00Z', james_approved_by: documentReviewers[2].id,
  review_signatures: { kevin: signature, james: signature },
};
const event = { document_id: documentId, recipient: null, status: 'pending', attempted_at: null };
const capabilities = {
  ok: true, sender: BILLING_MAIL_FROM, invoiceCc: BILLING_MAIL_TO,
  capabilities: ['compliancePdf', 'invoiceCc', 'idempotency'],
};

const financeCapabilities = {ok:true,sender:BILLING_MAIL_FROM,capabilities:['financePdf','customerInvoicePdf','idempotency']};

type Query = { table: string; filters: unknown[][]; write?: unknown };
type DatabaseOptions = {
  approval?: Record<string, unknown> | null;
  event?: Record<string, unknown>;
  record?: Record<string, unknown>;
  message?: Record<string, unknown>;
  attachment?: Buffer;
  skipClaim?: boolean;
  queued?: string[];
  historyError?: boolean;
  originalHistory?: boolean;
  historyReadError?: boolean;
  missingAttachment?: boolean;
};
function database(options: DatabaseOptions = {}) {
  const queries: Query[] = [];
  const data = (call: Query) => {
    switch (call.table) {
      case 'compliance_cycle_documents': return options.approval === undefined ? approval : options.approval;
      case 'compliance_document_delivery_history': return call.write || options.originalHistory ? { document_id: documentId } : null;
      case 'compliance_document_delivery':
        if (call.filters.some(([name]) => name === 'or')) {
          return (options.queued ?? []).map(document_id => ({ document_id }));
        }
        return call.write ? (options.skipClaim ? null : { document_id: documentId }) : (options.event ?? event);
      case 'compliance_cycles': return { record_id: 'record' };
      case 'compliance_records': return options.record ?? record;
      case 'supplier_mail_attachments': return options.missingAttachment ? null : {document_id: 'supplier-document'};
      case 'supplier_mail_documents': return archived;
      case 'supplier_emails': return options.message ?? message;
      case 'supplier_mail_sender_rules': return [senderRule];
      default: throw Error('Unexpected query ' + call.table);
    }
  };
  const download = vi.fn(async () => ({ data: new Blob([Uint8Array.from(options.attachment ?? pdf)]), error: null }));
  const storage = vi.fn(() => ({ download }));
  mocks.db.mockReturnValue({
    storage: { from: storage },
    from(table: string) {
      const call: Query = { table, filters: [] };
      queries.push(call);
      const result = async () => ({ data: data(call), error: call.table === 'compliance_document_delivery_history' && (call.write ? options.historyError : options.historyReadError) ? { message: 'history unavailable' } : null });
      const q: Record<string, unknown> = {
        select: () => q,
        update: (value: unknown) => { call.write = value; return q; },
        upsert: (value: unknown) => { call.write = value; return q; },
        single: result,
        maybeSingle: result,
        then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => result().then(resolve, reject),
      };
      for (const name of ['eq', 'in', 'is', 'or', 'order', 'limit']) q[name] = (...args: unknown[]) => { call.filters.push([name, ...args]); return q; };
      return q;
    },
  });
  return { queries, download, storage };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.artifact.mockResolvedValue({ bytes: signedPdf, sha256: signedHash, storagePath: signedPath, fileName: 'Original-Verified-Approved.pdf', fingerprint: 'review-fingerprint', placement: 'approval-page' });
  mocks.gateway.mockImplementation(async request => request.action === 'compliance-capabilities' ? capabilities : request.action === 'finance-capabilities' ? financeCapabilities : {
    ok: true, status: 'sent', sender: request.from, key: request.key, kind: request.kind, to: request.to,
    cc: request.cc, sha256: request.sha256, sentAt: '2026-11-12T08:00:00Z',
  });
});

it('requires the James approval row before delivery and makes no gateway call for review-only documents', async () => {
  const { queries } = database({ approval: null });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'blocked' });
  expect(queries[0].filters).toEqual(expect.arrayContaining([
    ['eq', 'review_stage', 'approved'], ['eq', 'james_approved_by', documentReviewers[2].id], ['in', 'kind', ['quotation', 'invoice','supplier_document']],
  ]));
  expect(mocks.gateway).not.toHaveBeenCalled();
});

it('emails the genuinely signed linked invoice PDF only to Joey', async () => {
  const { queries, download, storage } = database();
  expect(await dispatchComplianceApprovalEmail(documentId)).toEqual({ status: 'sent' });
  expect(storage).toHaveBeenCalledWith('supplier-mail');
  expect(download).toHaveBeenCalledWith(archived.storage_path);
  expect(mocks.gateway.mock.calls[1][0]).toMatchObject({
    action: 'finance-send', from: BILLING_MAIL_FROM, to: BILLING_MAIL_TO,
    sha256: signedHash, pdfBase64: signedPdf.toString('base64'),
  });
  expect(mocks.gateway.mock.calls[1][0]).not.toHaveProperty('cc');
  expect(queries.at(-1)?.write).toMatchObject({ status: 'sent', recipient:BILLING_MAIL_TO, sent_at: '2026-11-12T08:00:00Z' });
});

it('sends an uploaded quotation only to the explicitly configured verified contact', async () => {
  const manual = { ...approval, source: 'upload', kind: 'quotation', supplier_document_id: null, source_message_id: null };
  const { storage } = database({ approval: manual });
  expect(await dispatchComplianceApprovalEmail(documentId)).toEqual({ status: 'sent' });
  expect(storage).toHaveBeenCalledWith('compliance-documents');
  expect(mocks.gateway.mock.calls[1][0]).toMatchObject({ kind: 'quotation', to: recipient, cc: [] });

  mocks.gateway.mockClear();
  database({ approval: manual, record: { ...record, contact_email: 'unknown@supplier.example.com' } });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'blocked' });
  expect(mocks.gateway).not.toHaveBeenCalled();
});

it('blocks different companies, a changed pinned destination, and an invalid original PDF', async () => {
  database({ message: { ...message, company: 'another-supplier' } });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'blocked' });
  database({ event: { ...event, recipient: 'different@example.com' } });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'blocked' });
  expect(mocks.gateway).not.toHaveBeenCalled();
  database({ attachment: Buffer.from('%PDF-1.7 different content') });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'failed' });
  expect(mocks.gateway).toHaveBeenCalledOnce();
});

it('does not send without confirmed finance PDF support or when the delivery is already claimed', async () => {
  const { queries } = database();
  mocks.gateway.mockResolvedValueOnce({ ...financeCapabilities, capabilities: ['idempotency'] });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'pending' });
  expect(queries.at(-1)?.write).toMatchObject({ status: 'pending', sent_at: null });
  expect(mocks.gateway).toHaveBeenCalledOnce();
  mocks.gateway.mockClear();
  database({ skipClaim: true });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'sending' });
  expect(mocks.gateway).not.toHaveBeenCalled();
});

it('automatically retries a queued approval after the noreply gateway becomes available', async () => {
  const waiting = database();
  mocks.gateway.mockRejectedValueOnce(Error('gateway unreachable'));
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({
    status: 'pending', error: expect.stringContaining('Delivery will retry automatically'),
  });
  expect(waiting.queries.at(-1)?.write).toMatchObject({ status: 'pending', sent_at: null });
  expect(mocks.gateway.mock.calls.map(([request]) => request.action)).toEqual(['finance-capabilities']);

  const ready = database({ queued: [documentId] });
  await retryQueuedComplianceMail();
  expect(ready.queries[0].filters).toContainEqual(['or', expect.stringContaining('status.eq.pending')]);
  expect(mocks.gateway.mock.calls.map(([request]) => request.action)).toEqual([
    'finance-capabilities', 'finance-capabilities', 'finance-send',
  ]);
  expect(ready.queries.at(-1)?.write).toMatchObject({ status: 'sent', recipient:BILLING_MAIL_TO });
});

it('keeps a busy gateway in the queue and blocks oversized PDF downloads', async () => {
  const { download } = database({ approval: { ...approval, size_bytes: 12_000_001 } });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'blocked' });
  expect(download).not.toHaveBeenCalled();
  expect(mocks.gateway).not.toHaveBeenCalled();
  const { queries } = database();
  mocks.gateway.mockResolvedValueOnce(financeCapabilities).mockResolvedValueOnce({ status: 'busy' });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'pending' });
  expect(queries.at(-1)?.write).toMatchObject({ status: 'pending', sent_at: null });
});

it('retains the same gateway key across an interrupted invoice request and retry', async () => {
  const { queries } = database();
  mocks.gateway.mockResolvedValueOnce(financeCapabilities).mockRejectedValueOnce(Error('connection interrupted'));
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'uncertain' });
  expect(queries.at(-1)?.write).toMatchObject({ status: 'uncertain', sent_at: null, recipient:BILLING_MAIL_TO });
  const firstKey = mocks.gateway.mock.calls[1][0].key;
  database({ event:{...event,status:'uncertain',recipient:BILLING_MAIL_TO,attachment_sha256:signedHash,attachment_storage_path:signedPath} });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'sent' });
  expect(mocks.gateway.mock.calls[3][0].key).toBe(firstKey);
});


it('sends a standalone supplier quotation to its bound original sender without a service cycle or invoice CC',async()=>{
 const {queries}=database({approval:quotation});
 expect(await dispatchComplianceApprovalEmail(documentId)).toEqual({status:'sent'});
 expect(queries.some(q=>q.table==='compliance_cycles'||q.table==='compliance_records')).toBe(false);
 expect(mocks.gateway.mock.calls[1][0]).toMatchObject({kind:'quotation',to:recipient,cc:[],sha256:signedHash});
});
it('blocks standalone uploads instead of selecting an unrelated supplier recipient',async()=>{
 database({approval:{...approval,kind:'quotation',cycle_id:null,source:'upload',supplier_document_id:null}});
 expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({status:'blocked'});
 expect(mocks.gateway).not.toHaveBeenCalled();
});


it('limits automatic quotation retries to approved supplier email quotations',async()=>{
 const {queries}=database({approval:quotation,queued:[documentId]});
 await retryQueuedSupplierQuotations();
 const queue=queries.find(q=>q.filters.some(f=>f[0]==='or'))!;
 expect(queue.filters).toEqual(expect.arrayContaining([
 ['in','compliance_cycle_documents.kind',['quotation','supplier_document']],['eq','compliance_cycle_documents.source','supplier_email'],
 ['eq','compliance_cycle_documents.review_stage','approved'],['limit',2],
 ]));
 expect(mocks.gateway.mock.calls[1][0]).toMatchObject({kind:'quotation',cc:[]});
});

it.each([
  [{ ...capabilities, capabilities: ['cc', 'htmlAttachment', 'idempotency'] }, 'does not support approved supplier quotation PDF emails yet'],
  [{ ...capabilities, sender: 'other-sender@example.com' }, 'wrong sender'],
  [{ ok: false, status: 'rejected', detail: 'DO-NOT-EXPOSE-CONNECTION-SECRET' }, 'rejected its connection check'],
  [{ ...capabilities, ok: false }, 'did not confirm its sender and authorization'],
])('keeps an approved quotation queued with an actionable sanitized readiness reason', async (response, reason) => {
  const { queries, download } = database({ approval: quotation });
  mocks.gateway.mockResolvedValueOnce(response);
  const result = await dispatchComplianceApprovalEmail(documentId);
  expect(result).toMatchObject({ status: 'pending', error: expect.stringContaining(reason) });
  expect(result.error).not.toContain('DO-NOT-EXPOSE-CONNECTION-SECRET');
  expect(result.error).not.toContain('other-sender@example.com');
  expect(mocks.gateway.mock.calls.map(([request]) => request.action)).toEqual(['compliance-capabilities']);
  expect(download).not.toHaveBeenCalled();
  expect(queries.at(-1)?.write).toMatchObject({ status: 'pending', error: result.error, sent_at: null });
});

it.each([
  ['missing_configuration', 'not configured'],
  ['gateway_timeout', 'timed out'],
  ['gateway_unreachable', 'could not reach'],
  ['gateway_http_error', 'HTTP error'],
  ['invalid_gateway_response', 'invalid response'],
  ['unknown-code', 'Unable to check'],
  ['__proto__', 'Unable to check'],
])('safely exposes the %s readiness failure without echoing raw exceptions', async (code, reason) => {
  const { queries } = database({ approval: quotation });
  mocks.gateway.mockRejectedValueOnce(Object.assign(new Error('secret=DO-NOT-EXPOSE; https://private-gateway.example/exec'), { code }));
  const result = await dispatchComplianceApprovalEmail(documentId);
  expect(result).toMatchObject({ status: 'pending', error: expect.stringContaining(reason) });
  expect(result.error).toContain('Delivery will retry automatically');
  expect(result.error).not.toContain('DO-NOT-EXPOSE');
  expect(result.error).not.toContain('private-gateway.example');
  expect(queries.at(-1)?.write).toMatchObject({ status: 'pending', sent_at: null });
  expect(mocks.gateway.mock.calls.map(([request]) => request.action)).toEqual(['compliance-capabilities']);
});

it.each(['sent', 'sending'])('does not make a second send when a %s delivery is retried during its active lease', async status => {
  const { queries, download } = database({ event: { ...event, status, attempted_at: new Date().toISOString() } });
  expect(await dispatchComplianceApprovalEmail(documentId)).toEqual({ status });
  expect(mocks.gateway).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
  expect(queries.every(query => query.write === undefined)).toBe(true);
});

it.each(['uncertain', 'sending'])('preserves a previous %s send attempt when a subsequent readiness check fails', async status => {
  const { queries, download } = database({ approval:quotation,event: { ...event, status, recipient, attempted_at: '2026-01-01T00:00:00Z' } });
  mocks.gateway.mockResolvedValueOnce({ ok: false, capabilities: ['billing'] });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'uncertain' });
  expect(queries.at(-1)?.write).toMatchObject({ status: 'uncertain', recipient, sent_at: null });
  expect(download).not.toHaveBeenCalled();
  expect(mocks.gateway.mock.calls.map(([request]) => request.action)).toEqual(['compliance-capabilities']);
});

it('sends the actual signed quotation bytes and pins their immutable hash/path before Gmail', async () => {
  const { queries } = database({ approval: quotation });
  expect(await dispatchComplianceApprovalEmail(documentId)).toEqual({ status: 'sent' });
  const request = mocks.gateway.mock.calls[1][0];
  expect(request).toMatchObject({
    pdfBase64: signedPdf.toString('base64'), sha256: signedHash,
    fileName: 'Original-Verified-Approved.pdf', cc: [], subject: 'Approved supplier quotation | KLG Campus Residence',
  });
  expect(request.text).toContain('genuine review signatures');
  expect(request.text).not.toContain('The original PDF is attached');
  expect(request.key).toBe('compliance_' + createHash('sha256').update(['quotation', recipient, signedHash].join('\n')).digest('hex'));
  expect(request.key).not.toBe('compliance_' + createHash('sha256').update(['quotation', recipient, hash].join('\n')).digest('hex'));
  const pinned = queries.find(q => q.write && 'attachment_sha256' in (q.write as object));
  expect(pinned?.write).toMatchObject({ recipient, attachment_sha256: signedHash, attachment_storage_path: signedPath });
  expect(queries.find(q => q.table === 'compliance_document_delivery_history' && q.write)?.write).toMatchObject({
    document_id: documentId, delivery_kind: 'signed', recipient, file_name: request.fileName,
    source_sha256: hash, attachment_sha256: signedHash, attachment_storage_path: signedPath,
    sent_at: '2026-11-12T08:00:00Z',
  });
});

it.each([
  { review_signatures: {} },
  { review_signatures: { kevin: signature } },
  { review_signatures: { kevin: { strokes: [[[0.1, 0.1], [0.1, 0.1]]] }, james: signature } },
  { kevin_verified_by: documentReviewers[0].id },
  { fikri_verified_at: '2026-11-09T08:00:00Z', fikri_verified_by: documentReviewers[0].id },
  { james_approved_by: documentReviewers[1].id },
  { james_approved_at: '2026-11-09T08:00:00Z' },
])('blocks missing or inconsistent genuine quotation signatures before any Gmail request', async change => {
  const { download } = database({ approval: { ...quotation, ...change } });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'blocked', error: expect.stringContaining('signatures') });
  expect(mocks.gateway).not.toHaveBeenCalled();
  expect(mocks.artifact).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

it('keeps the original signed attachment and delivery key across safe retries', async () => {
  database({ approval: quotation });
  mocks.gateway.mockResolvedValueOnce(capabilities).mockRejectedValueOnce(Error('interrupted'));
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'uncertain' });
  const originalRequest = mocks.gateway.mock.calls[1][0];
  database({ approval: quotation, event: { ...event, status: 'uncertain', recipient, attachment_sha256: signedHash, attachment_storage_path: signedPath } });
  expect(await dispatchComplianceApprovalEmail(documentId)).toEqual({ status: 'sent' });
  const retry = mocks.gateway.mock.calls[3][0];
  expect(retry.key).toBe(originalRequest.key);
  expect(retry.pdfBase64).toBe(originalRequest.pdfBase64);
  expect(retry.sha256).toBe(signedHash);
});

it.each([
  { attachment_sha256: hash, attachment_storage_path: signedPath },
  { attachment_sha256: signedHash, attachment_storage_path: 'another-review.pdf' },
])('blocks a different already-pinned signed attachment before the send call', async pin => {
  database({ approval: quotation, event: { ...event, recipient, ...pin } });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'blocked', error: expect.stringContaining('already queued attachment') });
  expect(mocks.gateway.mock.calls.map(([request]) => request.action)).toEqual(['compliance-capabilities']);
});

it('does not automatically resend a historical unsigned sent quotation or mutate its receipt', async () => {
  const { queries } = database({ approval: { ...quotation, review_signatures: {} }, event: { ...event, status: 'sent' } });
  expect(await dispatchComplianceApprovalEmail(documentId)).toEqual({ status: 'sent' });
  expect(mocks.gateway).not.toHaveBeenCalled();
  expect(mocks.artifact).not.toHaveBeenCalled();
  expect(queries.every(q => q.write === undefined)).toBe(true);
});

it('retains an uncertain delivery when Gmail sent but its signed history receipt could not be saved', async () => {
  const first = database({ approval: quotation, historyError: true });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'uncertain' });
  expect(first.queries.at(-1)?.write).toMatchObject({ status: 'uncertain', recipient, sent_at: '2026-11-12T08:00:00Z' });
  const sent = mocks.gateway.mock.calls[1][0];
  database({ approval: quotation, event: { ...event, status: 'uncertain', recipient, attachment_sha256: signedHash, attachment_storage_path: signedPath } });
  expect(await dispatchComplianceApprovalEmail(documentId)).toEqual({ status: 'sent' });
  expect(mocks.gateway.mock.calls[3][0]).toMatchObject({ key: sent.key, sha256: sent.sha256, pdfBase64: sent.pdfBase64 });
});

it('does not send or expose storage/parser error text when the signed quotation cannot be prepared', async () => {
  database({ approval: quotation });
  mocks.artifact.mockRejectedValueOnce(Error('private-token=DO-NOT-EXPOSE'));
  const result = await dispatchComplianceApprovalEmail(documentId);
  expect(result).toMatchObject({ status: 'failed', error: 'Unable to prepare the supplier approval email.' });
  expect(result.error).not.toContain('DO-NOT-EXPOSE');
  expect(mocks.gateway.mock.calls.map(([request]) => request.action)).toEqual(['compliance-capabilities']);
});

it('clearly identifies a signed correction while retaining the existing approval and immutable PDF key', async () => {
  const { queries } = database({ approval: quotation, originalHistory: true });
  expect(await dispatchComplianceApprovalEmail(documentId)).toEqual({ status: 'sent' });
  const request = mocks.gateway.mock.calls[1][0];
  expect(request.subject).toBe('Corrected approved supplier quotation | KLG Campus Residence');
  expect(request.text).toContain('Please use the attached signed quotation in place of our earlier unsigned attachment. The quotation and approval remain unchanged.');
  expect(request).toMatchObject({ to: recipient, cc: [], sha256: signedHash, pdfBase64: signedPdf.toString('base64') });
  expect(request.key).toBe('compliance_' + createHash('sha256').update(['quotation', recipient, signedHash].join('\n')).digest('hex'));
  const historyRead = queries.find(q => q.table === 'compliance_document_delivery_history' && !q.write);
  expect(historyRead?.filters).toEqual(expect.arrayContaining([['eq', 'document_id', documentId], ['eq', 'delivery_kind', 'original'], ['limit', 1]]));
  expect(queries.some(q => q.table === 'compliance_cycle_documents' && q.write)).toBe(false);
});

it('does not send if the original-versus-correction delivery history cannot be checked safely', async () => {
  database({ approval: quotation, historyReadError: true });
  expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({ status: 'failed' });
  expect(mocks.gateway.mock.calls.map(([request]) => request.action)).toEqual(['compliance-capabilities']);
});

it('sends approved standalone invoice (including SIGMA) with its signed PDF only to Joey',async()=>{
 const invoice={...quotation,kind:'supplier_document',supplier_review_folder:'Invoice'};
 database({approval:invoice,event:{...event,recipient:BILLING_MAIL_TO}});
 expect(await dispatchComplianceApprovalEmail(documentId)).toEqual({status:'sent'});
 expect(mocks.gateway.mock.calls[1][0]).toMatchObject({to:BILLING_MAIL_TO,action:'finance-send',key:'invoice_'+documentId,subject:'Approved supplier invoice | KLG Campus Residence',sha256:signedHash,fileName:'Original-Verified-Approved.pdf'});
 expect(mocks.gateway.mock.calls[1][0]).not.toHaveProperty('cc');
 expect(mocks.artifact).toHaveBeenCalled();
});
it('blocks delivery if the standalone invoice is not attached to the original supplier email',async()=>{
 database({approval:{...quotation,kind:'supplier_document',supplier_review_folder:'Invoice'},missingAttachment:true});
 expect((await dispatchComplianceApprovalEmail(documentId)).status).toBe('blocked');
 expect(mocks.gateway).not.toHaveBeenCalled();
});

it('blocks the already verified SIGMA until James actually approves and does not send any supplier invoice to the old recipient',async()=>{
 database({approval:null,event:{...event,recipient:BILLING_MAIL_TO}});
 expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({status:'blocked'});
 database({approval:{...quotation,kind:'supplier_document',supplier_review_folder:'Invoice'},event:{...event,recipient}});
 expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({status:'blocked'});
 expect(mocks.gateway).not.toHaveBeenCalled();
});


it('sends a manually uploaded signed invoice to Joey without requiring a supplier address',async()=>{
 const manual={...approval,source:'upload',supplier_document_id:null,source_message_id:null,storage_path:'cycle/'+hash+'.pdf',fikri_verified_at:'2026-11-09T08:00:00Z',fikri_verified_by:documentReviewers[0].id,review_signatures:{fikri:signature,kevin:signature,james:signature}};
 const {queries,download}=database({approval:manual,record:{supplier_key:'supplier',contact_email:null}});
 expect(await dispatchComplianceApprovalEmail(documentId)).toEqual({status:'sent'});
 expect(download).toHaveBeenCalledWith(manual.storage_path);
 expect(queries.some(q=>q.table.startsWith('supplier_') || q.table==='compliance_records')).toBe(false);
 expect(mocks.gateway.mock.calls.map(([request])=>request.action)).toEqual(['finance-capabilities','finance-send']);
 expect(mocks.gateway.mock.calls[1][0]).toMatchObject({to:BILLING_MAIL_TO,key:'invoice_'+documentId,sha256:signedHash,pdfBase64:signedPdf.toString('base64')});
 expect(mocks.gateway.mock.calls[1][0]).not.toHaveProperty('cc');
 mocks.gateway.mockClear();
 database({approval:{...manual,review_signatures:{kevin:signature,james:signature}}});
 expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({status:'blocked'});
 database({approval:manual,event:{...event,recipient}});
 expect(await dispatchComplianceApprovalEmail(documentId)).toMatchObject({status:'blocked'});
 expect(mocks.gateway).not.toHaveBeenCalled();
});

it('blocks an invoice lacking safe original-page signature space without sending or pinning another attachment',async()=>{
 database({approval:{...quotation,kind:'supplier_document',supplier_review_folder:'Invoice'}});
 mocks.gateway.mockResolvedValueOnce(financeCapabilities);
 mocks.artifact.mockRejectedValueOnce(Error('The invoice has no safely verified space for signatures on its first page. Use an invoice with sufficient blank space; no extra approval page will be added.'));
 const result=await dispatchComplianceApprovalEmail(documentId);
 expect(result.status).toBe('blocked');
 expect(result.error).toContain('no extra approval page');
 expect(mocks.gateway.mock.calls.map(([request])=>request.action)).toEqual(['finance-capabilities']);
});
