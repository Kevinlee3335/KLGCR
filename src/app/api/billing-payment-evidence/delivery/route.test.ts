// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({profile:vi.fn(),status:vi.fn(),queue:vi.fn(),deliver:vi.fn(),after:vi.fn()}));
vi.mock('@/lib/auth',()=>({getSessionProfile:mocks.profile}));
vi.mock('@/lib/billing-payment-evidence-delivery',()=>({getBillingPaymentEvidenceDeliveryStatus:mocks.status,queueBillingPaymentEvidenceDelivery:mocks.queue,deliverBillingPaymentEvidenceDelivery:mocks.deliver}));
vi.mock('next/server',async original=>({...await original<typeof import('next/server')>(),after:mocks.after}));
import {GET,POST} from './route';
const url='https://app.example.test/api/billing-payment-evidence/delivery?kind=rental&month=2026-11';
const post=(body:unknown={confirm:true},origin='https://app.example.test',scope=url)=>new Request(scope,{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
beforeEach(()=>{vi.resetAllMocks();mocks.profile.mockResolvedValue({id:'admin-id',role:'admin'});mocks.status.mockResolvedValue({id:null,status:'not_sent',sent_at:null});mocks.queue.mockResolvedValue({id:'delivery-id',status:'pending',sent_at:null});});
it('allows finance readers to check status without queueing any email',async()=>{
 for(const role of ['admin','management_viewer']){mocks.profile.mockResolvedValue({role});const response=await GET(new Request(url));expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('private, no-store');}
 expect(mocks.status).toHaveBeenCalledWith('rental','2026-11');expect(mocks.queue).not.toHaveBeenCalled();expect(mocks.deliver).not.toHaveBeenCalled();
});
it('denies unauthenticated and staff reads and non-admin sends',async()=>{
 for(const profile of [null,{role:'cleaner'},{role:'maintenance'}]){mocks.profile.mockResolvedValue(profile);expect((await GET(new Request(url))).status).toBe(403);expect((await POST(post())).status).toBe(403);}
 mocks.profile.mockResolvedValue({role:'management_viewer'});expect((await POST(post())).status).toBe(403);expect(mocks.queue).not.toHaveBeenCalled();
});
it('validates month/type, same origin and explicit confirmation without recipient overrides',async()=>{
 for(const body of [{},{confirm:false},{confirm:true,to:'someone@example.com'},{confirm:true,actor:'someone'}])expect((await POST(post(body))).status).toBe(400);
 expect((await POST(post({confirm:true},'https://foreign.test'))).status).toBe(403);
 for(const scope of [url.replace('2026-11','2026-13'),url.replace('rental','gym')]){expect((await GET(new Request(scope))).status).toBe(400);expect((await POST(post({confirm:true},'https://app.example.test',scope))).status).toBe(400);}
 expect(mocks.queue).not.toHaveBeenCalled();
});
it('queues the exact month for the signed-in admin and defers transmission',async()=>{
 expect((await POST(post())).status).toBe(202);expect(mocks.queue).toHaveBeenCalledWith('rental','2026-11','admin-id');expect(mocks.deliver).not.toHaveBeenCalled();expect(mocks.after).toHaveBeenCalledOnce();await mocks.after.mock.calls[0][0]();expect(mocks.deliver).toHaveBeenCalledWith('delivery-id');
});
it('keeps already-sent months idempotent and recovers uncertain deliveries with the original reference',async()=>{
 mocks.queue.mockResolvedValueOnce({id:'delivery-id',status:'sent',sent_at:'2026-12-02T08:00:00Z'});expect((await POST(post())).status).toBe(200);expect(mocks.after).not.toHaveBeenCalled();
 mocks.queue.mockResolvedValueOnce({id:'delivery-id',status:'uncertain',sent_at:null});expect((await POST(post())).status).toBe(202);await mocks.after.mock.calls[0][0]();expect(mocks.deliver).toHaveBeenCalledWith('delivery-id');
});
