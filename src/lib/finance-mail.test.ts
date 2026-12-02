// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
import type {OfficialReceipt} from './official-receipt';
const mocks=vi.hoisted(()=>({gateway:vi.fn(),db:vi.fn(),archive:vi.fn()}));
vi.mock('./billing-mail',()=>({gmailGateway:mocks.gateway}));
vi.mock('./supabase/admin',()=>({createAdminClient:mocks.db}));
vi.mock('./official-receipt-archive',()=>({getOfficialReceiptPdf:mocks.archive}));
import {emailOfficialReceipt} from './finance-mail';
const receipt:OfficialReceipt={id:'receipt-id',receipt_no:'KLGCR/2600001',kind:'rental',paid_on:'2026-12-02',payer:'Test company',email:'accounts@example.invalid',amount:40,description:'Rental payment',bank_reference:'',proof_path:null,emailed_at:null,email_error:null};
let query:Record<string,ReturnType<typeof vi.fn>>,db:{from:ReturnType<typeof vi.fn>};
beforeEach(()=>{
 vi.resetAllMocks();query=Object.fromEntries(['update','eq','is'].map(k=>[k,vi.fn()]));query.update.mockReturnValue(query);query.eq.mockReturnValue(query);query.is.mockResolvedValue({error:null});db={from:vi.fn().mockReturnValue(query)};mocks.db.mockReturnValue(db);
 mocks.archive.mockResolvedValue(Buffer.from('%PDF-original-archived'));
 mocks.gateway.mockResolvedValue({ok:true,status:'sent',sender:'klgcr.noreply@gmail.com',to:receipt.email,key:'receipt_'+receipt.id});
});
it('archives before sending and attaches those exact saved original bytes',async()=>{
 await emailOfficialReceipt(receipt);
 expect(mocks.archive).toHaveBeenCalledWith(receipt,db);expect(mocks.archive.mock.invocationCallOrder[0]).toBeLessThan(mocks.gateway.mock.invocationCallOrder[0]);
 expect(mocks.gateway).toHaveBeenCalledWith(expect.objectContaining({action:'finance-send',key:'receipt_'+receipt.id,pdfBase64:Buffer.from('%PDF-original-archived').toString('base64')}),25000);
 expect(query.update).toHaveBeenCalledWith(expect.objectContaining({emailed_at:expect.any(String),email_error:null}));
});
it('attempts the original archive even when no recipient email exists',async()=>{
 await expect(emailOfficialReceipt({...receipt,email:''})).rejects.toThrow('Company email is required');expect(mocks.archive).toHaveBeenCalledTimes(1);expect(mocks.gateway).not.toHaveBeenCalled();expect(query.update).toHaveBeenCalledWith({email_error:'Company email is required'});
});
it('retains the archived receipt when delivery fails and leaves email pending',async()=>{
 mocks.gateway.mockRejectedValue(Error('gateway offline'));await expect(emailOfficialReceipt(receipt)).rejects.toThrow('gateway offline');expect(mocks.archive).toHaveBeenCalledTimes(1);expect(query.update).toHaveBeenCalledWith({email_error:'gateway offline'});expect(query.update).not.toHaveBeenCalledWith(expect.objectContaining({emailed_at:expect.anything()}));
});
it('does not send a new attachment if the issued original could not be archived',async()=>{
 mocks.archive.mockRejectedValue(Error('archive pending'));await expect(emailOfficialReceipt(receipt)).rejects.toThrow('archive pending');expect(mocks.gateway).not.toHaveBeenCalled();expect(query.update).toHaveBeenCalledWith({email_error:'archive pending'});
});
