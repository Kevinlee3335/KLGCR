import {NextRequest,NextResponse} from 'next/server';
import {getSessionProfile} from '@/lib/auth';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {BillingEvidenceError,tenantBillingPdf} from '@/lib/billing-tenant-pdf';
import {buildBillingPrintHtml} from '@/lib/billing-print-template';
import {withBillingApproval,type BillingApproval} from '@/lib/billing-approval';
import {isBillingDocumentKind,billingKindTitle} from '@/lib/billing-documents';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=60;
export async function GET(req:NextRequest,{params}:{params:Promise<{id:string;line:string}>}){
 const p=await getSessionProfile();if(!p||!['admin','management_viewer'].includes(p.role))return NextResponse.json({error:'Access denied'},{status:403});
 const {id,line}=await params;if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)||!/^(0|[1-9]\d{0,3})$/.test(line))return NextResponse.json({error:'Invalid billing document'},{status:400});
 try{
  const db=await createClient();const [pack,approval]=await Promise.all([db.from('billing_preview_runs').select('id,kind,period,snapshot,historical_balance').eq('id',id).maybeSingle(),db.from('billing_run_approvals').select('*').eq('run_id',id).maybeSingle()]);
  if(pack.error||approval.error)throw Error();if(!pack.data||!isBillingDocumentKind(pack.data.kind)||!Array.isArray(pack.data.snapshot?.lines)||!pack.data.snapshot.lines[Number(line)])return NextResponse.json({error:'Billing document not found'},{status:404});
  if(pack.data.historical_balance)return NextResponse.json({error:'Historical opening balance; refer to its saved source in the company ledger.'},{status:409});
  const snapshot=withBillingApproval(pack.data.snapshot,approval.data as BillingApproval|null),selected=snapshot.lines[Number(line)];
  if(approval.data && !snapshot.approval)return NextResponse.json({error:'The saved approval signature could not be verified.'},{status:409});
  const fileName=`${billingKindTitle(pack.data.kind)}-${pack.data.period}-${selected.billNo}`.replace(/[^A-Za-z0-9._-]/g,'_');
  const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
  if(req.nextUrl.searchParams.get('download')==='1'){
   const pdf=await tenantBillingPdf(createAdminClient(),id,snapshot,Number(line));
   return new NextResponse(new Uint8Array(pdf),{headers:{...headers,'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="${fileName}.pdf"`}});
  }
  const html=buildBillingPrintHtml({...snapshot,lines:[selected],total:selected.amount},new URL('/billing/logo.jpg',req.url).href).replace('Test preview · No automatic printer submission',snapshot.approval?'Approved invoice · James E-signature':'Pending James approval');
  return new NextResponse(html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Disposition':`inline; filename="${fileName}.html"`}});
 }catch(error){
  const missing=error instanceof BillingEvidenceError;
  return NextResponse.json({error:missing?error.message:'Unable to open the complete saved billing document. Please retry.'},{status:missing?409:503,headers:{'Cache-Control':'private, no-store'}});
 }
}
