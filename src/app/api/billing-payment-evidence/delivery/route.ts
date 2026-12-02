import {after,NextResponse} from 'next/server';
import {getSessionProfile} from '@/lib/auth';
import {validPaymentListMonth} from '@/lib/membership-payment-list';
import {getBillingPaymentEvidenceDeliveryStatus,queueBillingPaymentEvidenceDelivery,deliverBillingPaymentEvidenceDelivery} from '@/lib/billing-payment-evidence-delivery';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=300;
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
function scope(request:Request):{kind:'rental'|'utility';month:string}|null{
 const query=new URL(request.url).searchParams,kind=query.get('kind'),month=query.get('month')||'';
 return (kind==='rental'||kind==='utility')&&validPaymentListMonth(month)&&month>='2026-11'&&month<'2100-01'?{kind,month}:null;
}

export async function GET(request:Request){
 const user=await getSessionProfile();
 if(!user||!['admin','management_viewer'].includes(user.role))return NextResponse.json({error:'Access denied'},{status:403,headers});
 const input=scope(request);
 if(!input)return NextResponse.json({error:'Select a billing type and payment month.'},{status:400,headers});
 try{return NextResponse.json(await getBillingPaymentEvidenceDeliveryStatus(input.kind,input.month),{headers});}
 catch{return NextResponse.json({error:'Unable to check the monthly payment email.'},{status:503,headers});}
}

export async function POST(request:Request){
 const user=await getSessionProfile();
 if(user?.role!=='admin')return NextResponse.json({error:'Admin permission required'},{status:403,headers});
 if(request.headers.get('origin')!==new URL(request.url).origin||!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return NextResponse.json({error:'Open this action from KLGCR.'},{status:403,headers});
 const input=scope(request);
 if(!input)return NextResponse.json({error:'Select a billing type and payment month.'},{status:400,headers});
 let body:unknown;
 try{body=await request.json();}catch{return NextResponse.json({error:'Confirm sending the monthly documents to Joey.'},{status:400,headers});}
 if(!body||typeof body!=='object'||(body as {confirm?:unknown}).confirm!==true||Object.keys(body).some(key=>key!=='confirm'))return NextResponse.json({error:'Confirm sending the monthly documents to Joey.'},{status:400,headers});
 try{
  const delivery=await queueBillingPaymentEvidenceDelivery(input.kind,input.month,user.id);
  if(delivery.id&&['pending','uncertain'].includes(delivery.status))after(async()=>{
   try{await deliverBillingPaymentEvidenceDelivery(delivery.id!);}
   catch{console.error('Monthly Rental or Utilities payment email remains pending');}
  });
  return NextResponse.json(delivery,{status:delivery.status==='sent'?200:202,headers});
 }catch{return NextResponse.json({error:'Unable to queue this closed payment month. Check the saved receipts and email status.'},{status:503,headers});}
}
