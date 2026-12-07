import {act,cleanup,render} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
const refresh=vi.hoisted(()=>vi.fn());
vi.mock('next/navigation',()=>({useRouter:()=>({refresh})}));
import {IncomingMailDashboardRefresh} from './incoming-mail-dashboard-refresh';
import {incomingMailEvent} from '@/lib/incoming-mail-events';
afterEach(()=>{cleanup();vi.useRealTimers();vi.clearAllMocks();vi.restoreAllMocks();});
it('refreshes a burst of new mail once without navigation or a 30-second polling wait',async()=>{
 vi.useFakeTimers();render(<IncomingMailDashboardRefresh/>);
 await act(async()=>{window.dispatchEvent(new Event(incomingMailEvent));window.dispatchEvent(new Event(incomingMailEvent));vi.advanceTimersByTime(500);});
 expect(refresh).toHaveBeenCalledTimes(1);
});
it('defers hidden-tab refresh until return and removes its listener on unmount',async()=>{
 vi.useFakeTimers();const visibility=vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');
 const view=render(<IncomingMailDashboardRefresh/>);
 await act(async()=>{window.dispatchEvent(new Event(incomingMailEvent));vi.advanceTimersByTime(1000);});
 expect(refresh).not.toHaveBeenCalled();visibility.mockReturnValue('visible');
 await act(async()=>{document.dispatchEvent(new Event('visibilitychange'));vi.advanceTimersByTime(500);});
 expect(refresh).toHaveBeenCalledTimes(1);view.unmount();
 await act(async()=>{window.dispatchEvent(new Event(incomingMailEvent));vi.advanceTimersByTime(1000);});
 expect(refresh).toHaveBeenCalledTimes(1);
});
