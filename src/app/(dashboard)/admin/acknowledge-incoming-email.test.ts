import {beforeEach,expect,it,vi} from 'vitest';
import {acknowledgeIncomingEmail} from './acknowledge-incoming-email';
const mocks=vi.hoisted(()=>({role:vi.fn(),client:vi.fn(),rpc:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireRole:mocks.role}));
vi.mock('@/lib/supabase/server',()=>({createClient:mocks.client}));
beforeEach(()=>{
 vi.resetAllMocks();
 mocks.role.mockResolvedValue({id:'admin'});
 mocks.client.mockResolvedValue({rpc:mocks.rpc});
});
it('requires admin, uses only the current session and exact source ID, returns committed alert IDs',async()=>{
 mocks.rpc.mockResolvedValue({data:['notice'],error:null});
 const source='1234567890';
 expect(await acknowledgeIncomingEmail('supplier',source)).toEqual({owner:'admin',ids:['notice']});
 expect(mocks.role).toHaveBeenCalledWith(['admin']);
 expect(mocks.rpc).toHaveBeenCalledWith('acknowledge_incoming_email',{p_source_kind:'supplier',p_source_id:source});
});
it('never writes when access or input fails, and does not report a failed write as success',async()=>{
 mocks.role.mockRejectedValueOnce(Error('denied'));
 await expect(acknowledgeIncomingEmail('supplier','1234567890')).rejects.toThrow('denied');
 await expect(acknowledgeIncomingEmail('supplier','wrong')).rejects.toThrow('Invalid email');
 expect(mocks.rpc).not.toHaveBeenCalled();
 mocks.rpc.mockResolvedValue({data:null,error:{message:'offline'}});
 await expect(acknowledgeIncomingEmail('supplier','1234567890')).rejects.toThrow('Unable to acknowledge');
});
