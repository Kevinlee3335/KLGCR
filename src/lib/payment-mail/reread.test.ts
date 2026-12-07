// @vitest-environment node
import {createHash} from 'node:crypto';
import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({rpc:vi.fn(),download:vi.fn(),item:vi.fn(),extract:vi.fn(),attachments:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({rpc:mocks.rpc,storage:{from:()=>({download:mocks.download})},from:()=>({select(){return this},eq:mocks.attachments})})}));
vi.mock('./queries',async original=>({...await original<typeof import('./queries')>(),loadPaymentMailItem:mocks.item}));
vi.mock('./extract',async original=>({...await original<typeof import('./extract')>(),extractPaymentAttachment:mocks.extract}));
import {rereadPaymentProof} from './reread';
const id='00000000-0000-4000-8000-000000000001',proofId='00000000-0000-4000-8000-000000000002',requestId='00000000-0000-4000-8000-000000000003';
const bytes=Buffer.from([255,216,255,1]),hash=createHash('sha256').update(bytes).digest('hex');
const item={id,subject:'September payment',body_text:'',attachments:[{id:proofId,status:'ready',mime_type:'image/jpeg',content_hash:hash,size_bytes:bytes.length,storage_path:`payment-mail/${id}/${hash}.jpg`}]};
beforeEach(()=>{vi.clearAllMocks();mocks.item.mockResolvedValue(item);mocks.download.mockResolvedValue({data:new Blob([bytes])});mocks.rpc.mockImplementation(async(name:string)=>({data:name==='begin_payment_mail_read'?'claimed':'completed'}));mocks.attachments.mockResolvedValue({data:[{id:proofId,extraction_details:{source:'unavailable'}}]});mocks.extract.mockResolvedValue({source:'ai',classification:'payment_proof',confidence:'high',amount:107.7,paidOn:'2026-12-01',reference:'REFERENCE',currency:'MYR',bankStatus:'successful',evidenceText:'RM107.70',invoiceNumbers:[],reviewReasons:[]});});
it('reads original verified bytes and writes suggestions through the guarded audit RPC only',async()=>{
 const r=await rereadPaymentProof('admin',{id,proofId,requestId});expect(r.reading).toBe('completed');expect(mocks.extract).toHaveBeenCalledWith({bytes,mimeType:'image/jpeg',actorId:'admin'});
 expect(mocks.rpc.mock.calls.map(([name])=>name)).toEqual(['begin_payment_mail_read','finish_payment_mail_read']);
 expect(mocks.rpc.mock.calls[1][1]).toMatchObject({p_summary:{suggested_amount:107.7,status:'pending_verification'}});
});
it('refuses changed proof bytes before AI and preserves old suggestions',async()=>{
 mocks.download.mockResolvedValue({data:new Blob([Buffer.from([255,216,255,2])])});
 await expect(rereadPaymentProof('admin',{id,proofId,requestId})).rejects.toThrow('integrity');expect(mocks.extract).not.toHaveBeenCalled();
 expect(mocks.rpc.mock.calls[1][1]).toMatchObject({p_extraction:null,p_summary:null,p_issue:expect.any(String)});
});
it('reuses completed request IDs without downloading or spending AI again',async()=>{
 mocks.rpc.mockResolvedValue({data:'completed'});expect((await rereadPaymentProof('admin',{id,proofId,requestId})).reading).toBe('completed');expect(mocks.download).not.toHaveBeenCalled();expect(mocks.extract).not.toHaveBeenCalled();
});
