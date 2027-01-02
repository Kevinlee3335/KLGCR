// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
import {PDFDocument} from 'pdf-lib';
const mocks=vi.hoisted(()=>({profile:vi.fn(),from:vi.fn(),select:vi.fn(),eq:vi.fn(),maybeSingle:vi.fn()}));
vi.mock('@/lib/auth',()=>({getSessionProfile:mocks.profile}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({from:mocks.from})}));
import {GET} from './route';
const id='9c48d976-c28d-4b08-8ccf-39c3679381ab';
const request=(priv=false)=>new Request('https://example.test/api/ai-management/reports/'+id+(priv?'?private=1':''));
const params={params:Promise.resolve({id})};
beforeEach(async()=>{
 vi.resetAllMocks();mocks.profile.mockResolvedValue({role:'admin',username:'other-admin',is_super_admin:false});
 const pdf=await PDFDocument.create();pdf.addPage();const bytes=Buffer.from(await pdf.save()).toString('base64');
 mocks.from.mockReturnValue({select:mocks.select});mocks.select.mockReturnValue({eq:mocks.eq});mocks.eq.mockReturnValue({maybeSingle:mocks.maybeSingle});
 mocks.maybeSingle.mockResolvedValue({error:null,data:{kind:'daily',period_start:'2026-12-22',pdf_base64:bytes,private_pdf_base64:bytes}});
});
it('denies unauthenticated and non-admin download before DB access',async()=>{
 mocks.profile.mockResolvedValue(null);expect((await GET(request(),params)).status).toBe(401);
 mocks.profile.mockResolvedValue({role:'viewer'});expect((await GET(request(),params)).status).toBe(403);
 expect(mocks.from).not.toHaveBeenCalled();
});
it('regular admin can download actual public PDF but cannot read private bytes',async()=>{
 const response=await GET(request(),params);expect(response.status).toBe(200);expect(response.headers.get('Content-Type')).toBe('application/pdf');
 expect((await PDFDocument.load(await response.arrayBuffer())).getPageCount()).toBe(1);
 expect(mocks.select).toHaveBeenCalledExactlyOnceWith('kind,period_start,pdf_base64');
 expect((await GET(request(true),params)).status).toBe(403);
 mocks.profile.mockResolvedValue({role:'admin',username:'other-admin',is_super_admin:true});expect((await GET(request(true),params)).status).toBe(403);
 expect(mocks.select).toHaveBeenCalledTimes(1);
});
it('only designated Super Admin can download private PDF',async()=>{
 mocks.profile.mockResolvedValue({role:'admin',username:'kevinlee3335',is_super_admin:true});
 expect((await GET(request(true),params)).status).toBe(200);
 expect(mocks.select).toHaveBeenCalledExactlyOnceWith('kind,period_start,private_pdf_base64');
});
