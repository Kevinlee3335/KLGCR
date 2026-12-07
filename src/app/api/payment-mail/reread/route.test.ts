// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
const mocks=vi.hoisted(()=>({admin:vi.fn(),read:vi.fn()}));
vi.mock('@/lib/payment-mail/queries',async original=>({...await original<typeof import('@/lib/payment-mail/queries')>(),requirePaymentMailAdmin:mocks.admin}));
vi.mock('@/lib/payment-mail/reread',()=>({rereadPaymentProof:mocks.read}));
import {PaymentMailError} from '@/lib/payment-mail/queries';
import {POST} from './route';
const data={id:'00000000-0000-4000-8000-000000000001',proofId:'00000000-0000-4000-8000-000000000002',requestId:'00000000-0000-4000-8000-000000000003'};
const req=(body:unknown=data,origin='https://example.test')=>new NextRequest('https://example.test/api/payment-mail/reread',{method:'POST',headers:{'Content-Type':'application/json',origin},body:JSON.stringify(body)});
beforeEach(()=>{vi.clearAllMocks();mocks.admin.mockResolvedValue({id:'active-admin'});mocks.read.mockResolvedValue({ok:true,reading:'completed'});});
it('requires an active Admin, a same-origin request and only proof identifiers',async()=>{
 mocks.admin.mockRejectedValueOnce(new PaymentMailError('Admin permission required',403));expect((await POST(req())).status).toBe(403);
 expect((await POST(req(data,'https://other.test'))).status).toBe(403);
 expect((await POST(req({...data,action:'verify'}))).status).toBe(400);expect(mocks.read).not.toHaveBeenCalled();
});
it('calls only the suggestion reader without amount, bank confirmation or receipt actions',async()=>{
 const response=await POST(req());expect(response.status).toBe(200);expect(mocks.read).toHaveBeenCalledExactlyOnceWith('active-admin',data);expect(await response.json()).toEqual({ok:true,reading:'completed'});
});
