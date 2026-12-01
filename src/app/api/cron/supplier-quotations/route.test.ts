// @vitest-environment node
import {afterEach,expect,it,vi} from 'vitest';
const retry=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/compliance-approval-delivery',()=>({retryQueuedSupplierQuotations:retry}));
import {GET} from './route';
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();});
it('never retries supplier emails without the exact cron secret',async()=>{
 vi.stubEnv('CRON_SECRET','test-secret');
 expect((await GET(new Request('https://app.test/api/cron/supplier-quotations'))).status).toBe(401);
 expect(retry).not.toHaveBeenCalled();
});
it('runs the quotation-only worker and reports queue failures',async()=>{
 vi.stubEnv('CRON_SECRET','test-secret');
 const req=()=>new Request('https://app.test/api/cron/supplier-quotations',{headers:{authorization:'Bearer test-secret'}});
 expect((await GET(req())).status).toBe(200);expect(retry).toHaveBeenCalledOnce();
 retry.mockRejectedValueOnce(Error('queue'));expect((await GET(req())).status).toBe(503);
});
