import {render,screen,fireEvent} from '@testing-library/react';
import {expect,it} from 'vitest';
import {CheckoutSummaryTable} from './checkout-summary-table';
import {checkoutSummaryRouteAllowed} from '@/lib/checkout-summary-access';
import type {ImportedCheckoutReport} from '@/lib/checkout-imported-summary';
const row=(room:string,status:string):ImportedCheckoutReport=>({checkoutId:room,roomNo:room,block:room[0] as 'A'|'B',createdAt:'2026-12-03',roomStatus:status,reportedDate:null,filename:null,defects:[{id:'repair',description:'Fan noisy',status:'rectified',work_scope:'maintenance',sourceId:null,originalItem:'Kipas'},{id:'clean',description:'Floor dirty',status:'open',work_scope:'housekeeping',sourceId:null,originalItem:'Kebersihan Lantai'}]});
it('shows live work only, filters rooms and has no editing or private-module links',()=>{
 const {container}=render(<CheckoutSummaryTable reports={[row('A101','ready_for_occupancy'),row('B610','cleaning')]}/>);
 expect(screen.getAllByText('· Done')).toHaveLength(3);expect(screen.getByText('· Pending Cleaning')).toBeInTheDocument();
 expect(screen.getByText('100%')).toBeInTheDocument();expect(screen.getByText('50%')).toBeInTheDocument();
 expect(container.querySelector('a,form,button')).toBeNull();
 fireEvent.change(screen.getByLabelText('Block'),{target:{value:'B'}});
 expect(screen.queryByText('A101')).toBeNull();expect(screen.getByText('B610')).toBeInTheDocument();
 fireEvent.change(screen.getByLabelText('Search room'),{target:{value:'A101'}});
 expect(screen.getByText('No rooms found in the current batch.')).toBeInTheDocument();
});
it('limits external navigation to exact Summary, password, login and logout paths',()=>{
 for(const path of ['/checkout-summary','/account','/login','/auth/logout'])expect(checkoutSummaryRouteAllowed(path)).toBe(true);
 for(const path of ['/admin','/admin/checkouts','/staff','/documents','/api/checkouts','/checkout-summary/edit','/auth/callback','/account/other'])expect(checkoutSummaryRouteAllowed(path)).toBe(false);
});
