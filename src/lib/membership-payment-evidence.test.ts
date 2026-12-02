// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import type { PaymentListRow } from './membership-payment-list';
const mocks=vi.hoisted(()=>({db:vi.fn(),receipt:vi.fn(),deposit:vi.fn()}));
vi.mock('./supabase/admin',()=>({createAdminClient:mocks.db}));
vi.mock('./official-receipt',()=>({financialPdf:mocks.receipt}));
vi.mock('./deposit-document-pdf',()=>({depositReceiptPdf:mocks.deposit}));
import {loadMembershipPaymentEvidence,readMonthlyPaymentEvidenceRows} from './membership-payment-evidence';
const id='10000000-0000-4000-8000-000000000001';
const pid='20000000-0000-4000-8000-000000000001';
const mid='30000000-0000-4000-8000-000000000001';
const row:PaymentListRow={id,collected_on:'2026-11-02',full_name:'SNAPSHOT NAME',member_reference:'GYM26-9',member_type:'outsider',source:'system',approved_at:'2026-11-02T04:00:00Z',amount:40,receipt_no:'KLGCR/2600009',kind:'renewal'};
const proofPath='40000000-0000-4000-8000-000000000001/proof.png';
const payment={id:pid,member_id:mid,status:'approved',kind:'renewal',period_start:'2026-11-01',receipt_path:proofPath};
const receipt={id:'receipt',source_key:'gym:'+pid,receipt_no:row.receipt_no,kind:'gym',paid_on:row.collected_on,payer:row.full_name,email:'member@example.test',amount:40,description:'Gym renewal - 2026-11',bank_reference:'',proof_path:proofPath,issuer_signature:{strokes:[[[0,0],[1,1]]]},emailed_at:null,email_error:null};
type Query={table:string;selection?:string;filters:[string,string,unknown][];range?:[number,number]};
function database(data:Record<string,readonly unknown[]>={}){
 const queries:Query[]=[];const download=vi.fn().mockResolvedValue({data:new Blob(['proof bytes'],{type:'image/png'}),error:null});
 const db={from(table:string){
  const q:Query={table,filters:[]};queries.push(q);const chain:Record<string,unknown>={};
  chain.select=(s:string)=>{q.selection=s;return chain;};
  for(const op of ['in','is','gte','lt','eq'])chain[op]=(key:string,value:unknown)=>{q.filters.push([op,key,value]);return chain;};
  chain.order=()=>chain;
  chain.range=(start:number,end:number)=>{q.range=[start,end];return chain;};
  chain.then=(resolve:(v:unknown)=>unknown,reject:(e:unknown)=>unknown)=>{
   let rows=data[table]||[];
   for(const [op,key,value] of q.filters)if(op==='in')rows=rows.filter(r=>(value as unknown[]).includes((r as Record<string,unknown>)[key]));
   if(q.range)rows=rows.slice(q.range[0],q.range[1]+1);
   return Promise.resolve({data:rows,error:null}).then(resolve,reject);
  };return chain;
 },storage:{from:vi.fn((bucket:string)=>({download:(path:string)=>download(bucket,path)}))}};
 mocks.db.mockReturnValue(db);return {db,queries,download};
}
const fixture=()=>({'membership_payment_ledger':[{id,payment_id:pid,source:'system',kind:'renewal'}],membership_payments:[payment],official_receipts:[receipt]});
beforeEach(()=>{vi.clearAllMocks();mocks.receipt.mockResolvedValue(Buffer.from('original official receipt'));mocks.deposit.mockResolvedValue(Buffer.from('deposit receipt'));});
it('uses exact snapshot ledger/payment/source key and the same saved official receipt as the original member email',async()=>{
 const f=database(fixture());const [entry]=await loadMembershipPaymentEvidence('2026-11',[row]);
 expect(entry).toMatchObject({id,full_name:'SNAPSHOT NAME',receipt_no:row.receipt_no,member_reference:row.member_reference,originalReceipt:{mimeType:'application/pdf'}});
 expect(Buffer.from(entry.originalReceipt!.bytes).toString()).toBe('original official receipt');
 expect(Buffer.from(entry.paymentProof!.bytes).toString()).toBe('proof bytes');
 expect(mocks.receipt).toHaveBeenCalledExactlyOnceWith({receipt});
 expect(f.download).toHaveBeenCalledWith('membership-receipts',proofPath);
 expect(f.queries.find(q=>q.table==='official_receipts')?.filters).toContainEqual(['in','source_key',['gym:'+pid]]);
 expect(f.queries.some(q=>q.table==='memberships')).toBe(false);
 // Seven genuine historical renewals use UUID folders other than the member id.
 expect(proofPath.startsWith(mid+'/')).toBe(false);
});
it('keeps snapshot rows when their ledger was later hidden and never replaces them with the live monthly list',async()=>{
 const f=database(fixture());await loadMembershipPaymentEvidence('2026-11',[row]);
 expect(f.queries[0].filters).toEqual([['in','id',[id]]]);
 expect(f.queries.some(q=>q.filters.some(([op])=>op==='gte'||op==='lt'||op==='is'))).toBe(false);
});
it('retains legacy imported entries with explicit absent original files instead of inventing receipts or using a current member match',async()=>{
 const f=database({membership_payment_ledger:[{id,payment_id:null,source:'legacy',kind:null}]});
 expect(await loadMembershipPaymentEvidence('2026-11',[{...row,source:'legacy'}])).toEqual([expect.objectContaining({id,originalReceipt:null,paymentProof:null})]);
 expect(mocks.receipt).not.toHaveBeenCalled();expect(f.download).not.toHaveBeenCalled();expect(f.queries).toHaveLength(1);
});
it.each([
 ['receipt number', {official_receipts:[{...receipt,receipt_no:'WRONG'}]}],
 ['receipt date', {official_receipts:[{...receipt,paid_on:'2026-11-03'}]}],
 ['receipt amount', {official_receipts:[{...receipt,amount:41}]}],
 ['payment status', {membership_payments:[{...payment,status:'pending_verification'}]}],
 ['payment kind', {membership_payments:[{...payment,kind:'other'}]}],
 ['proof linkage', {membership_payments:[{...payment,receipt_path:'another/proof.png'}]}],
 ['missing official receipt', {official_receipts:[]}],
 ['missing payment', {membership_payments:[]}],
] as const)('blocks mismatched %s evidence before storage or email',async(_label,change)=>{
 const f=database({...fixture(),...change});await expect(loadMembershipPaymentEvidence('2026-11',[row])).rejects.toThrow();
 expect(f.download).not.toHaveBeenCalled();
});
it('does not label an unavailable or empty saved proof as a genuine missing legacy attachment',async()=>{
 const f=database(fixture());f.download.mockResolvedValueOnce({data:null,error:{message:'not found'}});
 await expect(loadMembershipPaymentEvidence('2026-11',[row])).rejects.toThrow('Unable to open');
 f.download.mockResolvedValueOnce({data:new Blob([]),error:null});
 await expect(loadMembershipPaymentEvidence('2026-11',[row])).rejects.toThrow('empty');
});
it('keeps a genuinely unrecorded proof absent and does not fabricate or add a later issuer signature',async()=>{
 database({...fixture(),membership_payments:[{...payment,receipt_path:null}],official_receipts:[{...receipt,proof_path:null,issuer_signature:null}]});
 const [entry]=await loadMembershipPaymentEvidence('2026-11',[row]);expect(entry.paymentProof).toBeNull();
 expect(mocks.receipt).toHaveBeenCalledWith({receipt:expect.objectContaining({issuer_signature:null})});
});
it('rejects remote URLs and traversal stored in a proof path without fetching them',async()=>{
 for(const path of ['https://example.test/x','../secret','/absolute','id\\escape']){
  const f=database({...fixture(),membership_payments:[{...payment,receipt_path:path}],official_receipts:[{...receipt,proof_path:path}]});
  await expect(loadMembershipPaymentEvidence('2026-11',[row])).rejects.toThrow('storage reference');expect(f.download).not.toHaveBeenCalled();
 }
});
it('reuses exact archived cash-deposit PDF with no bank proof and no storage mutation',async()=>{
 const deposit={id,receipt_no:'KLGDR-2600001',source_module:'gym',received_on:row.collected_on,amount:10,pdf_path:`receipts/${id}.pdf`};
 const f=database({membership_payment_ledger:[{id,payment_id:null,source:'manual',kind:'access_card_deposit'}],deposit_receipts:[deposit]});
 const [entry]=await loadMembershipPaymentEvidence('2026-11',[{...row,amount:10,receipt_no:deposit.receipt_no}]);
 expect(entry.originalReceipt).not.toBeNull();expect(entry.paymentProof).toBeNull();expect(f.download).toHaveBeenCalledExactlyOnceWith('deposit-documents',deposit.pdf_path);expect(mocks.deposit).not.toHaveBeenCalled();
});
it('renders an unarchived deposit using its original saved fields without creating or mutating a document',async()=>{
 const deposit={id,receipt_no:'KLGDR-2600001',source_module:'gym',received_on:row.collected_on,amount:'10.00',pdf_path:null};
 const f=database({membership_payment_ledger:[{id,payment_id:null,source:'manual',kind:'access_card_deposit'}],deposit_receipts:[deposit]});
 await loadMembershipPaymentEvidence('2026-11',[{...row,amount:10,receipt_no:deposit.receipt_no}]);
 expect(mocks.deposit).toHaveBeenCalledExactlyOnceWith({...deposit,amount:10});expect(f.download).not.toHaveBeenCalled();
});
it('does not resolve duplicate, malformed, wrong-month or missing snapshot IDs',async()=>{
 const f=database(fixture());
 for(const rows of [[row,row],[{...row,id:'bad'}],[{...row,collected_on:'2026-12-01'}]])await expect(loadMembershipPaymentEvidence('2026-11',rows)).rejects.toThrow('snapshot');
 expect(f.queries).toHaveLength(0);
 database({});await expect(loadMembershipPaymentEvidence('2026-11',[row])).rejects.toThrow('ledger reference');
});
it('reads the live approval-date month with private-hidden exclusions and full pagination',async()=>{
 const rows=Array.from({length:501},(_,n)=>({...row,id:'live-'+n}));const f=database({membership_payment_ledger:rows});
 expect(await readMonthlyPaymentEvidenceRows('2026-11')).toHaveLength(501);
 expect(f.queries.map(q=>q.range)).toEqual([[0,499],[500,999]]);
 for(const q of f.queries){expect(q.filters).toContainEqual(['is','deleted_at',null]);expect(q.filters).toContainEqual(['gte','collected_on','2026-11-01']);expect(q.filters).toContainEqual(['lt','collected_on','2026-12-01']);}
});
