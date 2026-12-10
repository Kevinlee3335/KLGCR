import {act,cleanup,render,screen} from '@testing-library/react';
import type {ReactNode} from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {affectedMailCards,incomingMailEvent,signalIncomingMail} from '@/lib/incoming-mail-events';
import {DashboardMailCard,IncomingMailDashboardRefresh} from './incoming-mail-dashboard-refresh';
const read = vi.hoisted(() => vi.fn());
vi.mock('@/app/(dashboard)/admin/mail-card-actions', () => ({readDashboardMailCards:read}));
function show() {
  return render(<IncomingMailDashboardRefresh userId="admin"><DashboardMailCard name="documents">original</DashboardMailCard><span>work orders</span></IncomingMailDashboardRefresh>);
}
const advance = (ms:number) => act(async () => {vi.advanceTimersByTime(ms);});
beforeEach(()=>{vi.useFakeTimers();read.mockReset().mockResolvedValue({});});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();});
it('coalesces a burst, selects only the affected mail cards and preserves unrelated content',async()=>{
  show();
  signalIncomingMail('/admin/payment-verification?id=x');await advance(500);expect(read).not.toHaveBeenCalled();
  signalIncomingMail('/documents/suppliers/sample/emails/1');signalIncomingMail('/documents/unifi-receipts');signalIncomingMail('/admin/cert-servicing/records/4');await advance(500);
  expect(read.mock.calls).toEqual([['admin',[...affectedMailCards('supplier'),...affectedMailCards('unifi')]]]);
  expect(screen.getByText('original')).toBeInTheDocument();expect(screen.getByText('work orders')).toBeInTheDocument();
});
it('refreshes all mail cards for legacy reconnects, then handles a notice arriving during that request',async()=>{
  const gate=Promise.withResolvers<Record<string,ReactNode>>();read.mockReturnValueOnce(gate.promise).mockResolvedValueOnce({documents:null});
  show();window.dispatchEvent(new Event(incomingMailEvent));await advance(500);
  expect(read).toHaveBeenCalledWith('admin',affectedMailCards('all'));
  signalIncomingMail('/admin/document-review/billing/1');await advance(500);expect(read).toHaveBeenCalledTimes(1);
  await act(async()=>{gate.resolve({documents:<strong>new count</strong>});});
  expect(screen.getByText('new count')).toBeInTheDocument();await advance(500);
  expect(read).toHaveBeenLastCalledWith('admin',['documents']);expect(screen.queryByText('new count')).toBeNull();expect(screen.queryByText('original')).toBeNull();
});
it('delays background work, retains old cards after an error and retries only while mounted',async()=>{
  const visibility=vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');const view=show();
  read.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({documents:'recovered'});
  signalIncomingMail('/admin/document-review/gym/1');await advance(1000);expect(read).not.toHaveBeenCalled();
  visibility.mockReturnValue('visible');document.dispatchEvent(new Event('visibilitychange'));await advance(500);
  expect(screen.getByText('original')).toBeInTheDocument();await advance(30000);expect(screen.getByText('recovered')).toBeInTheDocument();
  view.unmount();signalIncomingMail('/admin/unifi-invoices/1');await advance(1000);expect(read).toHaveBeenCalledTimes(2);
});
