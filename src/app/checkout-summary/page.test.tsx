import {render,screen} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({requireRole:vi.fn(),admin:vi.fn(),query:vi.fn(),table:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireRole:mocks.requireRole}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:mocks.admin}));
vi.mock('@/components/checkout-summary-frame',()=>({CheckoutSummaryFrame:()=>null}));
vi.mock('@/components/checkout-summary-refresh',()=>({SummaryRefresh:()=>null}));
vi.mock('@/components/logout-form',()=>({LogoutForm:()=>null}));
vi.mock('@/components/checkout-summary-table',()=>({CheckoutSummaryTable:(props:unknown)=>{mocks.table(props);return <p>Summary table</p>;}}));
import Page from './page';
beforeEach(()=>{
 vi.clearAllMocks();mocks.requireRole.mockResolvedValue({full_name:'UTMSPACE',role:'checkout_viewer'});
 const chain={select:vi.fn().mockReturnThis(),is:vi.fn().mockReturnThis(),order:vi.fn().mockReturnThis(),range:mocks.query};
 mocks.admin.mockReturnValue({from:vi.fn(()=>chain)});
 mocks.query.mockResolvedValue({data:[{id:'room',room_no:'B101',status:'ready_for_occupancy',created_at:'2026-12-03',blocks:{code:'B'},utmspace_pdf_source:{source:'UTMSPACE PDF',filename:'private-import.pdf',fileHash:'secret'},inspection_notes:'private note',inspection_checklist:{cost:999},checkout_defects:[{id:'defect',description:'Floor dirty',status:'open',work_scope:'housekeeping',utmspace_pdf_source:{originalItem:'Kebersihan Lantai',photo:'private-photo',originalFinding:'bersihkan'}}]}],error:null});
});
it('authorizes first and passes only status findings without private sources, notes, photos or finance',async()=>{
 render(await Page({searchParams:Promise.resolve({})}));
 expect(mocks.requireRole).toHaveBeenCalledWith(['admin','checkout_viewer']);
 expect(screen.getByText('Summary table')).toBeInTheDocument();
 expect(mocks.table.mock.calls[0][0].reports[0]).toMatchObject({roomStatus:'ready_for_occupancy',filename:null,defects:[{description:'Floor dirty',completed:true}]});
 const payload=JSON.stringify(mocks.table.mock.calls[0]);
 for(const secret of ['private-import.pdf','private note','private-photo','secret','999'])expect(payload).not.toContain(secret);
 expect(screen.queryByText('Back to inspection Summary')).toBeNull();
});
it('does not fetch privileged data when authentication or role authorization fails',async()=>{
 mocks.requireRole.mockRejectedValue(new Error('redirect'));
 await expect(Page({searchParams:Promise.resolve({})})).rejects.toThrow('redirect');expect(mocks.admin).not.toHaveBeenCalled();
});
it('shows a load error instead of presenting partial results as current',async()=>{
 mocks.query.mockResolvedValue({data:null,error:{message:'database unavailable'}});
 render(await Page({searchParams:Promise.resolve({})}));expect(screen.getByRole('alert')).toHaveTextContent('Could not load current status');expect(mocks.table).not.toHaveBeenCalled();
});
