import {notFound} from 'next/navigation';
import {AppShell} from '@/components/app-shell';
import {DirectPageLink} from '@/components/direct-page-link';
import {PaymentEvidencePreview} from '@/components/payment-evidence-preview';
import {requireRole} from '@/lib/auth';
import {validPaymentListMonth,paymentListMonthLabel} from '@/lib/membership-payment-list';
export const dynamic='force-dynamic';
export default async function Page({searchParams}:{searchParams:Promise<{kind?:string;month?:string}>}){
 const profile=await requireRole(['admin','management_viewer']);
 const {kind,month=''}=await searchParams;
 if(!['rental','utility'].includes(kind||'')||!validPaymentListMonth(month))notFound();
 return <AppShell profile={profile} title="Receipts & payment proofs"><div className="section-head"><div><p className="eyebrow">{paymentListMonthLabel(month)} · {kind==='rental'?'RENTAL':'UTILITIES'}</p><h2>Receipts &amp; payment proofs</h2><p className="subtle">All companies, by payment date and receipt number. Viewing or downloading does not send email.</p></div><DirectPageLink className="button secondary" href="/admin/billing">Back to Rental &amp; Utilities</DirectPageLink></div><PaymentEvidencePreview sourceUrl={`/api/billing-payment-evidence?kind=${kind}&month=${month}`} fileName={`KLGCR-${kind}-Receipts-Payment-Proofs-${month}.pdf`}/></AppShell>;
}
