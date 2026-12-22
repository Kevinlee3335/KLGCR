import {render,screen,cleanup} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({emails:vi.fn(),client:vi.fn()}));
vi.mock('@/lib/supplier-mail/queries',()=>({recentSupplierEmails:mocks.emails}));
vi.mock('@/lib/supabase/server',()=>({createClient:mocks.client}));
import {SupplierMailSummary} from './supplier-mail-summary';
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('hides the entire dashboard panel when there is no mail today',async()=>{
 mocks.emails.mockResolvedValue({data:[],error:null});
 expect(await SupplierMailSummary()).toBeNull();
 expect(mocks.client).not.toHaveBeenCalled();
});
it('shows today mail with its original email link',async()=>{
 mocks.emails.mockResolvedValue({data:[{id:'1234567890',company:'lab-testing',supplierName:'Lab Testing',subject:'New quotation',received_at:'2026-10-28T03:00:00Z'}],error:null});
 mocks.client.mockResolvedValue({from:()=>({select:()=>({in:async()=>({data:[],error:null})})})});
 render(await SupplierMailSummary());
 expect(screen.getByText('Supplier emails today')).toBeTruthy();
 expect(screen.getByText('Lab Testing')).toBeTruthy();
 expect(screen.getByRole('link',{name:/New quotation/}).getAttribute('href')).toBe('/documents/suppliers/lab-testing/emails/1234567890');
});

it('hides only explicitly acknowledged mail, keeps merely opened mail, and keeps history link',async()=>{
 const a={id:'1234567890',company:'lab-testing',supplierName:'Lab Testing',subject:'Acknowledged',received_at:'2026-10-28T03:00:00Z'};
 const b={...a,id:'1234567891',subject:'Opened but not acknowledged'};
 mocks.emails.mockResolvedValue({data:[a,b],error:null});
 mocks.client.mockResolvedValue({from:()=>({select:()=>({in:async()=>({data:[{message_id:a.id,acknowledged_at:'2026-10-28T04:00:00Z'},{message_id:b.id,acknowledged_at:null}],error:null})})})});
 render(await SupplierMailSummary());
 expect(screen.queryByText('Acknowledged')).not.toBeInTheDocument();
 expect(screen.getByText(b.subject)).toBeInTheDocument();
 expect(screen.getByRole('link',{name:'View company folders'})).toHaveAttribute('href','/documents/suppliers');
});
it('hides the panel entirely after all todays mail is acknowledged',async()=>{
 const a={id:'1234567890',company:'lab-testing',subject:'Acknowledged',received_at:'2026-10-28T03:00:00Z'};
 mocks.emails.mockResolvedValue({data:[a],error:null});
 mocks.client.mockResolvedValue({from:()=>({select:()=>({in:async()=>({data:[{message_id:a.id,acknowledged_at:'2026-10-28T04:00:00Z'}],error:null})})})});
 expect(await SupplierMailSummary()).toBeNull();
});

it('refills from older same-day mail instead of hiding the card when the newest page is acknowledged',async()=>{
 const base={company:'lab-testing',supplierName:'Lab Testing',subject:'Acknowledged',received_at:'2026-10-28T03:00:00Z'};
 const recent=Array.from({length:20},(_,i)=>({...base,id:String(1000000000+i)}));
 const older={...base,id:'9999999999',subject:'Still to acknowledge'};
 mocks.emails.mockResolvedValueOnce({data:recent,error:null}).mockResolvedValueOnce({data:[older],error:null});
 mocks.client.mockResolvedValue({from:()=>({select:()=>({in:async(_key:string,ids:string[])=>({data:ids.filter(id=>id!==older.id).map(message_id=>({message_id,acknowledged_at:'2026-10-28T04:00:00Z'})),error:null})})})});
 render(await SupplierMailSummary());
 expect(screen.getByText(older.subject)).toBeInTheDocument();
 expect(mocks.emails.mock.calls).toEqual([[20],[20,20]]);
});
