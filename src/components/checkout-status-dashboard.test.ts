import {describe,it,expect} from 'vitest';
import {createElement} from 'react';
import {render,screen,within} from '@testing-library/react';
import {CheckoutStatusDashboard,getCheckoutDashboardCounts,type CheckoutReportRoom,type CheckoutStatusReport,type CheckoutDashboardSource} from './checkout-status-dashboard';
const room=(id:string,changes:Partial<CheckoutReportRoom>={}):CheckoutReportRoom=>({id,reference_no:id,room_no:id,block:'A',status:'rectification',maintenance:'Abdullah',assigned_to:'worker',cleaner:'Unassigned',cleaner_id:null,maintenance_status:'In Progress',cleaner_status:'Not handed to cleaning',repair_percent:0,maintenance_today:false,cleaner_today:false,...changes});
const source=(id:string,changes:Partial<CheckoutDashboardSource>={}):CheckoutDashboardSource=>({id,defect_count:1,can_assign_cleaner:false,...changes});
describe('check-out dashboard counts',()=>{
 it('includes rooms ready for cleaner assignment and counts each active room once',()=>{
  const rooms=[room('a',{status:'verification',repair_percent:100,maintenance_status:'Completed'}),room('b',{status:'second_inspection',assigned_to:null}),room('c',{status:'cleaning',cleaner_id:'cleaner',cleaner:'Mary',cleaner_status:'In Progress'}),room('d',{status:'ready_for_occupancy',cleaner_id:'cleaner',cleaner:'Mary',cleaner_status:'Completed'}),room('e',{status:'second_inspection',repair_percent:100,assigned_to:null})];
  const sources=[source('a',{can_assign_cleaner:true}),source('b'),source('c'),source('d'),source('e',{defect_count:0,can_assign_cleaner:true})];
  const counts=getCheckoutDashboardCounts({rooms} as CheckoutStatusReport,sources);
  expect(counts.awaitingCleaning).toBe(2);
  expect(counts.cleaningActive).toBe(1);
  expect(counts.awaitingCleaning+counts.cleaningActive).toBe(3);
  expect(counts.cleaningCompleted).toBe(1);
  expect(counts.awaitingMaintenance).toBe(1);
  expect(counts.maintenance.get('worker')).toMatchObject({total:3,completed:1,active:2});
 });
 it('puts cleaning-only rooms in the cleaner queue without counting a maintenance completion',()=>{
  const rooms=[room('dirty',{status:'second_inspection',assigned_to:null,repair_percent:100,maintenance_status:'Not required',maintenance_today:true}),room('repair',{repair_percent:100,maintenance_status:'Completed',maintenance_today:true})];
  const sources=[source('dirty',{defect_count:0,can_assign_cleaner:true}),source('repair')];
  const counts=getCheckoutDashboardCounts({rooms} as CheckoutStatusReport,sources);
  expect(counts.awaitingCleaning).toBe(1);
  expect(counts.cleaningCompleted).toBe(0);
  expect(counts.maintenance.get('worker')).toMatchObject({total:1,completed:1,today:1});
  expect([...counts.maintenance.values()].reduce((n,row)=>n+row.total,0)).toBe(1);
 });
 it('shows maintenance as not required while cleaning is still awaiting assignment',()=>{
  const dirty=room('dirty',{status:'second_inspection',assigned_to:null,repair_percent:100,maintenance_status:'Not required',maintenance_today:true});
  const report:CheckoutStatusReport={date:'2026-11-30',total:1,ready:0,ready_today:0,maintenance_completed:0,maintenance_today:0,pending_material:0,cleaner_completed:0,cleaner_today:0,cleaner_in_progress:0,rooms:[dirty]};
  render(createElement(CheckoutStatusDashboard,{report,details:true,sources:[source('dirty',{defect_count:0,can_assign_cleaner:true})]}));
  const details=within(screen.getByRole('table',{name:'Maintenance & Cleaner Room Report'}));
  expect(details.getByRole('cell',{name:'Not required'})).toBeInTheDocument();
  expect(details.getByRole('cell',{name:'Awaiting assign'})).toBeInTheDocument();
  expect(details.queryByText('Completed · 100%')).not.toBeInTheDocument();
  expect(details.queryByRole('cell',{name:'Maintenance'})).not.toBeInTheDocument();
 });
});


it('counts the occupied Ready exception as neither active nor completed cleaning',async()=>{
 const {CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS,A706_OCCUPANCY_EXCEPTION_REMARK}=await import('@/lib/checkout-occupancy-exception');
 const occupied=room('A706',{status:'ready_for_occupancy',cleaner_id:'cleaner',cleaner:'Ariffin',repair_percent:100,cleaner_status:CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS,cleaner_today:false,occupancy_exception:A706_OCCUPANCY_EXCEPTION_REMARK});
 const counts=getCheckoutDashboardCounts({rooms:[occupied]} as CheckoutStatusReport,[source('A706')]);
 expect(counts.cleaningTotal).toBe(1);
 expect(counts.cleaningActive).toBe(0);
 expect(counts.cleaningCompleted).toBe(0);
 expect(counts.cleaningNotPerformed).toBe(1);
 expect(counts.cleaners.get('cleaner')).toMatchObject({total:1,completed:0,today:0,active:0,notPerformed:1});
});
