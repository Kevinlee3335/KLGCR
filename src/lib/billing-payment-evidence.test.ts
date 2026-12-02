// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({pdf:vi.fn()}));
vi.mock('./official-receipt-archive',()=>({getOfficialReceiptPdf:mocks.pdf}));
vi.mock('./supabase/admin',()=>({createAdminClient:vi.fn()}));
import {loadBillingPaymentEvidence} from './billing-payment-evidence';
let query:Record<string,ReturnType<typeof vi.fn>>;
const download=vi.fn();
const receipt={id:'receipt-1',kind:'rental',payer:'Company A',receipt_no:'KLGCR/2600001',paid_on:'2026-11-03',description:'2026-10 - INV1; 2026-11 - INV2',amount:200,proof_path:'payments/saved/proof.pdf'};
let db:Parameters<typeof loadBillingPaymentEvidence>[2];
beforeEach(()=>{
 vi.clearAllMocks();query=Object.fromEntries(['select','eq','gte','lt','order','range'].map(k=>[k,vi.fn()]));
 Object.values(query).forEach(fn=>fn.mockReturnValue(query));query.range.mockResolvedValue({data:[receipt],error:null});
 mocks.pdf.mockResolvedValue(Buffer.from('%PDF-original'));download.mockResolvedValue({data:new Blob(['%PDF-bank'],{type:'application/pdf'}),error:null});
 db={from:vi.fn().mockReturnValue(query),storage:{from:vi.fn().mockReturnValue({download})}} as unknown as typeof db;
});
it('uses payment date and exact billing proof, retaining a multi-month receipt once',async()=>{
 const entries=await loadBillingPaymentEvidence('rental','2026-11',db);
 expect(entries).toHaveLength(1);expect(entries[0]).toMatchObject({full_name:'Company A',amount:200,member_reference:receipt.description});
 expect(query.eq).toHaveBeenCalledWith('kind','rental');expect(query.gte).toHaveBeenCalledWith('paid_on','2026-11-01');expect(query.lt).toHaveBeenCalledWith('paid_on','2026-12-01');
 expect(db!.storage.from).toHaveBeenCalledWith('billing-payments');expect(download).toHaveBeenCalledWith(receipt.proof_path);expect(mocks.pdf).toHaveBeenCalledWith(receipt,db);
});
it('blocks failed private downloads rather than omitting evidence',async()=>{
 download.mockResolvedValue({error:{message:'failure'}});await expect(loadBillingPaymentEvidence('rental','2026-11',db)).rejects.toThrow('saved payment proof');
});
it('never fetches arbitrary URLs',async()=>{
 query.range.mockResolvedValue({data:[{...receipt,proof_path:'https://private.example/proof'}]});await expect(loadBillingPaymentEvidence('rental','2026-11',db)).rejects.toThrow('storage reference');expect(download).not.toHaveBeenCalled();
});
it('labels missing historical proof without substituting unrelated uploads',async()=>{
 query.range.mockResolvedValue({data:[{...receipt,proof_path:null}]});const entries=await loadBillingPaymentEvidence('rental','2026-11',db);expect(entries[0].paymentProof).toBeNull();expect(download).not.toHaveBeenCalled();
});
it('does not mix categories',async()=>{await expect(loadBillingPaymentEvidence('utility','2026-11',db)).rejects.toThrow('receipt needs review');});
