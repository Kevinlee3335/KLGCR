export const incomingMailEvent = 'klgcr:incoming-mail';

export function isIncomingMailNotice(type?: string) {
  return type === 'incoming_email' || type === 'document_verification' || type === 'document_approval_requested';
}

export const mailCardKeys = ['documents', 'compliance', 'quotations', 'unifiReview', 'unifiInvoices', 'unifiPayments', 'suppliers', 'expiry'] as const;
export type MailCardKey = typeof mailCardKeys[number];
export type MailArea = 'payment' | 'supplier' | 'unifi' | 'documents' | 'all';

export function incomingMailArea(event: Event): MailArea {
  const href = event instanceof CustomEvent ? event.detail?.href : undefined;
  if (typeof href !== 'string') return 'all'; // Older service workers and reconnect events carry no destination.
  const path = href.split(/[?#]/, 1)[0];
  if (path === '/admin/payment-verification') return 'payment';
  if (path.startsWith('/documents/suppliers/') || path.startsWith('/admin/cert-servicing/')) return 'supplier';
  if (path === '/documents/unifi-receipts' || path === '/admin/unifi-invoices' || path.startsWith('/admin/unifi-invoices/')) return 'unifi';
  if (path.startsWith('/admin/document-review/')) return 'documents';
  return 'all';
}

export function signalIncomingMail(href?: string) {
  window.dispatchEvent(new CustomEvent(incomingMailEvent, {detail: {href}}));
}

export function affectedMailCards(area: MailArea): readonly MailCardKey[] {
  switch (area) {
    case 'payment': return []; // PaymentMailFollowUp updates from its own protected endpoint.
    case 'supplier': return ['compliance', 'quotations', 'suppliers', 'expiry'];
    case 'unifi': return ['unifiReview', 'unifiInvoices', 'unifiPayments'];
    case 'documents': return ['documents'];
    case 'all': return mailCardKeys;
  }
}

// Receipt alerts used to have a shared destination; open only the exact receipt.
export function incomingMailNoticeHref(item: {type?: string;href:string;entity_id?:string|null}) {
  if (item.type === 'incoming_email' && item.href === '/documents/unifi-receipts' &&
      item.entity_id && /^[0-9a-f-]{36}$/i.test(item.entity_id)) {
    return `${item.href}?receipt=${encodeURIComponent(item.entity_id)}`;
  }
  return item.href;
}
