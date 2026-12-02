vi.mock('@/lib/payment-evidence-cache',()=>({cachedPaymentEvidencePdf:(input:{build:()=>Promise<Buffer>})=>input.build()}));
// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ profile: vi.fn(), database: vi.fn(), load: vi.fn(), pdf: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getSessionProfile: mocks.profile }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.database }));
vi.mock('@/lib/membership-payment-evidence', () => ({ loadMembershipPaymentEvidence: mocks.load }));
vi.mock('@/lib/membership-payment-evidence-pdf', () => ({ membershipPaymentEvidencePdf: mocks.pdf }));
import { GET } from './route';
const id='00000000-0000-4000-8000-000000000001';
const invoke=(value=id)=>GET(new Request('https://example.test/evidence'),{params:Promise.resolve({id:value})});
const snapshot=[{id:'saved-only-row',full_name:'Original member',receipt_no:'KLGCR/2600002'}];
let db: {from: ReturnType<typeof vi.fn>};
let query: Record<string,ReturnType<typeof vi.fn>>;
beforeEach(()=>{
 vi.resetAllMocks();mocks.profile.mockResolvedValue({role:'admin'});
 query=Object.fromEntries(['select','eq','maybeSingle'].map(method=>[method,vi.fn()]));
 for(const method of Object.keys(query))query[method].mockReturnValue(query);
 query.maybeSingle.mockResolvedValue({data:{kind:'payments',month:'2026-11-01',snapshot},error:null});
 db={from:vi.fn().mockReturnValue(query)};mocks.database.mockReturnValue(db);mocks.load.mockResolvedValue([]);mocks.pdf.mockResolvedValue(Buffer.from('%PDF-evidence'));
});
it.each([null,{role:'viewer'}])('denies non-admins before service access: %s',async user=>{
 mocks.profile.mockResolvedValue(user);expect((await invoke()).status).toBe(403);expect(mocks.database).not.toHaveBeenCalled();
});
it('rejects invalid report IDs before reading private data',async()=>{
 expect((await invoke('not-a-uuid')).status).toBe(400);expect(mocks.database).not.toHaveBeenCalled();
});
it.each([null,{kind:'committee',month:'2026-11-01',snapshot:{}}])('does not expose unrelated reports: %s',async data=>{
 query.maybeSingle.mockResolvedValue({data,error:null});expect((await invoke()).status).toBe(404);expect(mocks.load).not.toHaveBeenCalled();
});
it('renders the report snapshot instead of querying or substituting the current monthly list',async()=>{
 const response=await invoke();expect(response.status).toBe(200);expect(await response.text()).toBe('%PDF-evidence');
 expect(db.from).toHaveBeenCalledTimes(1);expect(db.from).toHaveBeenCalledWith('gym_monthly_approvals');expect(query.eq).toHaveBeenCalledWith('id',id);
 expect(mocks.load).toHaveBeenCalledWith('2026-11',snapshot,db);expect(response.headers.get('cache-control')).toBe('private, no-store');expect(response.headers.get('content-type')).toBe('application/pdf');
});
it('sanitizes storage and PDF preparation failures',async()=>{
 mocks.pdf.mockRejectedValue(Error('secret/path'));const response=await invoke();expect(response.status).toBe(503);expect(await response.text()).not.toContain('secret');
});
