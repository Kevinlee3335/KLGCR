import {notFound} from 'next/navigation';
import {requireRole} from '@/lib/auth';
import {billingPreviewEnabled} from '@/lib/billing-preview';
import {AppShell} from '@/components/app-shell';
import {PaymentEvidencePreview} from '@/components/payment-evidence-preview';
export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{id:string}>}){
 const profile=await requireRole(['admin']);
 const {id}=await params;
 if(!billingPreviewEnabled()||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))notFound();
 return <AppShell profile={profile} title="Approved invoice PDF"><div className="section-head"><h2>Approved invoice PDF</h2><a className="button secondary" href="/admin/billing">Back to Rental &amp; Utilities</a></div><PaymentEvidencePreview sourceUrl={`/api/billing-preview/${id}/approved-pdf`} fileName={`KLGCR-Approved-Invoices-${id}.pdf`} title="Approved invoices" description="Original invoice layout, approval signatures and meter evidence. This is the archived PDF used for Accounts delivery. Previewing or downloading does not send email."/></AppShell>;
}
