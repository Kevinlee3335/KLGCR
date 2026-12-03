import {z} from 'zod';
import type {CustomerInvoiceCatalog} from './billing-customer-invoices';

// Explicit Accounts/system spelling variants, still subject to PDF review. No fuzzy identity merge.
export function customerCompanyIdentity(name: string) {
  const key = name.replace(/\s+\((?:\d{4,}(?:-[a-z])?|staff)\)\s*$/i, '').normalize('NFKD')
    .replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return ({mmfcareenterprise: 'mmfcafeenterprise', norhenanydistributionsdnbhd: 'norhernanydistributionsdnbhd',
    vsvendingmsdnbhd: 'vsvendingmalaysiasdnbhd'} as Record<string, string>)[key] || key;
}
export const extractedInvoiceSchema = z.object({
  pages: z.array(z.object({page: z.number().int().min(1).max(50), company: z.string().max(200),
    kind: z.enum(['rental', 'utility', 'unknown']), invoiceNo: z.string().trim().max(70).regex(/^[a-z0-9/_. -]*$/i),
    period: z.string().regex(/^\d{4}-\d{2}$/).nullable(), amount: z.number().finite().nonnegative().nullable(),
    confidence: z.enum(['high', 'medium', 'low']), note: z.string().max(300),
  })).min(1).max(50),
});
export type ExtractedInvoices = z.infer<typeof extractedInvoiceSchema>;
export type AutoInvoiceGroup = {company: string; email: string; reasons: string[];
  rental: {runId: string; lineIndex: number; page: number; invoiceNo: string} | null;
  utility: {runId: string; lineIndex: number; page: number; invoiceNo: string} | null};
export type AutoInvoicePlan = {groups: AutoInvoiceGroup[]; issues: string[]};

export function matchCustomerInvoicePages(extracted: ExtractedInvoices, pageCount: number, period: string,
  accounts: CustomerInvoiceCatalog['accounts']): AutoInvoicePlan {
  const issues: string[] = [], groups = new Map<string, AutoInvoiceGroup>();
  const seenPages = new Set<number>();
  for (const invoice of extracted.pages) {
    if (invoice.page > pageCount || seenPages.has(invoice.page)) {
      throw Error('Automatic reading returned duplicate or invalid page numbers. No drafts were prepared.');
    }
    seenPages.add(invoice.page);
  }
  // Never silently skip an unrecognized page in a combined scan.
  for (let page = 1; page <= pageCount; page++) if (!seenPages.has(page)) issues.push(`Page ${page}: automatic reading did not return this page. Review the original PDF.`);
  const invoiceNumbers = new Map<string, AutoInvoiceGroup>();
  for (const invoice of extracted.pages) {
    const prefix = `Page ${invoice.page}`;
    if (invoice.kind === 'unknown') {issues.push(`${prefix}: invoice type is unclear. ${invoice.note}`); continue;}
    const sourceIdentity = customerCompanyIdentity(invoice.company);
    const matches = sourceIdentity ? accounts.filter(account => account.kind === invoice.kind && customerCompanyIdentity(account.name) === sourceIdentity) : [];
    if (matches.length !== 1) {issues.push(`${prefix}: ${invoice.company || 'Unknown tenant'} has no unique approved ${invoice.kind} invoice. Review this page.`); continue;}
    const account = matches[0], identity = customerCompanyIdentity(account.name);
    const group = groups.get(identity) || {company: account.name, email: account.email, reasons: [], rental: null, utility: null};
    groups.set(identity, group);
    if (account.packaged) group.reasons.push(`${prefix}: invoice already has a saved package. Check its history; do not resend.`);
    if (invoice.confidence !== 'high') group.reasons.push(`${prefix}: automatic reading needs review. ${invoice.note}`);
    if (!invoice.invoiceNo) group.reasons.push(`${prefix}: official Accounts invoice number is missing.`);
    if (invoice.period !== period) group.reasons.push(`${prefix}: invoice month does not match ${period}.`);
    if (invoice.amount === null || Math.abs(invoice.amount * 100 - Math.round(invoice.amount * 100)) > 0.00001 || Math.round(invoice.amount * 100) !== Math.round(account.amount * 100)) {
      group.reasons.push(`${prefix}: Accounts amount ${invoice.amount ?? 'unknown'} differs from approved amount ${account.amount.toFixed(2)}.`);
    }
    const invoiceKey = invoice.invoiceNo.toUpperCase().replace(/\s/g, '');
    if (invoiceKey && invoiceNumbers.has(invoiceKey)) {
      group.reasons.push(`${prefix}: duplicate Accounts invoice number.`);
      invoiceNumbers.get(invoiceKey)!.reasons.push('Duplicate Accounts invoice number in this upload.');
    }
    if (invoiceKey) invoiceNumbers.set(invoiceKey, group);
    if (group[invoice.kind]) group.reasons.push(`${prefix}: more than one ${invoice.kind} invoice for this tenant; review both pages.`);
    else group[invoice.kind] = {runId: account.id, lineIndex: account.index, page: invoice.page, invoiceNo: invoice.invoiceNo};
    if (group.email && account.email && group.email !== account.email) group.reasons.push('Registered tenant email addresses do not agree.');
    group.email ||= account.email;
  }
  for (const [identity, group] of groups) {
    if (!group.email) group.reasons.push('Verified tenant email is missing. Enter it in manual review.');
    for (const account of accounts.filter(account => customerCompanyIdentity(account.name) === identity)) {
      if (!group[account.kind]) group.reasons.push(`The approved ${account.kind} invoice is missing from this PDF. Include it before sending.`);
    }
    group.reasons = [...new Set(group.reasons)];
  }
  return {groups: [...groups.values()], issues};
}
