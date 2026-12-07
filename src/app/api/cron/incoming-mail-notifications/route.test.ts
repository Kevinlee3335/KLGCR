// @vitest-environment node
import {afterEach,expect,it,vi} from 'vitest';
const send=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/incoming-mail-notifications',()=>({dispatchIncomingMailPushes:send}));
import {GET} from './route';
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();});
it('rejects absent configuration and invalid cron credentials before dispatching',async()=>{
 vi.stubEnv('CRON_SECRET','');expect((await GET(new Request('https://example.test/api/cron/incoming-mail-notifications'))).status).toBe(401);
 vi.stubEnv('CRON_SECRET','private');expect((await GET(new Request('https://example.test/api/cron/incoming-mail-notifications',{headers:{authorization:'Bearer wrong'}}))).status).toBe(401);
 expect(send).not.toHaveBeenCalled();
});
it('retries only through the protected cron and reports queue failures',async()=>{
 vi.stubEnv('CRON_SECRET','private');const request=()=>new Request('https://example.test/api/cron/incoming-mail-notifications',{headers:{authorization:'Bearer private'}});
 send.mockResolvedValueOnce(undefined);expect((await GET(request())).status).toBe(200);
 send.mockRejectedValueOnce(Error('database unavailable'));expect((await GET(request())).status).toBe(503);
});
