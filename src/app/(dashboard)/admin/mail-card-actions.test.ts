import {beforeEach,expect,it,vi} from 'vitest';
import {readDashboardMailCards} from './mail-card-actions';
const mocks=vi.hoisted(()=>({role:vi.fn(),render:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireRole:mocks.role}));
vi.mock('@/components/dashboard-mail-cards',()=>({renderDashboardMailCard:mocks.render}));
beforeEach(()=>{vi.clearAllMocks();mocks.role.mockResolvedValue({id:'admin'});mocks.render.mockReturnValue('card');});
it('derives identity from the session and renders only requested unique mail cards',async()=>{
 expect(await readDashboardMailCards('admin',['quotations','quotations'])).toEqual({quotations:'card'});
 expect(mocks.role).toHaveBeenCalledWith(['admin']);expect(mocks.render.mock.calls).toEqual([['quotations','admin']]);
});
it('rejects non-admins, a stale account or unsupported queries before reading cards',async()=>{
 mocks.role.mockRejectedValueOnce(Error('denied'));await expect(readDashboardMailCards('admin',['unifiPayments'])).rejects.toThrow();
 await expect(readDashboardMailCards('other',['unifiPayments'])).rejects.toThrow();
 await expect(readDashboardMailCards('admin',['__proto__' as never])).rejects.toThrow();expect(mocks.render).not.toHaveBeenCalled();
});
