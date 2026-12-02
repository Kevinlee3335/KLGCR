import type { ReactNode } from 'react';
import { PassThrough } from 'node:stream';
import { renderToPipeableStream } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({read:vi.fn(),profile:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireRole:mocks.profile}));
vi.mock('@/components/app-shell',()=>({AppShell:({children}:{children:ReactNode})=><>{children}</>}));
vi.mock('@/components/membership-payment-list-refresh',()=>({MembershipPaymentListRefresh:()=>null}));
vi.mock('@/components/monthly-payment-report-send',()=>({MonthlyPaymentReportSend:({reportId,rowCount}:{reportId:string;rowCount:number})=><div data-report={reportId}>Manual send: {rowCount} saved entries</div>}));
vi.mock('@/lib/supabase/admin',async()=>{
 const {createClient}=await import('@supabase/supabase-js');
 const db=createClient('https://db.example.test','fake',{auth:{persistSession:false},global:{fetch:mocks.read}});
 return {createAdminClient:()=>db};
});
import PaymentListPage from './page';
import LivePreview from './[month]/supporting-documents/page';
import SavedPreview from '../../document-review/gym/[id]/supporting-documents/page';
const actor='7a40e00f-2e95-4c27-83d9-0f7dba788b77';
let saved:Record<string,unknown>|null;
beforeEach(()=>{
 vi.resetAllMocks();vi.stubEnv('KLGCR_MEMBERSHIP_ENABLED','true');mocks.profile.mockResolvedValue({id:actor,role:'admin'});
 saved={id:'00000000-0000-4000-8000-000000000001',kind:'payments',month:'2026-11-01',snapshot:Array.from({length:30},(_,i)=>({id:String(i)})),approved_at:'2026-12-01T00:00:00Z',approver:'eeab5f04-30c3-42bd-a095-58e56c814358',sent_at:'2026-12-01T00:05:00Z'};
 mocks.read.mockImplementation(async(input:string)=>Response.json(new URL(input).pathname.endsWith('/gym_monthly_approvals')?(saved?[saved]:[]):[]));
});
afterEach(()=>vi.unstubAllEnvs());
async function html(page=PaymentListPage({searchParams:Promise.resolve({month:'2026-11'})})){
 const rendered=await page;let output='';const target=new PassThrough();target.setEncoding('utf8').on('data',chunk=>{output+=chunk;});
 await new Promise<void>((resolve,reject)=>{target.on('end',resolve).on('error',reject);const stream=renderToPipeableStream(<>{rendered}</>,{onAllReady:()=>stream.pipe(target),onError:reject});});return output;
}
it('renders the manual-send control from the exact approved saved report count, independently of the live empty list',async()=>{
 const result=await html();expect(result).toContain('Manual send: <!-- -->30<!-- --> saved entries');expect(result).toContain('No approved payments recorded for this month.');
 const call=mocks.read.mock.calls.map(([input])=>new URL(input)).find(url=>url.pathname.endsWith('/gym_monthly_approvals'))!;
 expect(call.searchParams.get('kind')).toBe('eq.payments');expect(call.searchParams.get('month')).toBe('eq.2026-11-01');
});
it.each(['not-approved','wrong-approver','not-sent','missing'])('does not expose a supplemental-send action for %s reports',async state=>{
 if(state==='missing')saved=null;else if(state==='not-approved')saved!.approved_at=null;else if(state==='wrong-approver')saved!.approver=actor;else saved!.sent_at=null;
 expect(await html()).not.toContain('Manual send:');
});
it('does not query or render manual-send controls for other Admin accounts',async()=>{
 mocks.profile.mockResolvedValue({id:'another-admin',role:'admin'});expect(await html()).not.toContain('Manual send:');expect(mocks.read.mock.calls.some(([input])=>new URL(input).pathname.endsWith('/gym_monthly_approvals'))).toBe(false);
});

it('shows the approved report send panel directly above the live PDF preview without queuing email',async()=>{
 const result=await html(LivePreview({params:Promise.resolve({month:'2026-11'})}));
 expect(result).toContain('Manual send: <!-- -->30<!-- --> saved entries');
 expect(result.indexOf('Manual send:')).toBeLessThan(result.indexOf('Receipts and payment proofs preview'));
 expect(result).toContain('Sending uses the James-approved saved report');
 expect(mocks.read.mock.calls.every(([,options])=>!options?.method||options.method==='GET')).toBe(true);
});
it('pins the saved-preview send control to that exact saved report ID',async()=>{
 await html(SavedPreview({params:Promise.resolve({id:String(saved!.id)})}));
 const calls=mocks.read.mock.calls.map(([input])=>new URL(input));
 expect(calls.filter(url=>url.searchParams.get('select')?.includes('snapshot')).every(url=>url.searchParams.get('id')==='eq.'+saved!.id)).toBe(true);
});
it('explains pending approval on the preview and withholds the send action',async()=>{
 saved!.approved_at=null;
 const result=await html(LivePreview({params:Promise.resolve({month:'2026-11'})}));
 expect(result).toContain('Sending is available after');expect(result).not.toContain('Manual send:');
});
