// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({pdf:vi.fn()}));
vi.mock('./official-receipt-archive',()=>({getOfficialReceiptPdf:mocks.pdf}));
vi.mock('./supabase/admin',()=>({createAdminClient:vi.fn()}));
import {loadBillingPaymentEvidence} from './billing-payment-evidence';
let query:Record<string,ReturnType<typeof vi.fn>>;
let allocationQuery:Record<string,ReturnType<typeof vi.fn>>;
const download=vi.fn();
const receipt={id:'receipt-1',kind:'rental',payer:'Company A',receipt_no:'KLGCR/2600001',paid_on:'2026-11-03',description:'2026-10 - INV1; 2026-11 - INV2',amount:200,proof_path:'payments/saved/proof.pdf'};
let db:Parameters<typeof loadBillingPaymentEvidence>[2];
beforeEach(()=>{
 vi.clearAllMocks();query=Object.fromEntries(['select','eq','in','gte','lt','order','range'].map(k=>[k,vi.fn()]));
 Object.values(query).forEach(fn=>fn.mockReturnValue(query));query.range.mockResolvedValue({data:[receipt],error:null});
 allocationQuery=Object.fromEntries(['select','in','order','range'].map(k=>[k,vi.fn()]));Object.values(allocationQuery).forEach(fn=>fn.mockReturnValue(allocationQuery));allocationQuery.range.mockResolvedValue({data:[],error:null});
 mocks.pdf.mockResolvedValue(Buffer.from('%PDF-original'));download.mockResolvedValue({data:new Blob(['%PDF-bank'],{type:'application/pdf'}),error:null});
 db={from:vi.fn().mockImplementation(table=>table==='official_receipts'?query:allocationQuery),storage:{from:vi.fn().mockReturnValue({download})}} as unknown as typeof db;
});
it('uses payment date and exact billing proof, retaining a multi-month receipt once',async()=>{
 const entries=await loadBillingPaymentEvidence('rental','2026-11',db);
 expect(entries).toHaveLength(1);expect(entries[0]).toMatchObject({full_name:'Company A',amount:200,member_reference:receipt.description});
 expect(query.in).toHaveBeenCalledWith('kind',['rental','billing']);expect(query.gte).toHaveBeenCalledWith('paid_on','2026-11-01');expect(query.lt).toHaveBeenCalledWith('paid_on','2026-12-01');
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

const combined={...receipt,id:'combined-receipt',kind:'billing',payer:'EMMA OMAR ENTERPRISE',receipt_no:'KLGCR/2600034',amount:1515.70,description:'Original combined payment details'};
const allocation=(kind:string,amount:number,run_id=kind,line_index=0)=>({receipt_id:combined.id,run_id,line_index,amount,billing_preview_runs:{kind}});
it('includes a combined payment once per category using allocated shares and unchanged original documents',async()=>{
 query.range.mockResolvedValue({data:[combined],error:null});allocationQuery.range.mockResolvedValue({data:[allocation('rental',1000),allocation('utility',515.70)],error:null});
 const rental=await loadBillingPaymentEvidence('rental','2026-11',db),utility=await loadBillingPaymentEvidence('utility','2026-11',db);
 expect(rental).toHaveLength(1);expect(utility).toHaveLength(1);expect(rental[0]).toMatchObject({id:combined.id,receipt_no:combined.receipt_no,amount:1000,member_reference:expect.stringContaining('Rental allocation RM 1000.00 of combined Receipt RM 1515.70')});expect(utility[0]).toMatchObject({amount:515.70,member_reference:expect.stringContaining('Utilities allocation RM 515.70 of combined Receipt RM 1515.70')});
 expect(rental[0].amount!+utility[0].amount!).toBe(1515.70);expect(mocks.pdf).toHaveBeenNthCalledWith(1,combined,db);expect(mocks.pdf).toHaveBeenNthCalledWith(2,combined,db);expect(download).toHaveBeenCalledWith(combined.proof_path);
});
it('sums several invoice allocations of one type without duplicating a combined bank payment',async()=>{
 query.range.mockResolvedValue({data:[combined]});allocationQuery.range.mockResolvedValue({data:[allocation('rental',600,'rental-1'),allocation('rental',400,'rental-2'),allocation('utility',515.70)]});
 const entries=await loadBillingPaymentEvidence('rental','2026-11',db);expect(entries).toHaveLength(1);expect(entries[0].amount).toBe(1000);expect(mocks.pdf).toHaveBeenCalledOnce();expect(download).toHaveBeenCalledOnce();
});
it('uses structured allocation amounts rather than parsing editable description text',async()=>{
 query.range.mockResolvedValue({data:[{...combined,description:'Utilities RM 1515.70 (incorrect summary text)'}]});allocationQuery.range.mockResolvedValue({data:[allocation('rental',1000),allocation('utility',515.70)]});expect((await loadBillingPaymentEvidence('rental','2026-11',db))[0].amount).toBe(1000);
});
it.each([
 ['missing',[]],
 ['short total',[allocation('rental',1000),allocation('utility',500)]],
 ['duplicate',[allocation('rental',500),allocation('rental',500),allocation('utility',515.70)]],
 ['missing run',[{...allocation('rental',1000),billing_preview_runs:null},allocation('utility',515.70)]],
 ['unknown kind',[allocation('other',1000),allocation('utility',515.70)]],
 ['fractional cents',[allocation('rental',1000.001),allocation('utility',515.699)]],
 ['foreign receipt',[{...allocation('rental',1000),receipt_id:'another'},allocation('utility',515.70)]],
])('blocks incomplete or inconsistent combined allocations: %s',async(_label,data)=>{
 query.range.mockResolvedValue({data:[combined]});allocationQuery.range.mockResolvedValue({data,error:null});await expect(loadBillingPaymentEvidence('rental','2026-11',db)).rejects.toThrow(/needs review/);expect(mocks.pdf).not.toHaveBeenCalled();expect(download).not.toHaveBeenCalled();
});
it('does not invent a category share for a combined receipt allocated only to the other type',async()=>{
 query.range.mockResolvedValue({data:[combined]});allocationQuery.range.mockResolvedValue({data:[allocation('utility',1515.70)]});expect(await loadBillingPaymentEvidence('rental','2026-11',db)).toEqual([]);expect(mocks.pdf).not.toHaveBeenCalled();
});
it('blocks an allocation query failure before preparing or downloading original evidence',async()=>{
 query.range.mockResolvedValue({data:[combined]});allocationQuery.range.mockResolvedValue({error:{message:'unavailable'}});await expect(loadBillingPaymentEvidence('rental','2026-11',db)).rejects.toThrow('combined billing payment allocations');expect(mocks.pdf).not.toHaveBeenCalled();
});
