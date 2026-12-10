import {Suspense, type ReactNode} from 'react';
import type {MailCardKey} from '@/lib/incoming-mail-events';
import {ComplianceExpiryFollowUp} from './compliance-expiry-follow-up';
import {ComplianceReviewFollowUp} from './compliance-review-follow-up';
import {DocumentReviewQueue} from './document-review-queue';
import {SupplierMailSummary} from './supplier-mail-summary';
import {SupplierQuotationFollowUp} from './supplier-quotation-follow-up';
import {UnifiInvoiceFollowUp} from './unifi-invoice-follow-up';
import {UnifiPaymentFollowUp} from './unifi-payment-follow-up';
import {UnifiReviewFollowUp} from './unifi-review-follow-up';

export function renderDashboardMailCard(key: MailCardKey, userId: string): ReactNode {
  const components: Record<MailCardKey, ReactNode> = {
    documents: <DocumentReviewQueue userId={userId}/>, compliance: <ComplianceReviewFollowUp userId={userId}/>,
    quotations: <SupplierQuotationFollowUp userId={userId}/>, suppliers: <SupplierMailSummary/>,
    unifiReview: <UnifiReviewFollowUp userId={userId}/>, unifiInvoices: <UnifiInvoiceFollowUp/>,
    unifiPayments: <UnifiPaymentFollowUp/>, expiry: <ComplianceExpiryFollowUp/>,
  };
  return <Suspense fallback={null}>{components[key]}</Suspense>;
}
