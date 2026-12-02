// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
const mocks=vi.hoisted(()=>({gateway:vi.fn(),pdf:vi.fn(),evidence:vi.fn(),load:vi.fn(),db:vi.fn(),push:vi.fn(),verification:vi.fn()}));
vi.mock('./billing-mail',()=>({gmailGateway:mocks.gateway}));
vi.mock('./supabase/admin',()=>({createAdminClient:mocks.db}));
vi.mock('./gym-report-pdf',()=>({gymReportPdf:mocks.pdf}));
vi.mock('./membership-payment-evidence',()=>({loadMembershipPaymentEvidence:mocks.load}));
vi.mock('./membership-payment-evidence-pdf',()=>({membershipPaymentEvidencePdf:mocks.evidence}));
vi.mock('./document-review-notifications',()=>({dispatchDocumentReviewPushes:mocks.push}));
vi.mock('./document-review',()=>({documentVerification:mocks.verification}));
import {deliverGymReport} from './gym-report-delivery';
import {BILLING_APPROVER_ID} from './billing-approval';
import {BILLING_MAIL_TO,BILLING_MAIL_FROM} from './billing-mail-settings';
let report:Record<string,unknown>;let updates:unknown[];
const id='00000000-0000-4000-8000-000000000001';
const hash=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
beforeEach(()=>{
 vi.resetAllMocks();updates=[];
 report={id,kind:'payments',month:'2026-11-01',snapshot:[{id:'ledger'}],approved_at:'2026-12-01T04:00:00Z',approver:BILLING_APPROVER_ID,sent_at:null,verifications:[]};
 mocks.pdf.mockResolvedValue(Buffer.from('%PDF-1.7 summary'));
 mocks.evidence.mockResolvedValue(Buffer.from('%PDF-1.7 receipt proof'));
 mocks.load.mockResolvedValue([{id:'ledger'}]);mocks.push.mockResolvedValue(undefined);
 mocks.db.mockReturnValue({from:()=>({select:()=>({eq:()=>({single:async()=>({data:report,error:null})})}),update:(value:unknown)=>{updates.push(value);return {eq:async()=>({error:null})};}})});
 mocks.gateway.mockImplementation(async(payload)=>payload.action==='gym-payments-capabilities'
  ? {ok:true,sender:BILLING_MAIL_FROM,capabilities:['paymentEvidencePdfs','idempotency']}
  : {ok:true,status:'sent',key:payload.key,sender:BILLING_MAIL_FROM,to:payload.to,sentAt:'2026-12-01T04:01:00Z',attachmentHashes:payload.attachments?.map((a:{sha256:string})=>a.sha256)});
});
it('sends Joey the approved list and visible evidence in the same email, checking both attachment hashes before recording delivery',async()=>{
 await deliverGymReport(id);
 const payload=mocks.gateway.mock.calls[1][0];
 expect(payload).toMatchObject({action:'gym-payments-send',key:'membership_'+id,to:BILLING_MAIL_TO,from:BILLING_MAIL_FROM});
 expect(payload.attachments).toEqual([{fileName:'Monthly Payment List - 2026-11.pdf',pdfBase64:Buffer.from('%PDF-1.7 summary').toString('base64'),sha256:hash(Buffer.from('%PDF-1.7 summary'))},{fileName:'Monthly Payment Supporting Documents - 2026-11.pdf',pdfBase64:Buffer.from('%PDF-1.7 receipt proof').toString('base64'),sha256:hash(Buffer.from('%PDF-1.7 receipt proof'))}]);
 expect(mocks.load).toHaveBeenCalledWith('2026-11',report.snapshot,mocks.db.mock.results[0].value);
 expect(updates).toEqual([{sent_at:'2026-12-01T04:01:00Z'}]);
});
it('does not resend already sent reports, nor load or send evidence without James approval',async()=>{
 report.sent_at='2026-12-01T04:01:00Z';await deliverGymReport(id);
 expect(mocks.gateway).not.toHaveBeenCalled();expect(mocks.load).not.toHaveBeenCalled();
 report.sent_at=null;report.approver='another';await expect(deliverGymReport(id)).rejects.toThrow('James');
 expect(mocks.gateway).not.toHaveBeenCalled();
});
it('leaves delivery pending when the deployed gateway lacks the new capability',async()=>{
 mocks.gateway.mockResolvedValue({ok:true,sender:BILLING_MAIL_FROM,capabilities:['financePdf']});
 await expect(deliverGymReport(id)).rejects.toThrow('gateway');
 expect(mocks.gateway).toHaveBeenCalledTimes(1);expect(updates).toEqual([]);expect(mocks.load).not.toHaveBeenCalled();
});
it('never falls back to a summary-only mail when evidence cannot be loaded or built',async()=>{
 mocks.load.mockRejectedValue(Error('Unavailable evidence'));
 await expect(deliverGymReport(id)).rejects.toThrow('Unavailable evidence');
 expect(mocks.gateway).toHaveBeenCalledTimes(1);expect(updates).toEqual([]);
});
it.each(['missing-hash','wrong-hash','wrong-recipient','uncertain'])('does not mark an unconfirmed %s delivery as sent',async(mode)=>{
 const initial=mocks.gateway.getMockImplementation()!;
 mocks.gateway.mockImplementation(async(payload)=>{
  const result=await initial(payload);
  if(payload.action==='gym-payments-send'){
   if(mode==='missing-hash')delete result.attachmentHashes;
   if(mode==='wrong-hash')result.attachmentHashes=['wrong'];
   if(mode==='wrong-recipient')result.to='someone@example.invalid';
   if(mode==='uncertain')result.status='uncertain';
  }return result;
 });
 await expect(deliverGymReport(id)).rejects.toThrow('not been confirmed');expect(updates).toEqual([]);
});
it('keeps oversized packages pending without sending a partial message',async()=>{
 mocks.evidence.mockResolvedValue(Buffer.alloc(12_000_001));
 await expect(deliverGymReport(id)).rejects.toThrow('size limit');expect(mocks.gateway).toHaveBeenCalledTimes(1);expect(updates).toEqual([]);
});
it('retains the existing single report committee email',async()=>{
 report.kind='committee';await deliverGymReport(id);
 expect(mocks.gateway).toHaveBeenCalledTimes(1);
 expect(mocks.gateway).toHaveBeenCalledWith(expect.objectContaining({action:'finance-send',to:BILLING_MAIL_TO,fileName:'Sports Committee Report - 2026-11.pdf'}),25000);
 expect(mocks.load).not.toHaveBeenCalled();expect(updates).toHaveLength(1);
});
