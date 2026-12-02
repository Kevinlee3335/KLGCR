import {createAdminClient} from "@/lib/supabase/admin";
import {Suspense} from "react";
import {SavedPaymentReport} from "@/components/saved-payment-report";
import {notFound} from 'next/navigation';
import {AppShell} from '@/components/app-shell';
import {DirectPageLink} from '@/components/direct-page-link';
import {PaymentEvidencePreview} from '@/components/payment-evidence-preview';
import {requireRole} from '@/lib/auth';
import {membershipEnabled} from '@/lib/membership';
import {validPaymentListMonth,paymentListMonthLabel} from '@/lib/membership-payment-list';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{month:string}>}){
 const profile=await requireRole(['admin']);
 const {month}=await params;
 if(!membershipEnabled()||!validPaymentListMonth(month))notFound();
 return <AppShell profile={profile} title="Receipts & payment proofs"><div className="section-head"><div><p className="eyebrow">{paymentListMonthLabel(month)} · GYM MEMBERSHIP</p><h2>Receipts &amp; payment proofs</h2><p className="subtle">Original receipts and uploaded payment proofs, in receipt-number order.</p></div><DirectPageLink className="button secondary" href={`/admin/members/payment-list?month=${month}`}>Back to Payment List</DirectPageLink></div><Suspense fallback={<p role="status">Loading payment email controls…</p>}><SavedPaymentReport db={createAdminClient()} month={month} actorId={profile.id} preview/></Suspense><p className="subtle">This preview shows the live list. Sending uses the James-approved saved report; use Preview saved supporting PDF above to check the exact attachment.</p><PaymentEvidencePreview sourceUrl={`/api/membership/payment-evidence/${month}`} fileName={`KLGCR-Payment-Supporting-Documents-${month}.pdf`}/></AppShell>;
}
