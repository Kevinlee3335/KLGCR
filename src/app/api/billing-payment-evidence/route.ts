import {cachedPaymentEvidencePdf} from '@/lib/payment-evidence-cache';
import {getSessionProfile} from '@/lib/auth';
import {loadBillingPaymentEvidence} from '@/lib/billing-payment-evidence';
import {membershipPaymentEvidencePdf} from '@/lib/membership-payment-evidence-pdf';
import {validPaymentListMonth} from '@/lib/membership-payment-list';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=300;
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
export async function GET(request:Request){
 const user=await getSessionProfile();
 if(!user||!['admin','management_viewer'].includes(user.role))return new Response('Access denied',{status:403,headers});
 const query=new URL(request.url).searchParams,kind=query.get('kind'),month=query.get('month')||'';
 if(!['rental','utility'].includes(kind||'')||!validPaymentListMonth(month))return new Response('Select Rental or Utilities and a valid payment month.',{status:400,headers});
 try{
  const category=kind as 'rental'|'utility';
  const pdf=await cachedPaymentEvidencePdf({kind:category,month,scope:category,build:async()=>{
   const entries=await loadBillingPaymentEvidence(category,month);
   return membershipPaymentEvidencePdf({month,entries,category});
  }});
  return new Response(new Uint8Array(pdf),{headers:{...headers,'Content-Type':'application/pdf','Content-Disposition':`inline; filename="KLGCR-${category}-Receipts-Payment-Proofs-${month}.pdf"`}});
 }catch{return new Response('Unable to prepare complete payment evidence. Please check the saved receipts and proofs.',{status:503,headers});}
}
