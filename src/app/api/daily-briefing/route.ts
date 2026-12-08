import {NextRequest,NextResponse} from 'next/server';
import {getSessionProfile} from '@/lib/auth';
import {createAdminClient} from '@/lib/supabase/admin';
import {loadDailyBriefing} from '@/lib/daily-briefing.server';
import {briefingDate} from '@/lib/daily-briefing';
export const dynamic='force-dynamic';
export const preferredRegion='sin1';
export const maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
async function activeProfile(){
 const profile=await getSessionProfile();if(!profile)return null;
 const check=await createAdminClient().from('profiles').select('id').eq('id',profile.id).eq('is_active',true).is('deleted_at',null).maybeSingle();
 if(check.error)throw Error('Profile unavailable');return check.data?profile:null;
}
export async function GET(req:NextRequest){
 try{
  const profile=await activeProfile();if(!profile)return json({error:'Sign in to view your briefing.'},401);
  if(req.nextUrl.searchParams.get('check')==='1'){
   const date=briefingDate();const result=await createAdminClient().from('daily_briefing_views').select('user_id').eq('user_id',profile.id).eq('briefing_date',date).maybeSingle();
   if(result.error)throw Error('Briefing history unavailable');return json({owner:profile.id,date,due:!result.data});
  }
  return json(await loadDailyBriefing(profile));
 }catch{return json({error:'Unable to load Daily Briefing. Please retry.'},503);}
}
export async function POST(req:NextRequest){
 if(req.headers.get('origin')!==req.nextUrl.origin)return json({error:'Invalid origin.'},403);
 try{
  const profile=await activeProfile();if(!profile)return json({error:'Sign in to view your briefing.'},401);
  const input=await req.json().catch(()=>null);
  if(input?.date!==briefingDate())return json({error:'The Malaysia date has changed. Refresh your briefing.'},409);
  // Server time and identity only: the caller cannot claim another account or day.
  const result=await createAdminClient().from('daily_briefing_views').insert({user_id:profile.id,briefing_date:briefingDate()});
  if(result.error?.code==='23505')return json({claimed:false});
  if(result.error)throw Error('Unable to save briefing view');
  return json({claimed:true});
 }catch{return json({error:'Unable to record today’s briefing. Please retry.'},503);}
}
