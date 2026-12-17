import type {SupabaseClient} from '@supabase/supabase-js';
import {describe,expect,it,vi} from 'vitest';
import {loadCheckoutHistoryStaffNames} from './checkout-history-staff.server';
const maintenance='5ef5b933-d80a-46c5-b91b-50e13fae78fe';
const cleaner='83d56c84-6e2f-4370-88a4-34354126e0f9';
const task='56faa3b5-2231-46d0-bf80-ad2c0c75b598';
const outside='eec8660c-a59d-4321-b04e-fe4bb8e0196a';
function client(lookup:(ids:string[])=>unknown){
 const inList=vi.fn((_key:string,ids:string[])=>Promise.resolve(lookup(ids)));
 const select=vi.fn(()=>({in:inList}));
 const from=vi.fn(()=>({select}));
 return {db:{from} as unknown as SupabaseClient,from,select,inList};
}
describe('checkout history exact staff lookup',()=>{
 it('deduplicates known historical assignee IDs and ignores unrelated UUIDs',async()=>{
  const c=client(()=>({data:[{id:maintenance,full_name:'Historic Maintenance'},{id:cleaner,full_name:'Historic Cleaner'},{id:outside,full_name:'Unexpected row'}],error:null}));
  const events=[
   {action:'bulk_assigned',notes:'maintenance assigned to '+maintenance},
   {action:'bulk_assigned',notes:'cleaner assigned to '+cleaner},
   {action:'bulk_assigned',notes:'maintenance assigned to '+maintenance},
   {action:'painting_defects_rectified',notes:'Painting task '+task+' (GW): 1 matching defects rectified.'},
   {action:'rectification_completed',notes:'Ordinary staff note mentioning reference '+outside}
  ];
  const before=JSON.stringify(events),names=await loadCheckoutHistoryStaffNames(c.db,events);
  expect(c.from).toHaveBeenCalledExactlyOnceWith('profiles');
  expect(c.select).toHaveBeenCalledExactlyOnceWith('id,full_name');
  expect(c.inList).toHaveBeenCalledExactlyOnceWith('id',[maintenance,cleaner]);
  expect([...names]).toEqual([[maintenance,'Historic Maintenance'],[cleaner,'Historic Cleaner']]);
  expect(JSON.stringify(events)).toBe(before);
 });
 it('does not look up unrelated text or painting IDs',async()=>{
  const c=client(()=>({data:[],error:null}));
  expect(await loadCheckoutHistoryStaffNames(c.db,[{action:'record_created',notes:'Reference '+outside},{action:'painting_defects_rectified',notes:'Painting task '+task+' (GW): 1 matching defects rectified.'}])).toEqual(new Map());
  expect(c.from).not.toHaveBeenCalled();
 });
 it('retains available historical identity only, using empty map for unreadable profiles',async()=>{
  const empty=client(()=>({data:[],error:null}));
  const denied=client(()=>({data:null,error:{message:'Not permitted'}}));
  const failed=client(()=>{throw new Error('Network unavailable');});
  const events=[{action:'bulk_assigned',notes:'cleaner assigned to '+cleaner}];
  for(const c of [empty,denied,failed])expect(await loadCheckoutHistoryStaffNames(c.db,events)).toEqual(new Map());
 });
});
