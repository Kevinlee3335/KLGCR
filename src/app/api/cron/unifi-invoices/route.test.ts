// @vitest-environment node
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({sync:vi.fn(),rpc:vi.fn(),from:vi.fn(),updates:[] as Record<string,unknown>[]}));
vi.mock('@/lib/unifi-webmail',()=>({syncUnifiWebmail:mocks.sync}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({rpc:mocks.rpc,from:mocks.from})}));
import {GET} from './route';
const request=(authorization='Bearer private')=>new Request('https://example.test/api/cron/unifi-invoices',{headers:{authorization}});
const checked={status:'checked',imported:0,needsReview:0,receiptImported:0,receiptErrors:0,receiptRemaining:0,folders:['INBOX','INBOX.Junk']};
beforeEach(()=>{
 vi.stubEnv('CRON_SECRET','private');vi.clearAllMocks();mocks.updates=[];
 mocks.rpc.mockResolvedValue({data:true});mocks.sync.mockResolvedValue(checked);
 mocks.from.mockImplementation(()=>{const q={update:(data:Record<string,unknown>)=>{mocks.updates.push(data);return q;},eq:()=>q,then:(resolve:(r:unknown)=>unknown)=>Promise.resolve({error:null}).then(resolve)};return q;});
});
afterEach(()=>vi.unstubAllEnvs());
it('rejects invalid cron authorization without opening the mailbox or creating a run',async()=>{
 expect((await GET(request('Bearer wrong'))).status).toBe(401);expect(mocks.sync).not.toHaveBeenCalled();expect(mocks.rpc).not.toHaveBeenCalled();
});
it('records an empty actual mailbox check as completed separately from manual synchronization',async()=>{
 const result=await GET(request());expect(result.status).toBe(200);expect(mocks.rpc).toHaveBeenCalledWith('claim_unifi_scheduled_mail_check',{p_id:expect.any(String)});
 expect(mocks.sync).toHaveBeenCalledOnce();expect(mocks.updates[0]).toMatchObject({state:'completed',imported:0,finished_at:expect.any(String),last_error:null});
});
it.each([{...checked,needsReview:1},{...checked,receiptErrors:1},{...checked,receiptRemaining:2},{...checked,status:'not_connected'}])('never labels an incomplete or disconnected check as completed',async result=>{
 mocks.sync.mockResolvedValue(result);await GET(request());expect(mocks.updates[0].state).toBe(result.status==='not_connected'?'not_connected':'needs_review');
});
it('skips overlapping scheduled checks instead of fetching twice',async()=>{
 mocks.rpc.mockResolvedValue({data:false});expect((await GET(request())).status).toBe(202);expect(mocks.sync).not.toHaveBeenCalled();
});
it('records provider machine codes without leaking exception bodies and reports failure',async()=>{
 mocks.sync.mockRejectedValue(Object.assign(Error('private password and mail data'),{code:'EAUTH'}));
 expect((await GET(request())).status).toBe(503);expect(mocks.updates[0]).toMatchObject({state:'failed',provider_code:'EAUTH'});expect(JSON.stringify(mocks.updates)).not.toContain('password');
});
