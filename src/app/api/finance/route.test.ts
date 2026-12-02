// @vitest-environment node
import {NextRequest} from 'next/server';
import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({profile:vi.fn(),db:vi.fn(),archive:vi.fn(),send:vi.fn(),email:vi.fn(),render:vi.fn()}));
vi.mock('@/lib/auth',()=>({getSessionProfile:mocks.profile}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:mocks.db}));
vi.mock('@/lib/official-receipt-archive',()=>({getOfficialReceiptPdf:mocks.archive}));
vi.mock('@/lib/official-receipt',()=>({financialPdf:mocks.render}));
vi.mock('@/lib/finance-mail',()=>({emailOfficialReceipt:mocks.email,sendFinancePdf:mocks.send}));
vi.mock('@/lib/billing-mail',()=>({gmailGateway:vi.fn()}));
vi.mock('@/lib/billing-document-queries',()=>({loadBillingAccountDirectory:vi.fn(),loadBillingDocumentRecords:vi.fn()}));
import {GET,POST} from './route';
const id='00000000-0000-4000-8000-000000000001';
const receipt={id,receipt_no:'KLGCR/2600001',kind:'gym',proof_path:'private/proof.pdf'};
let db:{from:ReturnType<typeof vi.fn>},query:Record<string,ReturnType<typeof vi.fn>>;
beforeEach(()=>{
 vi.resetAllMocks();mocks.profile.mockResolvedValue({role:'admin'});query=Object.fromEntries(['select','eq','single','maybeSingle'].map(k=>[k,vi.fn()]));query.select.mockReturnValue(query);query.eq.mockReturnValue(query);query.single.mockResolvedValue({data:receipt});query.maybeSingle.mockResolvedValue({data:receipt});db={from:vi.fn().mockReturnValue(query)};mocks.db.mockReturnValue(db);mocks.archive.mockResolvedValue(Buffer.from('%PDF-original-archived'));
});
it.each([`receipt=${id}`,'number=KLGCR%2F2600001'])('reads the issued archive by exact receipt identity without rendering or emailing: %s',async scope=>{
 const r=await GET(new NextRequest('https://example.invalid/api/finance?'+scope));expect(r.status).toBe(200);expect(await r.text()).toBe('%PDF-original-archived');expect(mocks.archive).toHaveBeenCalledWith(receipt,db);expect(mocks.render).not.toHaveBeenCalled();expect(mocks.email).not.toHaveBeenCalled();expect(mocks.send).not.toHaveBeenCalled();expect(r.headers.get('cache-control')).toBe('no-store');expect(r.headers.get('content-type')).toBe('application/pdf');
});
it.each([null,{role:'cleaner'}])('rejects unauthorized reads before archive lookup',async profile=>{
 mocks.profile.mockResolvedValue(profile);expect((await GET(new NextRequest('https://example.invalid/api/finance?receipt='+id))).status).toBe(403);expect(mocks.archive).not.toHaveBeenCalled();expect(mocks.db).not.toHaveBeenCalled();
});
it('does not regenerate a receipt after an archive validation failure',async()=>{
 mocks.archive.mockRejectedValue(Error('Original receipt archive needs review'));const r=await GET(new NextRequest('https://example.invalid/api/finance?receipt='+id));expect(r.status).toBe(400);expect(mocks.render).not.toHaveBeenCalled();expect(mocks.email).not.toHaveBeenCalled();
});

it('repairs an interrupted archive attempt when an existing payment is retried without issuing or emailing again',async()=>{
 const form=new FormData();for(const [key,value] of Object.entries({id,kind:'rental',account:'company',date:'2026-12-02',email:'accounts@example.invalid',reference:'',allocations:JSON.stringify([{run_id:id,line_index:0,amount:40}])}))form.set(key,value);
 const r=await POST(new NextRequest('https://example.invalid/api/finance',{method:'POST',headers:{origin:'https://example.invalid'},body:form}));expect(r.status).toBe(200);expect(mocks.archive).toHaveBeenCalledWith(receipt,db);expect(mocks.render).not.toHaveBeenCalled();expect(mocks.email).not.toHaveBeenCalled();expect(mocks.send).not.toHaveBeenCalled();
});
