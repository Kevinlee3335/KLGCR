import {Suspense} from "react";
import {SavedPaymentReport} from "@/components/saved-payment-report";
import {notFound} from 'next/navigation';
import {AppShell} from '@/components/app-shell';
import {DirectPageLink} from '@/components/direct-page-link';
import {PaymentEvidencePreview} from '@/components/payment-evidence-preview';
import {requireRole} from '@/lib/auth';
import {createAdminClient} from '@/lib/supabase/admin';
import {validPaymentListMonth,paymentListMonthLabel} from '@/lib/membership-payment-list';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{id:string}>}){
 const profile=await requireRole(['admin']);
 const {id}=await params;
 if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))notFound();
 const result=await createAdminClient().from('gym_monthly_approvals').select('kind,month').eq('id',id).maybeSingle();
 if(result.error)throw Error('Unable to load saved report.');
 if(!result.data||result.data.kind!=='payments')notFound();
 const month=result.data.month.slice(0,7);
 if(!validPaymentListMonth(month))notFound();
 return <AppShell profile={profile} title="Saved receipts & payment proofs"><div className="section-head"><div><p className="eyebrow">{paymentListMonthLabel(month)} · SAVED REPORT</p><h2>Receipts &amp; payment proofs</h2><p className="subtle">Evidence from this saved report. Viewing or downloading does not send email.</p></div><DirectPageLink className="button secondary" href={`/admin/document-review/gym/${id}`}>Back to saved report</DirectPageLink></div><Suspense fallback={<p role="status">Loading payment email controls…</p>}><SavedPaymentReport db={createAdminClient()} month={month} actorId={profile.id} reportId={id} preview/></Suspense><PaymentEvidencePreview sourceUrl={`/api/document-review/gym/${id}/supporting-documents`} fileName={`KLGCR-Saved-Payment-Supporting-Documents-${month}.pdf`}/></AppShell>;
}
