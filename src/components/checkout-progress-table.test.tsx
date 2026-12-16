import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {describe, expect, it, vi} from 'vitest';
import {CheckoutProgressTable} from './checkout-progress-table';
import type {CheckoutProgressPagination, CheckoutProgressRow} from '@/lib/checkout-progress';
const mocks=vi.hoisted(()=>({assign:vi.fn(),refresh:vi.fn(),push:vi.fn(),replace:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:mocks.refresh,push:mocks.push,replace:mocks.replace})}));
vi.mock('@/app/(dashboard)/admin/checkouts/actions',()=>({bulkAssignCheckouts:mocks.assign}));
const base={utmspace_defects:'Fan',inspection_notes:null,assigned_to:null,cleaner_id:null,created_at:'2026-11-04T00:00:00Z',ready_at:null,block:{code:'A'},assignee:null,cleaner:null,painting:[]};
const rows=[{...base,id:'1',reference_no:'R1',room_no:'101',status:'verification' as const,defects:[{description:'Fan',status:'rectified'}]},{...base,id:'2',reference_no:'R2',room_no:'102',status:'verification' as const,defects:[{description:'Fan',status:'rectified'}]},{...base,id:'3',reference_no:'R3',room_no:'103',status:'rectification' as const,defects:[{description:'Fan',status:'open'}]}];
describe('checkout cleaner bulk assignment',()=>{
 it('keeps external furniture out of our repair and painting counts while retaining unknown and KLG work',()=>{
  const scoped=[
   {...base,id:'reference-only',reference_no:'REF',room_no:'301',status:'second_inspection' as const,utmspace_defects:'Wardrobe moldy',defects:[{description:'Wardrobe moldy',status:'open',work_scope:'utmspace_reference'}]},
   {...base,id:'mixed-cleaning',reference_no:'CLEAN',room_no:'302',status:'second_inspection' as const,utmspace_defects:'Wardrobe moldy\nFan dirty',defects:[{description:'Wardrobe moldy',status:'open',work_scope:'utmspace_reference'},{description:'Fan dirty',status:'open',work_scope:'housekeeping'}]},
   {...base,id:'klg-repair',reference_no:'KLG',room_no:'303',status:'second_inspection' as const,utmspace_defects:'Wardrobe moldy',defects:[{description:'Wardrobe moldy',status:'open',work_scope:'maintenance'}]},
   {...base,id:'unknown',reference_no:'UNKNOWN',room_no:'304',status:'second_inspection' as const,utmspace_defects:'Wardrobe moldy\nTable moldy',defects:[{description:'Wardrobe moldy',status:'open',work_scope:'utmspace_reference'},{description:'Table moldy',status:'open'}]},
  ];
  render(<CheckoutProgressTable rows={scoped} cleaners={[{id:'c1',full_name:'Cleaner'}]} maintenanceWorkers={[{id:'m1',full_name:'Maintenance'}]} isAdmin canAssignCleaner/>);
  expect(screen.getByRole('cell',{name:'No Defect · Assign Cleaner'})).toBeInTheDocument();
  expect(screen.getByRole('cell',{name:'Cleaning Only · Assign Cleaner'})).toBeInTheDocument();
  expect(screen.getByLabelText('Select room 301')).toBeEnabled();
  expect(screen.getByLabelText('Select room 302')).toBeEnabled();
  expect(screen.getByLabelText('Select maintenance room 301')).toBeDisabled();
  expect(screen.getByLabelText('Select maintenance room 302')).toBeDisabled();
  expect(screen.getByLabelText('Select maintenance room 303')).toBeEnabled();
  expect(screen.getByLabelText('Select maintenance room 304')).toBeEnabled();
 });
 it('routes only the eleven approved dirty findings to the existing cleaner assignment controls',async()=>{
  const descriptions=['Toilet dirty','Fan dirty','Curtain dirty','Floor trap dirty','Table dirty','Door dirty','Wardrobe dirty','Bed dirty'];
  const dirty=[{...base,id:'dirty',reference_no:'DIRTY',room_no:'809',status:'second_inspection' as const,utmspace_defects:descriptions.join('\n'),defects:descriptions.map(description=>({description,status:'open'}))},
   {...base,id:'mixed',reference_no:'MIXED',room_no:'712',status:'second_inspection' as const,utmspace_defects:'Fan dirty\nWindow dirty',defects:[{description:'Fan dirty',status:'open'},{description:'Window dirty',status:'open'}]}];
  mocks.assign.mockResolvedValue({count:1});
  render(<CheckoutProgressTable rows={dirty} cleaners={[{id:'c1',full_name:'Cleaner'}]} isAdmin canAssignCleaner/>);
  expect(screen.getByRole('cell',{name:'Cleaning Only · Assign Cleaner'})).toBeInTheDocument();
  expect(screen.queryByRole('cell',{name:'No Defect · Assign Cleaner'})).not.toBeInTheDocument();
  expect(screen.getByRole('cell',{name:'Awaiting Maintenance'})).toBeInTheDocument();
  expect(screen.getByLabelText('Select room 809')).toBeEnabled();
  expect(screen.getByLabelText('Select room 712')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Select room 809'));
  fireEvent.change(screen.getByLabelText('Cleaner / Housekeeping'),{target:{value:'c1'}});
  fireEvent.click(screen.getByRole('button',{name:'Assign 1 room(s) to cleaner'}));
  await waitFor(()=>expect(mocks.assign).toHaveBeenCalledWith(['dirty'],'c1','cleaner'));
 });
 it('uses the cleaning-only status returned by the shared room-progress view',()=>{
  const row:CheckoutProgressRow={id:'dirty',room_no:'B812',reference_no:'DIRTY',status:'second_inspection',assigned_to:null,cleaner_id:null,created_at:base.created_at,block_code:'B',maintenance_name:null,cleaner_name:null,defect_count:0,remaining_count:0,painting_status:null,progress_status:'cleaning_only_cleaner',can_assign_cleaner:true,can_assign_maintenance:false,can_assign_painting:false};
  render(<CheckoutProgressTable rows={[row]} cleaners={[{id:'c1',full_name:'Cleaner'}]} isAdmin canAssignCleaner/>);
  expect(screen.getByRole('cell',{name:'Cleaning Only · Assign Cleaner'})).toBeInTheDocument();
  expect(screen.getByLabelText('Select room B812')).toBeEnabled();
 });
 it('assigns selected eligible rooms and blocks unfinished rooms',async()=>{
  mocks.assign.mockResolvedValue({count:2});render(<CheckoutProgressTable rows={rows} cleaners={[{id:'c1',full_name:'Cleaner'}]} isAdmin canAssignCleaner/>);
  expect(screen.getByLabelText('Select room 103')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Select room 101'));fireEvent.click(screen.getByLabelText('Select room 102'));
  fireEvent.change(screen.getByLabelText('Cleaner / Housekeeping'),{target:{value:'c1'}});
  fireEvent.click(screen.getByRole('button',{name:'Assign 2 room(s) to cleaner'}));
  await waitFor(()=>expect(mocks.assign).toHaveBeenCalledWith(['1','2'],'c1','cleaner'));
  expect(await screen.findByText('2 room(s) assigned successfully.')).toBeInTheDocument();expect(mocks.refresh).toHaveBeenCalled();
 });
 it('hides assignment controls without coordinator permission',()=>{render(<CheckoutProgressTable rows={rows} cleaners={[]} isAdmin canAssignCleaner={false}/>);expect(screen.queryByLabelText('Select room 101')).not.toBeInTheDocument()});
});

describe('checkout maintenance bulk assignment',()=>{
 it('assigns selected unassigned rooms and blocks rooms already in progress',async()=>{
  const awaiting=[{...base,id:'a',reference_no:'A',room_no:'204',status:'second_inspection' as const,defects:[{description:'Fan',status:'open'}]},{...base,id:'b',reference_no:'B',room_no:'205',status:'second_inspection' as const,defects:[{description:'Room Wall Moldy',status:'open'}]},rows[2]];
  mocks.assign.mockResolvedValue({count:2});
  render(<CheckoutProgressTable rows={awaiting} cleaners={[]} maintenanceWorkers={[{id:'m1',full_name:'Abdullah'}]} isAdmin canAssignCleaner={false}/>);
  expect(screen.getByLabelText('Select maintenance room 103')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Select maintenance room 204'));
  fireEvent.click(screen.getByLabelText('Select maintenance room 205'));
  fireEvent.change(screen.getByLabelText('Maintenance'),{target:{value:'m1'}});
  fireEvent.click(screen.getByRole('button',{name:'Assign 2 room(s) to maintenance'}));
  await waitFor(()=>expect(mocks.assign).toHaveBeenCalledWith(['a','b'],'m1','maintenance'));
 });
});

it('filters blocks and clears selected rooms when changing blocks',()=>{
 const data=[{...base,id:'a1',reference_no:'A1',room_no:'101',status:'second_inspection' as const,defects:[{description:'Fan',status:'open'}]},{...base,id:'b1',reference_no:'B1',room_no:'101',block:{code:'B'},status:'second_inspection' as const,defects:[{description:'Fan',status:'open'}]}];
 render(<CheckoutProgressTable rows={data} cleaners={[]} maintenanceWorkers={[{id:'m1',full_name:'Abdullah'}]} isAdmin canAssignCleaner={false}/>);
 fireEvent.click(screen.getByRole('button',{name:'Block A'}));
 fireEvent.click(screen.getByLabelText('Select maintenance room 101'));
 expect(screen.getByRole('button',{name:'Assign 1 room(s) to maintenance'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Block B'}));
 expect(screen.queryByText('A1')).not.toBeInTheDocument();
 expect(screen.getByText('B1')).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Assign 0 room(s) to maintenance'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'All Blocks'}));
 expect(screen.getByText('A1')).toBeInTheDocument();
});

it('searches room numbers together with block filters and clears the query',()=>{
 const data=[
  {...base,id:'a601',reference_no:'A601-ref',room_no:'601',block:{code:'A'},status:'second_inspection' as const,defects:[{description:'Fan',status:'open'}]},
  {...base,id:'b601',reference_no:'B601-ref',room_no:'601',block:{code:'B'},status:'second_inspection' as const,defects:[{description:'Fan',status:'open'}]},
  {...base,id:'b608',reference_no:'B608-ref',room_no:'608',block:{code:'B'},status:'verification' as const,defects:[{description:'Fan',status:'rectified'}]}
 ];
 render(<CheckoutProgressTable rows={data} cleaners={[]} isAdmin canAssignCleaner={false}/>);
 const search=screen.getByRole('searchbox',{name:'Search room'});
 fireEvent.change(search,{target:{value:'b-601'}});
 expect(screen.getByText('B601-ref')).toBeInTheDocument();
 expect(screen.queryByText('A601-ref')).not.toBeInTheDocument();
 expect(screen.queryByText('B608-ref')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Block A'}));
 expect(screen.getByText('No rooms match your search or filters')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'All Blocks'}));
 fireEvent.click(screen.getByRole('button',{name:'Clear room search'}));
 expect(screen.getByText('A601-ref')).toBeInTheDocument();
 expect(screen.getByText('B608-ref')).toBeInTheDocument();
 fireEvent.change(search,{target:{value:'601'}});
 expect(screen.getByText('A601-ref')).toBeInTheDocument();
 expect(screen.getByText('B601-ref')).toBeInTheDocument();
 expect(screen.queryByText('B608-ref')).not.toBeInTheDocument();
});

it('keeps selections across pages and resets them when changing server filters', async () => {
 const row = (id: string, room: string): CheckoutProgressRow => ({
  id, room_no: room, reference_no: id, status: 'second_inspection', assigned_to: null, cleaner_id: null,
  created_at: base.created_at, block_code: 'A', maintenance_name: null, cleaner_name: null,
  defect_count: 1, remaining_count: 1, painting_status: null, progress_status: 'awaiting_maintenance',
  can_assign_cleaner: false, can_assign_maintenance: true, can_assign_painting: false,
 });
 const pagination: CheckoutProgressPagination = {
  blocks: ['A', 'B', 'C', 'D'], filters: { block: 'A', status: 'awaiting_maintenance', room: '' }, page: 1, hasNext: true,
 };
 const table = (rooms: CheckoutProgressRow[], page: CheckoutProgressPagination) => <CheckoutProgressTable
  rows={rooms} pagination={page} cleaners={[]} maintenanceWorkers={[{id:'m1',full_name:'Abdullah'}]} isAdmin canAssignCleaner={false}
 />;
 const {rerender} = render(table([row('a', '101')], pagination));
 fireEvent.click(screen.getByLabelText('Select maintenance room 101'));
 fireEvent.click(screen.getByRole('button', { name: 'Next' }));
 expect(mocks.push).toHaveBeenCalledWith('/admin/checkouts?block=A&status=awaiting_maintenance&page=2', { scroll: false });
 rerender(table([row('b', '102')], {...pagination, page: 2, hasNext: false}));
 fireEvent.click(screen.getByLabelText('Select all available maintenance rooms'));
 expect(screen.getByRole('button', { name: 'Assign 2 room(s) to maintenance' })).toBeInTheDocument();
 fireEvent.click(screen.getByLabelText('Select all available maintenance rooms'));
 expect(screen.getByRole('button', { name: 'Assign 1 room(s) to maintenance' })).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Block C' }));
 expect(mocks.replace).toHaveBeenCalledWith('/admin/checkouts?block=C&status=awaiting_maintenance', { scroll: false });
 expect(screen.getByRole('button', { name: 'Assign 0 room(s) to maintenance' })).toBeDisabled();
 fireEvent.change(screen.getByRole('searchbox', { name: 'Search room' }), { target: { value: 'C-101' } });
 await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/admin/checkouts?block=C&status=awaiting_maintenance&room=C-101', { scroll: false }));
});

it('links only rooms waiting for materials to their own request details', () => {
  const inProgress = { ...rows[2], id: '4', reference_no: 'R4', room_no: '104' };
  render(<CheckoutProgressTable rows={[rows[2], inProgress]} cleaners={[]} isAdmin canAssignCleaner={false} pendingMaterialRoomIds={['3']} />);

  const pending = screen.getByRole('link', { name: 'View pending materials for room 103' });
  expect(pending).toHaveTextContent('Pending Material');
  expect(pending).toHaveAttribute('href', '/admin/checkouts/pending-material?room=3');
  expect(screen.getByRole('cell', { name: 'Rectification in Progress' })).toBeInTheDocument();
});

it.each(['assigned','in_progress'])('blocks cleaner selection while General Worker painting is %s',status=>{
 const pending={...rows[0],room_no:'B121',painting:[{status}]};
 render(<CheckoutProgressTable rows={[pending]} cleaners={[{id:'c1',full_name:'Cleaner'}]} isAdmin canAssignCleaner/>);
 expect(screen.getByLabelText('Select room B121')).toBeDisabled();
 expect(screen.getByRole('cell',{name:'Awaiting General Worker · Painting Not Completed'})).toBeInTheDocument();
});

it("shows reopened rooms' current repairs and painting without marking prior paint as current", () => {
 const prior="2026-11-30T00:00:00Z", current="2026-12-16T04:00:00Z";
 const data=[{...base,id:"reinspection",reference_no:"R-new",room_no:"B108",block:{code:"B"},status:"second_inspection" as const,
   reinspection_started_at:current,utmspace_defects:"Wall moldy\nFan dirty",
   defects:[{description:"Wall moldy",status:"rectified",work_scope:"maintenance",created_at:prior},
    {description:"Fan dirty",status:"open",work_scope:"housekeeping",created_at:prior},
    {description:"Wall moldy",status:"open",work_scope:"maintenance",created_at:current}],
   painting:[{status:"completed",created_at:prior}]}];
 const {rerender}=render(<CheckoutProgressTable rows={data} cleaners={[{id:"c1",full_name:"Cleaner"}]} maintenanceWorkers={[{id:"m1",full_name:"Abdullah"}]} isAdmin canAssignCleaner/>);
 expect(screen.getByText("0/1 defects")).toBeInTheDocument();
 expect(screen.getByRole("progressbar",{name:"Room B108 repair completion"})).toHaveValue(0);
 expect(screen.getByRole("cell",{name:"Awaiting Maintenance · Painting Work Only"})).toBeInTheDocument();
 expect(screen.queryByRole("link",{name:"Completed"})).not.toBeInTheDocument();
 expect(screen.getByLabelText("Select maintenance room B108")).toBeEnabled();
 expect(screen.getByLabelText("Select room B108")).toBeDisabled();
 rerender(<CheckoutProgressTable rows={[{...data[0],painting:[...data[0].painting,{status:"assigned",created_at:current}]}]} cleaners={[{id:"c1",full_name:"Cleaner"}]} maintenanceWorkers={[{id:"m1",full_name:"Abdullah"}]} isAdmin canAssignCleaner/>);
 expect(screen.getByRole("link",{name:"Assigned"})).toBeInTheDocument();
});

it("does not require maintenance for a cleaning-only reinspection after previous repair", () => {
 const prior="2026-11-30T00:00:00Z",current="2026-12-16T04:00:00Z";
 const row={...base,id:"clean-round",reference_no:"R-clean",room_no:"B112",block:{code:"B"},status:"second_inspection" as const,
  reinspection_started_at:current,utmspace_defects:"Wall moldy",
  defects:[{description:"Wall moldy",status:"rectified",work_scope:"maintenance",created_at:prior},{description:"Toilet dirty",status:"open",work_scope:"housekeeping",created_at:current}],
  painting:[{status:"completed",created_at:prior}]};
 render(<CheckoutProgressTable rows={[row]} cleaners={[{id:"c1",full_name:"Cleaner"}]} maintenanceWorkers={[{id:"m1",full_name:"Abdullah"}]} isAdmin canAssignCleaner/>);
 expect(screen.getByRole("cell",{name:"Cleaning Only · Assign Cleaner"})).toBeInTheDocument();
 expect(screen.getByLabelText("Select room B112")).toBeEnabled();
 expect(screen.getByLabelText("Select maintenance room B112")).toBeDisabled();
});
