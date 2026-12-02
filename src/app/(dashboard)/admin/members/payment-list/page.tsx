import { Suspense } from "react";
import { DirectPageLink } from "@/components/direct-page-link";
import Link from "next/link";
import { MonthlyPaymentReportSend } from "@/components/monthly-payment-report-send";
import { documentReviewers } from "@/lib/document-review-status";
import { BILLING_APPROVER_ID } from "@/lib/billing-approval";
import {MembershipPaymentDelete} from "@/components/membership-payment-delete";
import "../membership-compact.css";
import {Printer,ArrowLeft,FileText} from "lucide-react";
import {MembershipReceiptNumber} from "@/components/membership-receipt-number";
import {AppShell} from "@/components/app-shell";
import {MembershipPaymentListRefresh} from "@/components/membership-payment-list-refresh";
import {requireRole} from "@/lib/auth";
import {createAdminClient} from "@/lib/supabase/admin";
import {malaysiaDay,membershipEnabled} from "@/lib/membership";
import {paymentListDate,paymentListMonthLabel,paymentListRange,validPaymentListMonth} from "@/lib/membership-payment-list";
export const dynamic="force-dynamic";
export default async function PaymentListPage({searchParams}:{searchParams:Promise<{month?:string}>}){
 const profile=await requireRole(["admin"]);
 if(!membershipEnabled())return <AppShell profile={profile} title="Monthly Payment List"><p>Membership is not enabled.</p></AppShell>;
 const search=await searchParams;
 const month=validPaymentListMonth(search.month||'')?search.month!:malaysiaDay().slice(0,7);
 const currentMonth=malaysiaDay().slice(0,7);
 const latestMonth=month>currentMonth?month:currentMonth;
 const monthTabs:string[]=[];
 for(let year=2026,monthIndex=8;;){
  const tabMonth=`${year}-${String(monthIndex).padStart(2,'0')}`;
  if(tabMonth>latestMonth)break;
  monthTabs.push(tabMonth);
  if(++monthIndex>12){monthIndex=1;year++;}
 }
 if(!monthTabs.includes(month))monthTabs.push(month);
 monthTabs.sort();
 const db=createAdminClient();
 return <AppShell profile={profile} title="Monthly Payment List"><div className="payment-list-compact"><MembershipPaymentListRefresh/><div className="section-head"><div><p className="eyebrow">GYM MEMBERSHIP · DAILY PAYMENT</p><h2>Monthly Payment List</h2><p className="subtle">New approved registrations and renewals appear automatically in the month of approval. Historical months remain available.</p></div><nav className="payment-list-page-actions" aria-label="Payment list actions"><DirectPageLink className="button secondary" href="/admin/members/deposits"><FileText size={16} aria-hidden="true"/>Deposit receipts & refunds</DirectPageLink><DirectPageLink className="button secondary" href="/admin/members"><ArrowLeft size={16} aria-hidden="true"/>Membership</DirectPageLink></nav></div>
 <section className="panel"><div className="payment-list-controls"><form method="get" className="payment-list-month-form"><label>Month<input type="month" name="month" defaultValue={month} required/></label><button className="button">View</button></form><Link className="button secondary" href={`/admin/members/payment-list/${month}/print`} target="_blank"><Printer size={13}/>Print / PDF</Link><Link className="button secondary" href={`/admin/members/payment-list/${month}/supporting-documents`} target="_blank" rel="noopener noreferrer"><FileText size={13}/>Receipts &amp; payment proofs PDF</Link></div>
 <nav className="payment-month-tabs" aria-label="Monthly payment lists" style={{maxWidth:"100%",overflowX:"auto"}}>{monthTabs.map(m=><DirectPageLink aria-current={m===month?"page":undefined} key={m} href={`?month=${m}`}>{new Date(m+"-01T00:00:00+08:00").toLocaleDateString("en-GB",{month:"short",year:"numeric",timeZone:"Asia/Kuala_Lumpur"})}</DirectPageLink>)}</nav>
   <Suspense key={month} fallback={<p role="status">Loading payments…</p>}><MonthPayments db={db} month={month} /></Suspense>
 </section>
 <Suspense fallback={null}><SavedPaymentReport db={db} month={month} actorId={profile.id}/></Suspense>
 <Suspense fallback={null}><ImportHistory db={db} /></Suspense>
 </div></AppShell>;
}

async function MonthPayments({db, month}: {db: ReturnType<typeof createAdminClient>; month: string}) {
 const {start,end}=paymentListRange(month);
 const all=[];
 let failed=false;
 for(let offset=0;;offset+=500){
  const {data,error}=await db.from('membership_payment_ledger').select('id,collected_on,full_name,member_reference,member_type,source,approved_at,receipt_no,amount,kind').is('deleted_at',null).gte('collected_on',start).lt('collected_on',end).order('collected_on').order('approved_at',{nullsFirst:true}).order('source_row',{nullsFirst:false}).order('id').range(offset,offset+499);
  if(error){failed=true;break;}all.push(...data);if(data.length<500)break;
 }
 const issuedDepositIds = new Set<string>();
 const depositRows = all.filter(row => row.kind === 'access_card_deposit');
 for (let offset=0; offset<depositRows.length; offset+=250) {
  const result=await db.from('deposit_receipts').select('id').eq('source_module','gym').in('id',depositRows.slice(offset,offset+250).map(row=>row.id));
  if(result.error){failed=true;break;}
  for(const row of result.data||[])issuedDepositIds.add(row.id);
 }
 return <>
 <div className="payment-list-heading"><div><h3>{paymentListMonthLabel(month)}</h3><p className="subtle">{all.length} entries · Edit receipt no and click the save icon · Updates automatically</p></div><span className="badge">Live list</span></div>
 {failed?<p className="error">Unable to load this month. Please refresh.</p>:!all.length?<p>No approved payments recorded for this month.</p>:<div className="table-wrap"><table className="table payment-list-table"><colgroup><col style={{width:'4%' }}/><col style={{width:'11%' }}/><col style={{width:'19%' }}/><col style={{width:'30%' }}/><col style={{width:'16%' }}/><col style={{width:'10%' }}/><col style={{width:'10%' }}/></colgroup><thead><tr><th>NO</th><th>DATE</th><th>RECEIPT NO</th><th>NAME</th><th>ROOM NO</th><th>AMOUNT (RM)</th><th>Action</th></tr></thead><tbody>{all.map((r,i)=><tr key={r.id}><td>{i+1}</td><td>{paymentListDate(r.collected_on)}</td><td>{issuedDepositIds.has(r.id) ? <a href={`/api/gym-deposits/receipt/${r.id}/pdf`} target="_blank" rel="noreferrer">{r.receipt_no}</a> : <MembershipReceiptNumber id={r.id} receipt={r.receipt_no||""} name={r.full_name}/>}</td><td style={{whiteSpace:'normal',overflowWrap:'anywhere'}}>{r.full_name}{r.kind==='access_card_deposit'&&<span className="payment-entry-type">Access Card Deposit</span>}</td><td>{r.member_reference||'—'}</td><td>{r.amount==null?'—':Number(r.amount).toFixed(2)}</td><td>{issuedDepositIds.has(r.id) ? <DirectPageLink href="/admin/members/deposits">View deposit</DirectPageLink> : <MembershipPaymentDelete id={r.id} name={r.full_name}/>}</td></tr>)}</tbody></table></div>}
 <p className="subtle" style={{fontSize:12,marginTop:14}}>Residence: Room No · Non Residence: Member number. Imported rows retain the Excel payment date; new rows use the Admin approval date in Malaysia time.</p></>;
}

async function ImportHistory({db}: {db: ReturnType<typeof createAdminClient>}) {
 const {data:imports}=await db.from('membership_payment_imports').select('source_file,issues,row_count,months').order('imported_at',{ascending:false}).limit(10);
 return <>
 {!!imports?.length&&<section className="panel"><details><summary>Historical import record</summary>{imports.map((batch,i)=><div key={i}><p>{batch.source_file} · {batch.row_count} imported entries</p>{Array.isArray(batch.issues)&&batch.issues.length>0&&<p className="subtle">{batch.issues.length} incomplete source row(s) retained for checking; excluded from the monthly lists.</p>}{Array.isArray(batch.issues)&&batch.issues.map((issue:Record<string,unknown>,j:number)=><p className="subtle" key={j}>Excel row {String(issue.source_row)} · {String(issue.receipt_no||"")} · {String(issue.reason||"")}</p>)}</div>)}</details></section>}
 </>;
}


async function SavedPaymentReport({ db, month, actorId }: { db: ReturnType<typeof createAdminClient>; month: string; actorId: string }) {
 if (!documentReviewers.some(reviewer => reviewer.id === actorId)) return null;
 const result = await db.from('gym_monthly_approvals').select('id,month,snapshot,approved_at,approver,sent_at').eq('kind','payments').eq('month',month+'-01').maybeSingle();
 if (result.error) return <p className="error">Unable to load the saved payment report. Please refresh.</p>;
 const report = result.data;
 if (!report?.approved_at || report.approver !== BILLING_APPROVER_ID || !Array.isArray(report.snapshot)) return null;
 if (!report.sent_at) return <section className="panel"><h3>Payment documents to Joey</h3><p className="subtle">The James-approved report is awaiting its original email delivery.</p><DirectPageLink className="button secondary" href={'/admin/document-review/gym/'+report.id}>Open approved report</DirectPageLink></section>;
 return <MonthlyPaymentReportSend reportId={report.id} month={month} rowCount={report.snapshot.length} originalSentAt={report.sent_at}/>;
}
