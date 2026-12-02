// @vitest-environment node
import {renderToStaticMarkup} from 'react-dom/server';
import type {ReactNode} from 'react';
import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({role:vi.fn(),enabled:vi.fn(),database:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireRole:mocks.role}));
vi.mock('@/lib/membership',()=>({membershipEnabled:mocks.enabled}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:mocks.database}));
vi.mock('next/navigation',()=>({notFound:()=>{throw Error('not found');}}));
vi.mock('@/components/app-shell',()=>({AppShell:({children}:{children:ReactNode})=><>{children}</>}));
vi.mock('@/components/payment-evidence-preview',()=>({PaymentEvidencePreview:({sourceUrl,fileName}:{sourceUrl:string;fileName:string})=><div data-source={sourceUrl} data-file={fileName}>Preparing receipts and payment proofs</div>}));
vi.mock('@/components/saved-payment-report',()=>({SavedPaymentReport:()=>null}));
import Live from '@/app/(dashboard)/admin/members/payment-list/[month]/supporting-documents/page';
import Saved from '@/app/(dashboard)/admin/document-review/gym/[id]/supporting-documents/page';
import Billing from '@/app/(dashboard)/admin/billing/payment-evidence/page';
const id='00000000-0000-4000-8000-000000000001';
let query:Record<string,ReturnType<typeof vi.fn>>;
beforeEach(()=>{
 vi.resetAllMocks();mocks.role.mockResolvedValue({role:'admin'});mocks.enabled.mockReturnValue(true);
 query=Object.fromEntries(['select','eq','maybeSingle'].map(k=>[k,vi.fn()]));Object.values(query).forEach(fn=>fn.mockReturnValue(query));query.maybeSingle.mockResolvedValue({data:{kind:'payments',month:'2026-11-01'}});mocks.database.mockReturnValue({from:vi.fn().mockReturnValue(query)});
});
it('serves an authenticated HTML loading page at the original live button URL',async()=>{
 const html=renderToStaticMarkup(await Live({params:Promise.resolve({month:'2026-12'})}));
 expect(mocks.role).toHaveBeenCalledWith(['admin']);expect(html).toContain('Preparing receipts and payment proofs');expect(html).toContain('data-source="/api/membership/payment-evidence/2026-12"');expect(html).toContain('/admin/members/payment-list?month=2026-12');
});
it('blocks invalid months and disabled membership without evidence reads',async()=>{
 await expect(Live({params:Promise.resolve({month:'2026-13'})})).rejects.toThrow('not found');mocks.enabled.mockReturnValue(false);await expect(Live({params:Promise.resolve({month:'2026-12'})})).rejects.toThrow('not found');expect(mocks.database).not.toHaveBeenCalled();
});
it('previews the saved report through its original private snapshot endpoint',async()=>{
 const html=renderToStaticMarkup(await Saved({params:Promise.resolve({id})}));expect(html).toContain(`/api/document-review/gym/${id}/supporting-documents`);expect(query.eq).toHaveBeenCalledWith('id',id);
});
it('does not turn other report kinds or an invalid ID into a payment preview',async()=>{
 await expect(Saved({params:Promise.resolve({id:'bad'})})).rejects.toThrow('not found');expect(mocks.database).not.toHaveBeenCalled();query.maybeSingle.mockResolvedValue({data:{kind:'committee',month:'2026-11-01'}});await expect(Saved({params:Promise.resolve({id})})).rejects.toThrow('not found');
});
it.each(['rental','utility'])('uses the authenticated %s month endpoint, not a supplied external source',async kind=>{
 const html=renderToStaticMarkup(await Billing({searchParams:Promise.resolve({kind,month:'2026-11'})}));expect(mocks.role).toHaveBeenCalledWith(['admin','management_viewer']);expect(html).toContain(`/api/billing-payment-evidence?kind=${kind}&amp;month=2026-11`);
});
it('rejects unrelated billing kinds',async()=>{await expect(Billing({searchParams:Promise.resolve({kind:'gym',month:'2026-11'})})).rejects.toThrow('not found');});
