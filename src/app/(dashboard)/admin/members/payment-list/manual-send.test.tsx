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
const actor='7a40e00f-2e95-4c27-83d9-0f7dba788b77';
let saved:Record<string,unknown>|null;
beforeEach(()=>{
 vi.resetAllMocks();vi.stubEnv('KLGCR_MEMBERSHIP_ENABLED','true');mocks.profile.mockResolvedValue({id:actor,role:'admin'});
 saved={id:'saved-report',month:'2026-11-01',snapshot:Array.from({length:30},(_,i)=>({id:String(i)})),approved_at:'2026-12-01T00:00:00Z',approver:'eeab5f04-30c3-42bd-a095-58e56c814358',sent_at:'2026-12-01T00:05:00Z'};
 mocks.read.mockImplementation(async(input:string)=>Response.json(new URL(input).pathname.endsWith('/gym_monthly_approvals')?(saved?[saved]:[]):[]));
});
afterEach(()=>vi.unstubAllEnvs());
async function html(){
 const page=await PaymentListPage({searchParams:Promise.resolve({month:'2026-11'})});let output='';const target=new PassThrough();target.setEncoding('utf8').on('data',chunk=>{output+=chunk;});
 await new Promise<void>((resolve,reject)=>{target.on('end',resolve).on('error',reject);const stream=renderToPipeableStream(<>{page}</>,{onAllReady:()=>stream.pipe(target),onError:reject});});return output;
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
