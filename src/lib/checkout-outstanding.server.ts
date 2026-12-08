import {createClient} from './supabase/server';
import type {BriefingRoom} from './daily-briefing';
import type {Profile} from './types';

/** Session/RLS read only. Staff ownership is always derived from the profile. */
export async function loadOutstandingCheckoutSource(profile:Profile):Promise<BriefingRoom[]> {
 const db=await createClient(),rooms:BriefingRoom[]=[];
 for(let start=0;;start+=500){
  let query=db.from('checkout_rooms').select('id,block_id,room_no,status,assigned_to,cleaner_id,block:blocks!block_id(code),assignee:profiles!assigned_to(full_name),cleaner:profiles!cleaner_id(full_name),checkout_defects(description,status,work_scope)').is('deleted_at',null).is('batch_archived_at',null).order('id').range(start,start+499);
  if(profile.role==='maintenance_staff')query=query.eq('assigned_to',profile.id);
  else if(profile.role==='cleaner')query=query.eq('cleaner_id',profile.id);
  else if(!['admin','management_viewer'].includes(profile.role))throw Error('Access denied');
  const {data,error}=await query;
  if(error)throw Error('Unable to load outstanding rooms. Please refresh.');
  rooms.push(...(data??[]) as unknown as BriefingRoom[]);
  if((data?.length??0)<500)return rooms;
 }
}
