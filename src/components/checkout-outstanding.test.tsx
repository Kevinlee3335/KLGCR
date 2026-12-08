// @vitest-environment node
import {renderToStaticMarkup} from 'react-dom/server';
import {beforeEach,expect,it,vi} from 'vitest';
import type {BriefingRoom} from '@/lib/daily-briefing';
import type {Profile} from '@/lib/types';
const h=vi.hoisted(()=>({load:vi.fn()}));
vi.mock('@/lib/checkout-outstanding.server',()=>({loadOutstandingCheckoutSource:h.load}));
vi.mock('./checkout-summary-refresh',()=>({SummaryRefresh:()=>null}));
vi.mock('./direct-page-link',()=>({DirectPageLink:({children,...props}:React.ComponentProps<'a'>)=><a {...props}>{children}</a>}));
import {CheckoutOutstanding} from './checkout-outstanding';
const room=(id:string,changes:Partial<BriefingRoom>={}):BriefingRoom=>({id,block_id:1,room_no:id,status:'rectification',assigned_to:'worker',cleaner_id:null,assignee:{full_name:'Abdullah'},block:{code:'A'},checkout_defects:[{description:'Socket damaged',status:'open',work_scope:'maintenance'}],...changes});
const profile=(role:Profile['role']):Profile=>({id:'worker',role,username:'worker',full_name:'Worker',is_active:true});
beforeEach(()=>{h.load.mockReset();});
it('links Admin totals and each employee to only the matching outstanding room list',async()=>{
 h.load.mockResolvedValue([room('101'),room('101-copy',{room_no:' A-101 '}),room('102',{assigned_to:'other',assignee:{full_name:'Faiz'}}),room('103',{status:'ready_for_occupancy'}),room('104',{checkout_defects:[{description:'Wall stain',status:'rectified'}]})]);
 const html=renderToStaticMarkup(await CheckoutOutstanding({profile:profile('admin'),query:{work:'maintenance',assignee:'other'}}));
 expect(html).toContain('Maintenance · 2 rooms');expect(html).toContain('Abdullah · 1');expect(html).toContain('Faiz · 1');
 expect(html).toContain('Room 102');expect(html).not.toMatch(/Room 101|Room 103|Room 104/);
 expect(html).toContain('/admin/checkouts/102');expect(html).toContain('assignee=other');
});
it('ignores foreign assignee/work parameters for staff and keeps only genuine unfinished handovers',async()=>{
 h.load.mockResolvedValue([room('101',{cleaner_id:'worker',status:'cleaning',cleaner:{full_name:'Ariffin'}}),room('102',{cleaner_id:'other',status:'cleaning'}),room('103',{cleaner_id:'worker',status:'verification'}),room('104',{cleaner_id:'worker',status:'ready_for_occupancy'})]);
 const html=renderToStaticMarkup(await CheckoutOutstanding({profile:profile('cleaner'),query:{work:'maintenance',assignee:'other'}}));
 expect(html).toContain('Cleaner · 1 room');expect(html).toContain('Pending Cleaning');expect(html).toContain('Room 101');expect(html).not.toMatch(/Room 102|Room 103|Room 104|By staff|Maintenance ·/);
 expect(html).toContain('/staff/checkouts/101');
});
it('does not expose cleaner-only/reference findings or other Maintenance assignments',async()=>{
 h.load.mockResolvedValue([room('101'),room('102',{assigned_to:'other'}),room('103',{checkout_defects:[{description:'Cobwebs on ceiling',status:'open',work_scope:'housekeeping'}]}),room('104',{checkout_defects:[{description:'Chair missing',status:'open',work_scope:'utmspace_reference'}]})]);
 const html=renderToStaticMarkup(await CheckoutOutstanding({profile:profile('maintenance_staff'),query:{work:'cleaner'}}));
 expect(html).toContain('Maintenance · 1 room');expect(html).toContain('Room 101');expect(html).not.toMatch(/Room 102|Room 103|Room 104|Cleaner ·/);
});
it('shows a source failure rather than zero or partial totals',async()=>{
 h.load.mockRejectedValue(Error('offline'));
 const html=renderToStaticMarkup(await CheckoutOutstanding({profile:profile('admin'),query:{}}));
 expect(html).toContain('role="alert"');expect(html).toContain('No totals are available');expect(html).not.toContain('0 rooms');
});
