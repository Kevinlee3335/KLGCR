import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({ack:vi.fn(),record:vi.fn(),signal:vi.fn()}));
vi.mock('@/app/(dashboard)/admin/acknowledge-incoming-email',()=>({acknowledgeIncomingEmail:mocks.ack}));
vi.mock('./notification-session',()=>({useNotificationAcknowledgement:()=>mocks.record}));
vi.mock('@/lib/incoming-mail-events',()=>({signalIncomingMail:mocks.signal}));
import {AcknowledgeIncomingEmail} from './acknowledge-incoming-email';
afterEach(()=>{cleanup();vi.resetAllMocks();});
it('does nothing on viewing, saves only on explicit acknowledge and updates the owning alert state',async()=>{
 mocks.ack.mockResolvedValue({owner:'admin',ids:['notice']});
 render(<AcknowledgeIncomingEmail sourceKind="payment" sourceId="payment-a"/>);
 expect(mocks.ack).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:/Acknowledge/}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'Acknowledged'})).toBeDisabled());
 expect(mocks.ack).toHaveBeenCalledWith('payment','payment-a');
 expect(mocks.record).toHaveBeenCalledWith('admin',['notice']);
 expect(mocks.signal).toHaveBeenCalledWith('/admin/payment-verification');
});
it('keeps the notice untouched on failure and allows retry',async()=>{
 mocks.ack.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({owner:'admin',ids:['notice']});
 render(<AcknowledgeIncomingEmail sourceKind="supplier" sourceId="1234567890"/>);
 fireEvent.click(screen.getByRole('button',{name:/Acknowledge/}));
 await screen.findByRole('alert');
 expect(mocks.record).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:/Acknowledge/}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'Acknowledged'})).toBeDisabled());
});
it('resets on a different email and prevents a duplicate submission while saving',async()=>{
 let finish!:(value:{owner:string;ids:string[]})=>void;
 mocks.ack.mockReturnValue(new Promise(resolve=>{finish=resolve;}));
 const view=render(<AcknowledgeIncomingEmail sourceKind="unifi_receipt" sourceId="receipt-a"/>);
 fireEvent.click(screen.getByRole('button',{name:/Acknowledge/}));
 expect(screen.getByRole('button',{name:'Saving…'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Saving…'}));
 expect(mocks.ack).toHaveBeenCalledTimes(1);
 await act(async()=>finish({owner:'admin',ids:[]}));
 view.rerender(<AcknowledgeIncomingEmail sourceKind="unifi_receipt" sourceId="receipt-b"/>);
 expect(screen.getByRole('button',{name:/Acknowledge/})).toBeEnabled();
});
