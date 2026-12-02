// @vitest-environment node
import {beforeEach,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {BILLING_APPROVER_ID} from '@/lib/billing-approval';
const mock=vi.hoisted(()=>({session:vi.fn(),db:vi.fn(),pdf:vi.fn()}));
vi.mock('@/lib/auth',()=>({getSessionProfile:mock.session}));
vi.mock('@/lib/billing-preview',()=>({billingPreviewEnabled:()=>true}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:mock.db}));
vi.mock('@/lib/billing-approved-pdf',()=>({approvedBillingPdf:mock.pdf}));
import {GET} from './route';
const id='11111111-1111-4111-8111-111111111111';
const approval={run_id:id,approved_by_user:BILLING_APPROVER_ID,approved_by:'James',approved_at:'2026-12-02T00:00:00Z',signature:{strokes:[[[.1,.2],[.8,.7]]]}};
const snapshot={kind:'rental',period:'2026-12',lines:[{billNo:'INV2612'}]};
const open=(key=id)=>GET(new NextRequest(`https://example.test/api/billing-preview/${key}/approved-pdf`),{params:Promise.resolve({id:key})});
beforeEach(()=>{vi.clearAllMocks();mock.session.mockResolvedValue({role:'admin'});mock.pdf.mockResolvedValue(Buffer.from('%PDF-test'));mock.db.mockReturnValue({from:(name:string)=>{const query={select:()=>query,eq:()=>query,single:async()=>({data:name==='billing_preview_runs'?{snapshot}:approval,error:null})};return query}})});
it.each([null,{role:'maintenance'},{role:'viewer'}])('denies unauthorized previews before private data access',async user=>{mock.session.mockResolvedValue(user);expect((await open()).status).toBe(403);expect(mock.db).not.toHaveBeenCalled();expect(mock.pdf).not.toHaveBeenCalled()});
it('rejects invalid identifiers and unsigned packs',async()=>{expect((await open('bad')).status).toBe(400);mock.db.mockReturnValue({from:()=>{const query={select:()=>query,eq:()=>query,single:async()=>({data:null,error:{message:'missing'}})};return query}});expect((await open()).status).toBe(404);expect(mock.pdf).not.toHaveBeenCalled()});
it('opens the archived approved PDF privately without sending mail',async()=>{const response=await open();expect(response.status).toBe(200);expect(response.headers.get('content-type')).toBe('application/pdf');expect(response.headers.get('cache-control')).toBe('private, no-store');expect(response.headers.get('content-disposition')).toContain('.pdf');expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('%PDF-test');expect(mock.pdf).toHaveBeenCalledWith(expect.anything(),id,expect.objectContaining({approval}));});
it('shows an explicit preparation failure without an HTML attachment',async()=>{mock.pdf.mockRejectedValue(Error('Storage error'));const response=await open();expect(response.status).toBe(503);expect(await response.json()).toMatchObject({error:expect.stringContaining('No email was sent')});});
