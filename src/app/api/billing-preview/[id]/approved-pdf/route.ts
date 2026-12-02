import {NextRequest,NextResponse} from 'next/server';
import {getSessionProfile} from '@/lib/auth';
import {billingPreviewEnabled} from '@/lib/billing-preview';
import {createAdminClient} from '@/lib/supabase/admin';
import {withBillingApproval,type BillingApproval} from '@/lib/billing-approval';
import {approvedBillingPdf} from '@/lib/billing-approved-pdf';
export const runtime='nodejs';
export const maxDuration=60;
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
export async function GET(_req:NextRequest,{params}:{params:Promise<{id:string}>}){
 const profile=await getSessionProfile();
 if(!billingPreviewEnabled()||profile?.role!=='admin')return NextResponse.json({error:'Administrator access required'},{status:403,headers});
 const {id}=await params;
 if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))return NextResponse.json({error:'Invalid invoice pack'},{status:400,headers});
 const db=createAdminClient();
 const [run,approval]=await Promise.all([db.from('billing_preview_runs').select('snapshot').eq('id',id).single(),db.from('billing_run_approvals').select('*').eq('run_id',id).single()]);
 if(run.error||approval.error||!run.data||!approval.data)return NextResponse.json({error:'Approved invoice pack not found'},{status:404,headers});
 const snapshot=withBillingApproval(run.data.snapshot,approval.data as BillingApproval);
 if(!snapshot.approval)return NextResponse.json({error:'James approval required'},{status:409,headers});
 try{
  const pdf=await approvedBillingPdf(db,id,snapshot);
  return new NextResponse(new Uint8Array(pdf),{headers:{...headers,'Content-Type':'application/pdf','Content-Disposition':`inline; filename="KLGCR-${snapshot.kind}-${snapshot.period}-approved.pdf"`}});
 }catch{return NextResponse.json({error:'Unable to prepare the complete signed PDF. No email was sent.'},{status:503,headers});}
}
