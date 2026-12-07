import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({from:vi.fn(),rpc:vi.fn(),send:vi.fn(),after:vi.fn(),updates:[] as Record<string,unknown>[],due:[] as Record<string,unknown>[]}));
vi.mock('./supabase/admin',()=>({createAdminClient:()=>({from:mocks.from,rpc:mocks.rpc})}));
vi.mock('./push',()=>({sendPushNotifications:mocks.send}));
vi.mock('next/server',()=>({after:mocks.after}));
import {deferIncomingMailPushes,dispatchIncomingMailPushes} from './incoming-mail-notifications';
beforeEach(()=>{
 vi.clearAllMocks();mocks.updates=[];mocks.due=[{id:'notice',recipient_id:'admin',title:'New payment email',body:'Review saved proof',href:'/admin/payment-verification?id=mail'}];
 mocks.rpc.mockResolvedValue({data:true});mocks.send.mockResolvedValue(undefined);
 mocks.from.mockImplementation(()=>{
  const query={select:()=>query,is:()=>query,lte:()=>query,order:()=>query,limit:()=>query,eq:()=>query,
   update:(data:Record<string,unknown>)=>{mocks.updates.push(data);return query;},
   then:(resolve:(data:unknown)=>void)=>resolve({data:mocks.due,error:null})};
  return query;
 });
});
afterEach(()=>vi.useRealTimers());
it('sends a private deep link with a stable replacement tag and records provider acknowledgement',async()=>{
 await dispatchIncomingMailPushes('admin');
 expect(mocks.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({recipientIds:['admin'],requireSubscription:true,strict:true,tag:'incoming-mail-notice'}));
 expect(mocks.updates[0]).toMatchObject({push_accepted_at:expect.any(String),last_error:null});
});
it('retains an absent/expired device or failed push for retry without claiming delivery',async()=>{
 mocks.send.mockRejectedValue(Error('No registered push device'));
 await dispatchIncomingMailPushes();
 expect(mocks.updates[0]).toMatchObject({next_attempt_at:expect.any(String),locked_until:null,last_error:expect.any(String)});
 expect(mocks.updates[0]).not.toHaveProperty('push_accepted_at');
});
it('does not send an already claimed or unauthorized notification',async()=>{
 mocks.rpc.mockResolvedValue({data:false});await dispatchIncomingMailPushes();expect(mocks.send).not.toHaveBeenCalled();
});
it('schedules post-response delivery and tolerates a missing request context without changing ingestion',()=>{
 deferIncomingMailPushes();expect(mocks.after).toHaveBeenCalledWith(expect.any(Function));
 mocks.after.mockImplementation(()=>{throw Error('No request context');});
 expect(()=>deferIncomingMailPushes()).not.toThrow();
});
