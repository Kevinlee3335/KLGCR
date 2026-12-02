// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({profile:vi.fn(),status:vi.fn(),queue:vi.fn(),deliver:vi.fn(),after:vi.fn()}));
vi.mock('@/lib/auth',()=>({getSessionProfile:mocks.profile}));
vi.mock('next/server',async()=>({...await vi.importActual('next/server'),after:mocks.after}));
vi.mock('@/lib/gym-payment-evidence-delivery',()=>({getGymPaymentEvidenceDeliveryStatus:mocks.status,queueGymPaymentEvidenceDelivery:mocks.queue,deliverGymPaymentEvidenceDelivery:mocks.deliver}));
import { GET, POST } from './route';
const actor='7a40e00f-2e95-4c27-83d9-0f7dba788b77',id='00000000-0000-4000-8000-000000000001';
const params=(value=id)=>({params:Promise.resolve({id:value})});
const request=(body:unknown={confirm:true},origin='https://app.example.test')=>new Request('https://app.example.test/api/membership/payment-report/'+id+'/send',{method:'POST',headers:{'Content-Type':'application/json',origin},body:JSON.stringify(body)});
beforeEach(()=>{vi.resetAllMocks();mocks.profile.mockResolvedValue({id:actor,role:'admin'});mocks.status.mockResolvedValue({id:null,status:'not_sent',sent_at:null});mocks.queue.mockResolvedValue({id:'queued',status:'pending',sent_at:null});mocks.deliver.mockResolvedValue({id:'queued',status:'sent',sent_at:'2026-12-02T03:00:00Z'});});
it.each([null,{id:actor,role:'viewer'},{id:'other',role:'admin'}])('denies unauthorized actors before reading or mutating service state: %s',async user=>{
 mocks.profile.mockResolvedValue(user);expect((await GET(new Request('https://app.example.test'),params())).status).toBe(403);expect((await POST(request(),params())).status).toBe(403);expect(mocks.status).not.toHaveBeenCalled();expect(mocks.queue).not.toHaveBeenCalled();expect(mocks.after).not.toHaveBeenCalled();
});
it('reads status without queueing or scheduling delivery',async()=>{
 expect((await GET(new Request('https://app.example.test'),params())).status).toBe(200);expect(mocks.status).toHaveBeenCalledWith(id);expect(mocks.queue).not.toHaveBeenCalled();expect(mocks.after).not.toHaveBeenCalled();
});
it('requires a valid ID, same origin and explicit JSON confirmation without caller-supplied recipient',async()=>{
 expect((await POST(request(),params('invalid'))).status).toBe(400);
 expect((await POST(request({},'https://foreign.test'),params())).status).toBe(403);
 expect((await POST(request({confirm:false}),params())).status).toBe(400);
 expect((await POST(request({confirm:true,to:'someone@example.test'}),params())).status).toBe(400);
 expect(mocks.queue).not.toHaveBeenCalled();expect(mocks.after).not.toHaveBeenCalled();
});
it('queues the exact saved report with the signed-in actor and sends only in the explicit post-response task',async()=>{
 const response=await POST(request(),params());expect(response.status).toBe(202);expect(mocks.queue).toHaveBeenCalledWith(id,actor);expect(mocks.deliver).not.toHaveBeenCalled();
 expect(mocks.after).toHaveBeenCalledTimes(1);await mocks.after.mock.calls[0][0]();expect(mocks.deliver).toHaveBeenCalledWith('queued');expect(response.headers.get('cache-control')).toBe('private, no-store');
});
it('does not schedule another send for a previously delivered supplemental copy',async()=>{
 mocks.queue.mockResolvedValue({id:'queued',status:'sent',sent_at:'2026-12-02T03:00:00Z'});expect((await POST(request(),params())).status).toBe(200);expect(mocks.after).not.toHaveBeenCalled();
});
it('sanitizes queue errors and never starts delivery if saved approval validation fails',async()=>{
 mocks.queue.mockRejectedValue(Error('private key'));const response=await POST(request(),params());expect(response.status).toBe(503);expect(await response.text()).not.toContain('private key');expect(mocks.after).not.toHaveBeenCalled();
});
