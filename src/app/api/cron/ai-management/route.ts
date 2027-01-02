import {NextResponse} from 'next/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {runManagementCheck} from '@/lib/ai-management-runner';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const preferredRegion='sin1';
export const maxDuration=120;

export async function GET(request:Request){
  const secret=process.env.CRON_SECRET;
  if(!secret||request.headers.get('authorization')!==`Bearer ${secret}`)return NextResponse.json({error:'Unauthorized'},{status:401});
  // Production-only, explicit enablement. Preview/local tests cannot accidentally
  // create real monitoring records or make chargeable requests.
  if(process.env.KLGCR_AI_MANAGEMENT_ENABLED!=='true'||process.env.VERCEL_ENV!=='production'||process.env.VERCEL_GIT_COMMIT_REF!=='main')
    return NextResponse.json({enabled:false,ran:false});
  try{
    const result=await runManagementCheck(createAdminClient());
    return NextResponse.json(result,{status:result.ok?200:503});
  }catch{return NextResponse.json({ok:false,error:'Monitoring check unavailable'},{status:503});}
}
