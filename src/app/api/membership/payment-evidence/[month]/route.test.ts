vi.mock('@/lib/payment-evidence-cache',()=>({cachedPaymentEvidencePdf:(input:{build:()=>Promise<Buffer>})=>input.build()}));
// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ profile: vi.fn(), database: vi.fn(), enabled: vi.fn(), load: vi.fn(), pdf: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getSessionProfile: mocks.profile }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.database }));
vi.mock('@/lib/membership', () => ({ membershipEnabled: mocks.enabled }));
vi.mock('@/lib/membership-payment-evidence', () => ({ loadMembershipPaymentEvidence: mocks.load }));
vi.mock('@/lib/membership-payment-evidence-pdf', () => ({ membershipPaymentEvidencePdf: mocks.pdf }));
import { GET } from './route';
const request = new Request('https://example.test/api/membership/payment-evidence/2026-11');
const invoke = (month = '2026-11') => GET(request, { params: Promise.resolve({ month }) });
let query: Record<string, ReturnType<typeof vi.fn>>;
let db: { from: ReturnType<typeof vi.fn> };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.profile.mockResolvedValue({ role: 'admin' });
  mocks.enabled.mockReturnValue(true);
  query = Object.fromEntries(['select','is','gte','lt','order','range'].map(method => [method, vi.fn()]));
  for (const method of Object.keys(query)) query[method].mockReturnValue(query);
  query.range.mockResolvedValue({ data: [{ id: 'saved-row', receipt_no: 'KLGCR/2600001' }], error: null });
  db = { from: vi.fn().mockReturnValue(query) }; mocks.database.mockReturnValue(db);
  mocks.load.mockResolvedValue([{ id: 'prepared-evidence' }]); mocks.pdf.mockResolvedValue(Buffer.from('%PDF-sample'));
});
it.each([null,{ role: 'viewer' },{ role: 'cleaner' }])('denies non-admins before service access: %s', async user => {
  mocks.profile.mockResolvedValue(user); expect((await invoke()).status).toBe(403);
  expect(mocks.database).not.toHaveBeenCalled(); expect(mocks.load).not.toHaveBeenCalled();
});
it('rejects disabled membership and invalid month before reading private data', async () => {
  mocks.enabled.mockReturnValue(false); expect((await invoke()).status).toBe(404);
  mocks.enabled.mockReturnValue(true); expect((await invoke('2026-13')).status).toBe(400);
  expect(mocks.database).not.toHaveBeenCalled();
});
it('loads the exact active collection-month ledger rows and returns embedded PDF bytes privately', async () => {
  const response = await invoke(); expect(response.status).toBe(200); expect(await response.text()).toBe('%PDF-sample');
  expect(query.is).toHaveBeenCalledWith('deleted_at', null);
  expect(query.gte).toHaveBeenCalledWith('collected_on','2026-11-01'); expect(query.lt).toHaveBeenCalledWith('collected_on','2026-12-01');
  expect(query.range).toHaveBeenCalledWith(0,499);
  expect(mocks.load).toHaveBeenCalledWith('2026-11',[{id:'saved-row',receipt_no:'KLGCR/2600001'}],db);
  expect(mocks.pdf).toHaveBeenCalledWith({month:'2026-11',entries:[{id:'prepared-evidence'}]});
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('content-type')).toBe('application/pdf'); expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(response.headers.get('content-disposition')).toContain('2026-11.pdf');
});
it('paginates without silently omitting ledger rows', async () => {
  const first = Array.from({length:500},(_,i)=>({id:String(i)}));
  query.range.mockResolvedValueOnce({data:first,error:null}).mockResolvedValueOnce({data:[{id:'last'}],error:null});
  expect((await invoke()).status).toBe(200); expect(query.range).toHaveBeenCalledWith(500,999);
  expect(mocks.load.mock.calls[0][1]).toHaveLength(501);
});
it('returns a sanitized error if source retrieval or rendering fails', async () => {
  mocks.load.mockRejectedValue(Error('private/path?token=secret'));
  const response = await invoke(); expect(response.status).toBe(503); expect(await response.text()).not.toContain('secret'); expect(mocks.pdf).not.toHaveBeenCalled();
});
