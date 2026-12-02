// @vitest-environment node
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({queue:vi.fn(),deliver:vi.fn()}));
vi.mock('@/lib/billing-payment-evidence-delivery',()=>({queueDueBillingPaymentEvidenceDeliveries:mocks.queue,deliverDueBillingPaymentEvidenceDeliveries:mocks.deliver}));
import {GET} from './route';
import {readFileSync} from 'node:fs';
const request=(secret='secret')=>new Request('https://example.test/api/cron/billing-payment-evidence',{headers:{authorization:`Bearer ${secret}`}});
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv('CRON_SECRET','secret');mocks.queue.mockResolvedValue(2);mocks.deliver.mockResolvedValue([{status:'sent'},{status:'sent'}]);});
afterEach(()=>vi.unstubAllEnvs());
it('rejects missing or incorrect scheduler credentials before queue access',async()=>{
 expect((await GET(request('wrong'))).status).toBe(401);vi.stubEnv('CRON_SECRET','');expect((await GET(request())).status).toBe(401);expect(mocks.queue).not.toHaveBeenCalled();expect(mocks.deliver).not.toHaveBeenCalled();
});
it('queues closed months before processing durable deliveries',async()=>{
 const response=await GET(request());expect(response.status).toBe(200);expect(await response.json()).toEqual({queued:2,deliveries:[{status:'sent'},{status:'sent'}]});expect(mocks.queue.mock.invocationCallOrder[0]).toBeLessThan(mocks.deliver.mock.invocationCallOrder[0]);expect(response.headers.get('cache-control')).toBe('private, no-store');
});
it('reports queue failure for scheduler recovery without pretending mail was sent',async()=>{
 mocks.queue.mockRejectedValue(Error('database unavailable'));expect((await GET(request())).status).toBe(503);expect(mocks.deliver).not.toHaveBeenCalled();
});
it('runs daily at 09:00 Malaysia time so the first run sends the previous month and later runs recover interruptions',()=>{
 const config=JSON.parse(readFileSync('vercel.json','utf8'));expect(config.crons.filter((job:{path:string})=>job.path==='/api/cron/billing-payment-evidence')).toEqual([{path:'/api/cron/billing-payment-evidence',schedule:'0 1 * * *'}]);
});
