import type {SupabaseClient} from '@supabase/supabase-js';
import {checkoutHistoryReferencedStaffIds} from './checkout-history';

type HistoryEntry = Readonly<Record<string,unknown>>;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Resolve only staff explicitly named by a historical event, not the current
 * assignee. The caller's existing session/RLS governs visibility, including
 * inactive/deleted profiles; no privileged client or broad profile read. */
export async function loadCheckoutHistoryStaffNames(db:SupabaseClient,events:readonly HistoryEntry[]):Promise<ReadonlyMap<string,string>> {
 const ids=[...new Set(events.flatMap(event=>checkoutHistoryReferencedStaffIds(event.action,event.notes)).filter(id=>uuid.test(id)).map(id=>id.toLowerCase()))];
 const names=new Map<string,string>();
 for(let start=0;start<ids.length;start+=100){
  const chunk=ids.slice(start,start+100),requested=new Set(chunk);
  try{
   const result=await db.from('profiles').select('id,full_name').in('id',chunk);
   if(result.error)continue;
   for(const profile of result.data||[]){
    const id=typeof profile.id==='string'?profile.id.toLowerCase():'';
    if(!requested.has(id)||typeof profile.full_name!=='string'||!profile.full_name.trim())continue;
    names.set(id,profile.full_name.trim());
   }
  }catch{
   // An old or unavailable profile is not grounds to fabricate a name or
   // display its internal UUID. The formatter supplies a role fallback.
  }
 }
 return names;
}
