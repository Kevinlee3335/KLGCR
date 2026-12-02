import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {BillingPaymentEvidenceStatus} from './billing-payment-evidence-status';
const fetchMock=vi.fn();
const reply=(data:unknown)=>Promise.resolve({ok:true,json:async()=>data});
beforeEach(()=>{vi.setSystemTime(new Date('2026-12-02T07:00:00Z'));vi.stubGlobal('fetch',fetchMock);fetchMock.mockReset();fetchMock.mockImplementation(()=>reply({id:null,status:'not_sent',sent_at:null}));});
afterEach(()=>vi.unstubAllGlobals());
it('viewing a month checks status without sending and an explicit click scopes the exact delivery',async()=>{
 render(<BillingPaymentEvidenceStatus kind="rental" month="2026-11" canManage/>);await screen.findByText(/Not sent/);expect(fetchMock).toHaveBeenCalledTimes(1);expect(fetchMock.mock.calls[0][1].method).toBeUndefined();
 fetchMock.mockImplementation(()=>reply({id:'id',status:'pending',sent_at:null}));fireEvent.click(screen.getByRole('button',{name:'Send / check email'}));await screen.findByText(/Queued/);
 expect(fetchMock.mock.calls[1][0]).toBe('/api/billing-payment-evidence/delivery?kind=rental&month=2026-11');expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({confirm:true});
});
it('shows a sent timestamp and does not offer to send again',async()=>{
 fetchMock.mockImplementation(()=>reply({id:'id',status:'sent',sent_at:'2026-12-02T07:00:00Z'}));render(<BillingPaymentEvidenceStatus kind="utility" month="2026-11" canManage/>);await screen.findByText(/Sent.*15:00:00 MYT/);expect(screen.queryByRole('button',{name:'Send / check email'})).toBeNull();
});
it('read-only finance users can check status but cannot send',async()=>{
 render(<BillingPaymentEvidenceStatus kind="utility" month="2026-11" canManage={false}/>);await screen.findByText(/Not sent/);expect(screen.queryByRole('button',{name:'Send / check email'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Check email status'}));await waitFor(()=>expect(fetchMock).toHaveBeenCalledTimes(2));expect(fetchMock.mock.calls.every(call=>!call[1].method)).toBe(true);
});
it('does not replace the selected month with a cancelled previous response',async()=>{
 let resolve!:(value:unknown)=>void;fetchMock.mockImplementationOnce(()=>new Promise(done=>{resolve=done}));const view=render(<BillingPaymentEvidenceStatus kind="rental" month="2026-11" canManage/>);view.rerender(<BillingPaymentEvidenceStatus kind="utility" month="2026-11" canManage/>);await screen.findByText(/Not sent/);await act(async()=>resolve({ok:true,json:async()=>({id:'old',status:'sent',sent_at:'2026-11-01T01:00:00Z'})}));expect(screen.queryByText(/Sent.*MYT/)).toBeNull();
});
it('explains current and older months without offering invalid sends',async()=>{
 const view=render(<BillingPaymentEvidenceStatus kind="rental" month="2026-12" canManage/>);await screen.findByText(/Scheduled after this payment month closes/);expect(screen.queryByRole('button',{name:'Send / check email'})).toBeNull();
 view.rerender(<BillingPaymentEvidenceStatus kind="rental" month="2026-10" canManage/>);await screen.findByText(/Monthly email starts with November 2026/);expect(screen.queryByRole('button',{name:'Send / check email'})).toBeNull();
});
