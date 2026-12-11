import { MonthlyPaymentReportSend } from "@/components/monthly-payment-report-send";
import { DirectPageLink } from "@/components/direct-page-link";
import { documentReviewers } from "@/lib/document-review-status";
import { BILLING_APPROVER_ID } from "@/lib/billing-approval";
import { createAdminClient } from "@/lib/supabase/admin";

export async function SavedPaymentReport({ db, month, actorId, reportId, preview = false }: { db: ReturnType<typeof createAdminClient>; month: string; actorId: string; reportId?: string; preview?: boolean }) {
 if (!documentReviewers.some(reviewer => reviewer.id === actorId)) return null;
 let query = db.from('gym_monthly_approvals').select('id,month,snapshot,approved_at,approver,sent_at').eq('kind','payments').eq('month',month+'-01');
 if (reportId) query = query.eq('id', reportId);
 const result = await query.maybeSingle();
 if (result.error) return <p className="error" data-payment-list-retry>Unable to load the saved payment report. Please refresh.</p>;
 const report = result.data;
 if (!report?.approved_at || report.approver !== BILLING_APPROVER_ID || !Array.isArray(report.snapshot)) return preview ? <section className="panel"><h3>Payment documents to Joey</h3><p className="subtle">Sending is available after this month’s saved Payment List has been verified, approved by James and its original email delivered.</p></section> : null;
 if (!report.sent_at) return <section className="panel"><h3>Payment documents to Joey</h3><p className="subtle">The James-approved report is awaiting its original email delivery.</p><DirectPageLink className="button secondary" href={'/admin/document-review/gym/'+report.id}>Open approved report</DirectPageLink></section>;
 return <MonthlyPaymentReportSend reportId={report.id} month={month} rowCount={report.snapshot.length} originalSentAt={report.sent_at}/>;
}
