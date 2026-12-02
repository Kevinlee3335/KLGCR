// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
import {documentReviewers} from '@/lib/document-review-status';
const mocks=vi.hoisted(()=>({role:vi.fn(),admin:vi.fn(),rpc:vi.fn(),signature:vi.fn(),after:vi.fn(),revalidate:vi.fn(),session:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireRole:mocks.role}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:mocks.admin}));
vi.mock('@/lib/supabase/server',()=>({createClient:mocks.session}));
vi.mock('@/lib/supplier-quotation-review-signature',()=>({supplierQuotationReviewSignature:mocks.signature}));
vi.mock('next/server',()=>({after:mocks.after}));
vi.mock('next/cache',()=>({revalidatePath:mocks.revalidate}));
vi.mock('@/lib/compliance-approval-delivery',()=>({dispatchComplianceApprovalEmail:vi.fn()}));
vi.mock('@/lib/document-review-notifications',()=>({dispatchDocumentReviewPushes:vi.fn()}));
import {reviewSupplierQuotation,supplierDocumentUrl} from './actions';
const id='11111111-1111-4111-8111-111111111111',message='1a22b5de3aa80b48';
const signature={strokes:[[[.1,.2],[.8,.7]]]};
beforeEach(()=>{
  vi.resetAllMocks();mocks.role.mockResolvedValue({id:documentReviewers[1].id,role:'admin'});
  mocks.admin.mockReturnValue({rpc:mocks.rpc});mocks.rpc.mockResolvedValue({data:'review-id',error:null});mocks.signature.mockResolvedValue(signature);
});
it.each([0,1])('captures the single actual verifier signature in the atomic review RPC (%s)',async index=>{
  const actor=documentReviewers[index];mocks.role.mockResolvedValue({id:actor.id,role:'admin'});
  await reviewSupplierQuotation(id,message,'verify');
  expect(mocks.signature).toHaveBeenCalledExactlyOnceWith(actor.id);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('review_signed_supplier_quotation',{
    p_actor_id:actor.id,p_supplier_document_id:id,p_source_message_id:message,p_action:'verify',p_signature:signature,
  });
  expect(mocks.after).toHaveBeenCalledOnce();expect(mocks.revalidate).toHaveBeenCalledWith('/admin');
});
it('captures James own signature when approving',async()=>{
  mocks.role.mockResolvedValue({id:documentReviewers[2].id,role:'admin'});
  await reviewSupplierQuotation(id,message,'approve');
  expect(mocks.signature).toHaveBeenCalledExactlyOnceWith(documentReviewers[2].id);
  expect(mocks.rpc.mock.calls[0][1]).toMatchObject({p_action:'approve',p_signature:signature});
});
it('does not advance or queue mail without saved ink',async()=>{
  mocks.signature.mockRejectedValue(Error('Save your personal E-signature'));
  await expect(reviewSupplierQuotation(id,message,'verify')).rejects.toThrow('E-signature');
  expect(mocks.rpc).not.toHaveBeenCalled();expect(mocks.after).not.toHaveBeenCalled();
});
it.each([
  [documentReviewers[2].id,'verify'],[documentReviewers[1].id,'approve'],['not-reviewer','verify'],
])('rejects a wrong actor/action before reading a signature (%s,%s)',async(actor,action)=>{
  mocks.role.mockResolvedValue({id:actor,role:'admin'});
  await expect(reviewSupplierQuotation(id,message,action as 'verify'|'approve')).rejects.toThrow('assigned reviewer');
  expect(mocks.signature).not.toHaveBeenCalled();expect(mocks.rpc).not.toHaveBeenCalled();
});
it('does not schedule delivery when the signed review transaction fails',async()=>{
  mocks.rpc.mockResolvedValue({data:null,error:{message:'internal'}});
  await expect(reviewSupplierQuotation(id,message,'verify')).rejects.toThrow('Unable to save');
  expect(mocks.after).not.toHaveBeenCalled();
});
it('Open PDF uses the reviewed private route after a quotation is verified',async()=>{
  const document={select:vi.fn(),eq:vi.fn(),single:vi.fn().mockResolvedValue({data:{folder:'Quotation',storage_path:'original.pdf'},error:null})};
  document.select.mockReturnValue(document);document.eq.mockReturnValue(document);
  const review={select:vi.fn(),eq:vi.fn(),in:vi.fn(),order:vi.fn(),limit:vi.fn(),maybeSingle:vi.fn().mockResolvedValue({data:{source_message_id:message},error:null})};
  for(const fn of [review.select,review.eq,review.in,review.order,review.limit])fn.mockReturnValue(review);
  const sign=vi.fn();mocks.session.mockResolvedValue({from:(table:string)=>table==='supplier_mail_documents'?document:review,storage:{from:()=>({createSignedUrl:sign})}});
  expect(await supplierDocumentUrl(id)).toBe(`/api/supplier-mail/documents/${id}?messageId=${message}`);expect(sign).not.toHaveBeenCalled();
});
