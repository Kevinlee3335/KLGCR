vi.mock('@/lib/payment-evidence-cache',()=>({cachedPaymentEvidencePdf:(input:{build:()=>Promise<Buffer>})=>input.build()}));
// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({profile:vi.fn(),load:vi.fn(),pdf:vi.fn()}));
vi.mock('@/lib/auth',()=>({getSessionProfile:mocks.profile}));
vi.mock('@/lib/billing-payment-evidence',()=>({loadBillingPaymentEvidence:mocks.load}));
vi.mock('@/lib/membership-payment-evidence-pdf',()=>({membershipPaymentEvidencePdf:mocks.pdf}));
import {GET} from './route';
const invoke=(q='kind=rental&month=2026-11')=>GET(new Request('https://example.test/api/billing-payment-evidence?'+q));
beforeEach(()=>{vi.resetAllMocks();mocks.profile.mockResolvedValue({role:'admin'});mocks.load.mockResolvedValue([]);mocks.pdf.mockResolvedValue(Buffer.from('%PDF-test'));});
it.each([null,{role:'cleaner'}])('blocks unauthorized access before loading evidence',async user=>{mocks.profile.mockResolvedValue(user);expect((await invoke()).status).toBe(403);expect(mocks.load).not.toHaveBeenCalled();});
it.each(['kind=gym&month=2026-11','kind=rental&month=2026-13'])('validates scope before querying',async q=>{expect((await invoke(q)).status).toBe(400);expect(mocks.load).not.toHaveBeenCalled();});
it.each(['rental','utility'])('exports a private complete %s PDF without sending',async kind=>{const r=await invoke(`kind=${kind}&month=2026-11`);expect(r.status).toBe(200);expect(r.headers.get('cache-control')).toBe('private, no-store');expect(mocks.load).toHaveBeenCalledWith(kind,'2026-11');expect(mocks.pdf).toHaveBeenCalledWith({month:'2026-11',category:kind,entries:[]});});
it('does not leak storage paths in errors',async()=>{mocks.load.mockRejectedValue(Error('private/path'));const r=await invoke();expect(r.status).toBe(503);expect(await r.text()).not.toContain('private/path');});
