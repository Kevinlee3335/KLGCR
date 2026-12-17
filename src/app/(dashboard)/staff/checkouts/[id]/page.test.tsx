import {render,screen,cleanup,fireEvent} from '@testing-library/react';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import type {ReactNode} from 'react';
const state = vi.hoisted(() => ({
 actor: { id: 'tech', role: 'maintenance_staff' },
 room: { status: 'rectification', cleaner_id: 'cleaner', occupancy_exception:null as string|null, inspection_notes: 'Fan dirty\nDoor dirty\nWardrobe dirty\nBed dirty\nWardrobe moldy\nWindow broken' },
}));
vi.mock('next/navigation',()=>({notFound:()=>{throw new Error('NOT_FOUND')}}));
vi.mock('@/lib/auth',()=>({requireRole:async()=>state.actor}));
vi.mock('@/components/app-shell',()=>({AppShell:({children}:{children:ReactNode})=><main>{children}</main>}));
vi.mock('../actions',()=>({completeRectification:vi.fn(),completeCleaning:vi.fn(),reportCleaningDefects:vi.fn()}));
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({from:(table:string)=>{
 const data=table==='checkout_rooms'?{id:'room',reference_no:'TEST',room_no:'805',assigned_to:'tech',...state.room}:table==='checkout_defects'?[{id:'a',description:'Fan broken',status:'open',source:'utmspace'},{id:'b',description:'Tap leaking',status:'open',source:'utmspace'},{id:'c',description:'Chair',status:'rectified',source:'utmspace'},{id:'external',description:'Wardrobe moldy',status:'open',source:'utmspace',work_scope:'utmspace_reference',utmspace_pdf_source:{sourceId:'DF-external',originalItem:'Almari',originalFinding:'berkulat'}},...['Fan dirty','Door dirty','Wardrobe dirty','Bed dirty','Cobwebs on ceiling'].map((description,i)=>({id:`clean-${i}`,description,status:'open',source:'utmspace', ...(state.room.occupancy_exception&&i===0?{utmspace_pdf_source:{occupancyException:true}}:{})}))]:[];
 const q={select:()=>q,is:()=>q,eq:()=>q,order:()=>q,single:async()=>({data}),then:(resolve:(r:unknown)=>unknown)=>Promise.resolve({data}).then(resolve)};return q;
}})}));
import Page from './page';
vi.mock('./room-sections', () => ({ RoomEvidence: () => null, RoomHistory: () => null }));
beforeEach(() => {
 state.actor = { id: 'tech', role: 'maintenance_staff' };
 state.room = { status: 'rectification', cleaner_id: 'cleaner', occupancy_exception:null, inspection_notes: 'Fan dirty\nDoor dirty\nWardrobe dirty\nBed dirty\nWardrobe moldy\nWindow broken' };
});
afterEach(cleanup);
it('offers a separate photo and update submission for each open defect',async()=>{
 const {container}=render(await Page({params:Promise.resolve({id:'room'}),searchParams:Promise.resolve({})}));
 expect(screen.getAllByText('Pending Repair')).toHaveLength(2);
 expect(screen.getByText('Done')).toBeInTheDocument();
 const buttons=screen.getAllByRole('button',{name:'Update this defect'});expect(buttons).toHaveLength(2);
 expect(buttons.map(b=>b.closest('form')?.querySelector<HTMLInputElement>('input[name=rectifiedDefects]')?.value)).toEqual(['a','b']);
 for(const button of buttons){const form=button.closest('form')!;expect(form.querySelectorAll('[name=rectifiedDefects]')).toHaveLength(1);expect(form.querySelector('input[type=file][multiple]')).toBeInTheDocument();expect(form.querySelector('input[capture=environment]')).toBeInTheDocument();expect(form.querySelector('textarea')).toBeRequired()}
 for (const description of ['Fan dirty','Door dirty','Wardrobe dirty','Bed dirty','Cobwebs on ceiling']) expect(screen.queryByText(description)).toBeNull();
 expect(screen.getByText('Window broken')).toBeInTheDocument();
 expect(screen.queryByText('Wardrobe moldy')).toBeNull();
 expect(container.querySelector('form form')).toBeNull();
});

it('lets the assigned cleaner report a new defect or complete cleaning', async () => {
 state.actor = { id: 'cleaner', role: 'cleaner' };
 state.room.status = 'cleaning';
 const { container } = render(await Page({params:Promise.resolve({id:'room'}),searchParams:Promise.resolve({})}));
 expect(screen.getAllByText('Pending Cleaning')).toHaveLength(5);
 expect(screen.getByText('Done')).toBeInTheDocument();
 for (const description of ['Fan dirty','Door dirty','Wardrobe dirty','Bed dirty','Cobwebs on ceiling']) expect(screen.getByText(description)).toBeInTheDocument();
 expect(screen.queryByText('Wardrobe moldy')).toBeNull();
 expect(screen.getByRole('button', { name: 'Complete Cleaning' })).toBeInTheDocument();
 fireEvent.click(screen.getByText('Report New Defect'));
 fireEvent.change(screen.getByRole('combobox', { name: 'Defect item' }), { target: { value: 'Lighting' } });
 fireEvent.change(screen.getByRole('combobox', { name: 'Defect issue' }), { target: { value: 'Not Working' } });
 const report = screen.getByRole('button', { name: 'Submit Defect Report' }).closest('form');
 expect(report?.querySelector('[name=cleanerDefects]')).toHaveValue('[{"description":"Room · Lighting · Not Working"}]');
 expect(report?.querySelector('input[type=file], textarea, input[type=checkbox]')).toBeNull();
 expect(container.querySelector('form form')).toBeNull();
});

it('denies room details to a cleaner who is not assigned to the room', async () => {
 state.actor = { id: 'other', role: 'cleaner' };
 state.room.status = 'cleaning';
 await expect(Page({params:Promise.resolve({id:'room'}),searchParams:Promise.resolve({})})).rejects.toThrow('NOT_FOUND');
});

it('shows completed housekeeping as Done after the actual room cleaning stage completes',async()=>{
 state.actor={id:'cleaner',role:'cleaner'};state.room.status='ready_for_occupancy';
 const {container}=render(await Page({params:Promise.resolve({id:'room'}),searchParams:Promise.resolve({})}));
 expect(screen.queryByText('Pending Cleaning')).toBeNull();
 expect(screen.getAllByText('Done')).toHaveLength(6);
 expect(container.querySelectorAll('.defect-list .status-rectified')).toHaveLength(6);
 expect(container.querySelectorAll('.defect-list .status-open')).toHaveLength(2);
 expect(screen.getAllByText('Pending Repair')).toHaveLength(2);
 expect(container.querySelector('.defect-list')).toHaveTextContent('Fan dirty');
 expect(screen.queryByRole('button',{name:'Complete Cleaning'})).toBeNull();
});

it('shows a Ready occupancy exception as cleaning not performed and never attributes completion to the assigned cleaner',async()=>{
 state.actor={id:'cleaner',role:'cleaner'};state.room.status='ready_for_occupancy';state.room.occupancy_exception='UTMSPACE placed a tenant in the room on 17/12/2026. Cleaning was not performed.';
 const {container}=render(await Page({params:Promise.resolve({id:'room'}),searchParams:Promise.resolve({})}));
 expect(screen.getByText('Ready for Occupancy')).toBeInTheDocument();
 expect(screen.getByText(state.room.occupancy_exception)).toBeInTheDocument();
 expect(screen.getByText('Not performed — already occupied')).toBeInTheDocument();
 expect(screen.getAllByText('Pending Cleaning')).toHaveLength(4);
 expect(container.querySelectorAll('.defect-list .status-rectified')).toHaveLength(1);
 expect(screen.queryByRole('button',{name:'Complete Cleaning'})).toBeNull();
 expect(screen.queryByText('Your work for this room is complete, or it is awaiting another team.')).toBeNull();
});
