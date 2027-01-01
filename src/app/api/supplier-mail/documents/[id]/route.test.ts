// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ profile: vi.fn(), client: vi.fn(), admin:vi.fn(), artifact:vi.fn() }));
vi.mock('@/lib/auth', () => ({ getSessionProfile: mocks.profile }));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.client }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient:mocks.admin }));
vi.mock('@/lib/supplier-quotation-review-artifact', () => ({ ensureSupplierQuotationReviewArtifact:mocks.artifact }));
import { GET } from './route';

const documentId = 'aef8b6e8-58bb-48de-a6b9-5152d8c11bae';
const messageId = '1a22b5de3aa80b48';
const storagePath = `mfe/${'a'.repeat(64)}.pdf`;
const signedUrl = 'https://private-storage.example/supplier-mail/quotation.pdf?token=test-only';
const validSource = {
  document: { folder: 'Quotation', storage_path: storagePath, company: 'mfe',content_hash:'a'.repeat(64) },
  email: { company: 'mfe' },
};

function database(reviewData: Record<string,unknown>|null=null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: validSource, error: null });
  const query = {
    select: vi.fn(), eq: vi.fn(), is: vi.fn(), limit: vi.fn(), maybeSingle,
    insert: vi.fn(() => { throw Error('Preview must not insert'); }),
    update: vi.fn(() => { throw Error('Preview must not update'); }),
    upsert: vi.fn(() => { throw Error('Preview must not upsert'); }),
    delete: vi.fn(() => { throw Error('Preview must not delete'); }),
  };
  for (const method of [query.select, query.eq, query.is, query.limit]) method.mockReturnValue(query);
  const reviewSingle=vi.fn().mockResolvedValue({data:reviewData,error:null});
  const reviewQuery={select:vi.fn(),eq:vi.fn(),in:vi.fn(),order:vi.fn(),limit:vi.fn(),maybeSingle:reviewSingle};
  for(const method of [reviewQuery.select,reviewQuery.eq,reviewQuery.in,reviewQuery.order,reviewQuery.limit])method.mockReturnValue(reviewQuery);
  const sign = vi.fn().mockResolvedValue({ data: { signedUrl }, error: null });
  const from = vi.fn().mockImplementation(table=>table==='compliance_cycle_documents'?reviewQuery:query);
  const download=vi.fn().mockResolvedValue({data:new Blob(['%PDF-original']),error:null});
  const storage = vi.fn().mockReturnValue({ createSignedUrl: sign,download });
  mocks.client.mockResolvedValue({ from, storage: { from: storage } });
  return { query, maybeSingle, sign, from, storage,reviewSingle,reviewQuery,download };
}

function request(id = documentId, message: string | null = messageId, original=false) {
  const url = new URL(`https://klgcr.example/api/supplier-mail/documents/${id}`);
  if (message !== null) url.searchParams.set('messageId', message);
  if(original)url.searchParams.set('original','1');
  return GET(new Request(url), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.profile.mockResolvedValue({ id: 'kevin', role: 'admin' });
  mocks.admin.mockReturnValue({kind:'artifact-storage'});
  mocks.artifact.mockResolvedValue({bytes:new TextEncoder().encode('%PDF-reviewed'),fileName:'Quote-Verified-Approved.pdf'});
});

describe('private supplier quotation preview', () => {
  it.each(['admin', 'management_viewer'])('allows %s to preview the exact original quotation attachment without writes', async role => {
    const db = database();
    mocks.profile.mockResolvedValue({ id: 'reader', role });
    const response = await request();
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(signedUrl);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(db.from.mock.calls).toEqual([['supplier_mail_attachments'],['compliance_cycle_documents']]);
    expect(db.query.select).toHaveBeenCalledWith('document:supplier_mail_documents!inner(folder,storage_path,company,content_hash),email:supplier_emails!inner(company)');
    expect(db.query.eq.mock.calls).toEqual([['document_id', documentId], ['message_id', messageId]]);
    expect(db.query.is).toHaveBeenCalledWith('issue', null);
    // A PDF can occur in several MIME parts; one verified association is enough.
    expect(db.query.limit).toHaveBeenCalledWith(1);
    expect(db.maybeSingle).toHaveBeenCalledOnce();
    expect(db.storage).toHaveBeenCalledExactlyOnceWith('supplier-mail');
    expect(db.sign).toHaveBeenCalledExactlyOnceWith(storagePath, 300);
    for (const mutation of [db.query.insert, db.query.update, db.query.upsert, db.query.delete]) {
      expect(mutation).not.toHaveBeenCalled();
    }
  });

  it('returns 401 before accessing data for an anonymous request', async () => {
    const db = database();
    mocks.profile.mockResolvedValue(null);
    expect((await request()).status).toBe(401);
    expect(mocks.client).not.toHaveBeenCalled();
    expect(db.sign).not.toHaveBeenCalled();
  });

  it.each(['staff', 'cleaner', 'maintenance', 'viewer'])('rejects the %s role before reading private supplier data', async role => {
    const db = database();
    mocks.profile.mockResolvedValue({ id: 'staff', role });
    expect((await request()).status).toBe(403);
    expect(mocks.client).not.toHaveBeenCalled();
    expect(db.sign).not.toHaveBeenCalled();
  });

  it.each([
    ['bad-document', messageId],
    [documentId, null],
    [documentId, 'too-short'],
    [documentId, `${messageId}<script>`],
    [documentId, 'f'.repeat(41)],
  ])('validates the document and source identifiers before a database read (%s, %s)', async (id, message) => {
    database();
    expect((await request(id!, message)).status).toBe(400);
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it('accepts case-insensitive hexadecimal source message IDs', async () => {
    const db = database();
    expect((await request(documentId, messageId.toUpperCase())).status).toBe(307);
    expect(db.query.eq).toHaveBeenCalledWith('message_id', messageId.toUpperCase());
  });

  it('does not reveal or sign a PDF whose source email does not match', async () => {
    const db = database();
    db.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect((await request()).status).toBe(404);
    expect(db.sign).not.toHaveBeenCalled();
  });

  it('fails closed on a source-association query error', async () => {
    const db = database();
    db.maybeSingle.mockResolvedValue({ data: null, error: { message: 'private query error' } });
    const response = await request();
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain('private query error');
    expect(db.sign).not.toHaveBeenCalled();
  });

  it.each([
    { document: null, email: validSource.email },
    { document: validSource.document, email: null },
    { document: { ...validSource.document, storage_path: null }, email: validSource.email },
    { document: validSource.document, email: { company: 'sigma' } },
  ])('refuses an incomplete or cross-supplier source association', async source => {
    const db = database();
    db.maybeSingle.mockResolvedValue({ data: source, error: null });
    expect((await request()).status).toBe(404);
    expect(db.sign).not.toHaveBeenCalled();
  });

  it('reports unavailable signing without exposing a private storage error or redirecting', async () => {
    const db = database();
    db.sign.mockResolvedValue({ data: null, error: { message: 'private storage error' } });
    const response = await request();
    expect(response.status).toBe(503);
    expect(response.headers.get('location')).toBeNull();
    expect(await response.text()).not.toContain('private storage error');
  });

  const reviewed={id:'11111111-1111-4111-8111-111111111111',kind:'quotation',source:'supplier_email',sha256:'a'.repeat(64),review_stage:'approved',review_signatures:{}};
  it.each(['admin','management_viewer'])('serves the same reviewed artifact to %s after exact source validation',async role=>{
    const db=database(reviewed);mocks.profile.mockResolvedValue({id:'reader',role});
    const response=await request();
    expect(response.status).toBe(200);expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-disposition')).toContain('Quote-Verified-Approved.pdf');
    expect(await response.text()).toBe('%PDF-reviewed');
    expect(db.reviewQuery.eq.mock.calls).toEqual([['supplier_document_id',documentId],['source_message_id',messageId],['source','supplier_email']]);
    expect(mocks.artifact).toHaveBeenCalledExactlyOnceWith({kind:'artifact-storage'},reviewed,expect.any(Uint8Array));
    expect(db.sign).not.toHaveBeenCalled();
    for(const mutation of [db.query.insert,db.query.update,db.query.upsert,db.query.delete])expect(mutation).not.toHaveBeenCalled();
  });
  it('keeps Open original as an explicit source-bound original download',async()=>{
    const db=database(reviewed);expect((await request(documentId,messageId,true)).status).toBe(307);
    expect(db.reviewSingle).not.toHaveBeenCalled();expect(mocks.artifact).not.toHaveBeenCalled();
    expect(db.sign).toHaveBeenCalledExactlyOnceWith(storagePath,300);
  });
  it('refuses a review for a different PDF hash before rendering or storage access',async()=>{
    const db=database({...reviewed,sha256:'b'.repeat(64)});
    expect((await request()).status).toBe(409);expect(db.download).not.toHaveBeenCalled();expect(mocks.artifact).not.toHaveBeenCalled();
  });
  it('does not silently fall back to an unsigned PDF if signature rendering fails',async()=>{
    const db=database(reviewed);mocks.artifact.mockRejectedValue(Error('private signature failure'));
    const response=await request();expect(response.status).toBe(503);expect(await response.text()).not.toContain('private signature failure');
    expect(db.sign).not.toHaveBeenCalled();
  });
  it('does not fall back to unsigned when the review lookup fails',async()=>{
    const db=database();db.reviewSingle.mockResolvedValue({data:null,error:{message:'private database error'}});
    const response=await request();expect(response.status).toBe(503);expect(await response.text()).not.toContain('private database error');
    expect(db.sign).not.toHaveBeenCalled();expect(mocks.artifact).not.toHaveBeenCalled();
  });
});

it('permits the original invoice attachment for management',async()=>{
 const db=database();db.maybeSingle.mockResolvedValue({data:{document:{...validSource.document,folder:'Invoice'},email:validSource.email},error:null});
 expect((await request()).status).toBe(307);expect(db.sign).toHaveBeenCalled();
});

it('returns a clear private conflict when an invoice cannot be safely signed on the original page',async()=>{
 database({kind:'supplier_document',supplier_review_folder:'Invoice',sha256:'a'.repeat(64),review_stage:'approved'});
 mocks.artifact.mockRejectedValueOnce(Error('The invoice has no safely verified space for signatures on its first page. Use an invoice with sufficient blank space; no extra approval page will be added.'));
 const response=await request();
 expect(response.status).toBe(409);
 expect(response.headers.get('cache-control')).toBe('private, no-store');
 expect((await response.json()).error).toContain('no extra approval page');
});
