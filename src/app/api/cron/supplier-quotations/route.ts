import { NextResponse } from 'next/server';
import { retryQueuedSupplierQuotations } from '@/lib/compliance-approval-delivery';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=180;
export async function GET(request:Request){
 const secret=process.env.CRON_SECRET;
 if(!secret||request.headers.get('authorization')!==`Bearer ${secret}`)return NextResponse.json({error:'Unauthorized'},{status:401});
 try{await retryQueuedSupplierQuotations();return NextResponse.json({ok:true});}
 catch{return NextResponse.json({error:'Unable to check queued supplier quotation emails.'},{status:503});}
}
