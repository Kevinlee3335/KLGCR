import {NextResponse} from 'next/server';
import {queueDueBillingPaymentEvidenceDeliveries,deliverDueBillingPaymentEvidenceDeliveries} from '@/lib/billing-payment-evidence-delivery';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=300;

export async function GET(request:Request){
 const secret=process.env.CRON_SECRET;
 if(!secret||request.headers.get('authorization')!==`Bearer ${secret}`)return NextResponse.json({error:'Unauthorized'},{status:401});
 try{
  // Only closed payment months are queued. Daily executions recover missed runs
  // and retry the same immutable monthly delivery, never create duplicate mail.
  const queued=await queueDueBillingPaymentEvidenceDeliveries();
  const deliveries=await deliverDueBillingPaymentEvidenceDeliveries();
  return NextResponse.json({queued,deliveries},{headers:{'Cache-Control':'private, no-store'}});
 }catch{
  console.error('Monthly Rental and Utilities payment documents remain pending');
  return NextResponse.json({error:'Unable to complete the monthly payment document worker.'},{status:503,headers:{'Cache-Control':'private, no-store'}});
 }
}
