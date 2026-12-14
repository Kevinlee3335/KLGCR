import { ArrowUpRight, FileText, Link2, RefreshCw, Upload } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import controls from "@/components/compliance-controls.module.css";
import { requireRole } from "@/lib/auth";
import { canReviewDocumentStage, documentReviewerStage } from "@/lib/document-review-status";
import { listUnifiInvoiceDeliveries } from "@/lib/unifi-invoice-mail";
import { isUnifiPendingStage, listUnifiInvoices, unifiInvoicePath } from "@/lib/unifi-invoices";
import { getUnifiWebmailConnectionStatus } from "@/lib/unifi-webmail-connection";
import { compareUnifiInvoicePeriodAndLine, formatUnifiBillingMonth, formatUnifiDate, formatUnifiDateTime, formatUnifiLine, unifiEmailLabel, unifiReviewLabel } from "./display";
import styles from "./unifi-invoices.module.css";
import { listMatchedUnifiInvoiceIds, unifiReceiptsPath } from "@/lib/unifi-receipts";

export default async function UnifiInvoicesPage({ searchParams }: {
  searchParams: Promise<{ imported?: string; connected?: string; synced?: string; receipts?: string; error?: string }>;
}) {
  const [profile, query] = await Promise.all([requireRole(["admin"]), searchParams]);
  const canConnectWebmail = profile.is_super_admin && profile.username === "kevinlee3335";
  const invoices = listUnifiInvoices().catch(() => null);
  const receiptIds = listMatchedUnifiInvoiceIds().catch(() => null);
  const deliveries = invoices.then(rows => {
    const approved = rows?.filter(row => row.review_stage === "approved").map(row => row.id) ?? [];
    return approved.length ? listUnifiInvoiceDeliveries(approved).catch(() => null) : null;
  });
  const reviewer = documentReviewerStage(profile.id);
  const syncedCount = typeof query.synced === "string" && /^\d+$/.test(query.synced) ? Number(query.synced) : null;

  return (
    <AppShell profile={profile} title="TM Unifi Invoices">
      <div className={styles.page}>
        <Link href={unifiReceiptsPath} className={`${controls.button} ${controls.secondary}`}>Payment receipts in Documents</Link>
        {canConnectWebmail && query.receipts && /^\d+$/.test(query.receipts) && Number(query.receipts)>0 && <p className="success" role="status">Imported {query.receipts} payment receipt email(s) into Documents.</p>}
        {query.imported === "1" && <p className="success" role="status">Invoice saved. Open the record to see its review status.</p>}
        {canConnectWebmail && query.connected === "1" && <p className="success" role="status">Webmail connected.</p>}
        {canConnectWebmail && syncedCount !== null && <p className="success" role="status">
          {syncedCount === 0 ? "Webmail checked. No new invoices were imported." : `Imported ${syncedCount} new ${syncedCount === 1 ? "invoice" : "invoices"}.`}
        </p>}
        {typeof query.error === "string" && <p className="error" role="alert">{query.error}</p>}
        <section className={styles.list} aria-labelledby="unifi-invoice-list">
          <header className={styles.header}>
            <div className={styles.heading}>
              <span className={styles.icon}><FileText size={22} aria-hidden="true" /></span>
              <div>
                <h2 id="unifi-invoice-list">TM Unifi invoices</h2>
                <p>Fikri or Kevin verifies the invoice. James then approves and it is emailed to Joey.</p>
              </div>
            </div>
            <Suspense fallback={null}><InvoiceCounts invoices={invoices}/></Suspense>
          </header>
          <Suspense fallback={<p className={styles.empty} role="status">Loading TM Unifi invoices…</p>}>
            <InvoiceTable invoices={invoices} reviewer={reviewer} deliveries={deliveries} receiptIds={receiptIds}/>
          </Suspense>
        </section>
        {canConnectWebmail && <Suspense fallback={<p className="subtle" role="status">Loading Webmail connection status…</p>}>
          <WebmailConnection/>
        </Suspense>}
        <section className="panel" aria-labelledby="unifi-import-heading">
          <h2 id="unifi-import-heading" className={styles.panelTitle}>Upload invoice</h2>
          <p className={styles.description}>Select the billing month and original PDF. KLGCR saves page one for review.</p>
          <form className={styles.uploadForm} method="post" action="/api/unifi-invoices/import" encType="multipart/form-data">
            <label className={controls.label}>Billing month
              <input className={controls.input} name="billingMonth" type="month" min="2026-09" required />
            </label>
            <label className={controls.label}>Invoice number (optional)
              <input className={controls.input} name="invoiceNumber" type="text" maxLength={100} />
            </label>
            <label className={`${controls.label} ${styles.fileField}`}>Invoice PDF
              <input className={controls.file} type="file" name="file" accept=".pdf,application/pdf" required />
            </label>
            <button className={`${controls.button} ${controls.primary}`} type="submit">
              <Upload className={controls.icon} aria-hidden="true" /> Upload
            </button>
          </form>
        </section>
      </div>
    </AppShell>
  );
}

type InvoiceRead = Promise<Awaited<ReturnType<typeof listUnifiInvoices>> | null>;
type DeliveryRead = Promise<Awaited<ReturnType<typeof listUnifiInvoiceDeliveries>> | null>;
type ReceiptRead = Promise<Set<string> | null>;

async function InvoiceCounts({ invoices }: { invoices: InvoiceRead }) {
  const rows = await invoices;
  if (!rows) return null;
  const approved = rows.filter(row => row.review_stage === "approved").length;
  const archived = rows.filter(row => row.review_stage === "archived").length;
  return <dl className={styles.counts}>
    <div><dt>Pending</dt><dd>{rows.length - approved - archived}</dd></div>
    <div><dt>Approved</dt><dd>{approved}</dd></div>
    <div><dt>Archived</dt><dd>{archived}</dd></div>
  </dl>;
}

async function InvoiceTable({ invoices: readInvoices, reviewer, deliveries, receiptIds }: {
  invoices: InvoiceRead; reviewer: ReturnType<typeof documentReviewerStage>; deliveries: DeliveryRead; receiptIds: ReceiptRead;
}) {
  const invoices = await readInvoices;
  if (!invoices) return <p className={styles.empty} role="alert">Unable to load TM Unifi invoices. Please refresh.</p>;
  if (!invoices.length) return <p className={styles.empty}>No TM Unifi invoices have been imported.</p>;
  const sortedInvoices = invoices.slice().sort(compareUnifiInvoicePeriodAndLine);
  return (
    <div className={styles.scroll} role="region" aria-label="TM Unifi invoices" tabIndex={0}>
      <table className={styles.table}>
        <thead><tr>
          <th scope="col">Billing month</th>
          <th scope="col">Line</th>
          <th scope="col">Account No.</th>
          <th scope="col">Invoice</th>
          <th scope="col">Received date</th>
          <th scope="col">Due date</th>
          <th scope="col">Status</th>
          <th scope="col">Payment receipt</th>
          <th scope="col"><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>
          {sortedInvoices.map(invoice => {
            const stage = invoice.review_stage;
            const reviewPending = isUnifiPendingStage(stage);
            const canReview = canReviewDocumentStage(stage, reviewer);
            const month = formatUnifiBillingMonth(invoice.period);
            const line = formatUnifiLine(invoice.line_number);
            return (
              <tr key={invoice.id}>
                <th scope="row">{month}</th>
                <td className={styles.identifier}>{line}</td>
                <td className={styles.identifier}>{invoice.account_number || "—"}</td>
                <td>{invoice.invoice_number || invoice.file_name}</td>
                <td className={styles.identifier}>{invoice.received_at
                  ? <time dateTime={invoice.received_at}>{formatUnifiDate(invoice.received_at)}</time>
                  : "—"}</td>
                <td className={styles.identifier}>{invoice.due_date
                  ? <time dateTime={invoice.due_date}>{formatUnifiDate(invoice.due_date)}</time>
                  : "—"}</td>
                <td>
                  <div className={styles.statusStack}>
                    <span className={reviewPending ? styles.pending : styles[stage]}>{unifiReviewLabel(stage)}</span>
                    {stage === "approved" && <Suspense fallback={<span className={styles.pending}>Checking email status…</span>}>
                      <DeliveryStatus deliveries={deliveries} invoiceId={invoice.id}/>
                    </Suspense>}
                  </div>
                </td>
                <td><Link prefetch={false} href={`${unifiReceiptsPath}?invoice=${invoice.id}`}><Suspense fallback="View receipts">
                  <ReceiptStatus receiptIds={receiptIds} invoiceId={invoice.id}/>
                </Suspense></Link></td>
                <td>
                  <Link prefetch={false} href={`${unifiInvoicePath}/${invoice.id}`} className={`${controls.button} ${canReview ? controls.primary : controls.secondary} ${controls.small}`} aria-label={`${canReview ? "Review" : "Open"} ${month} invoice · ${line}`}>
                    {canReview ? "Review" : "Open"} <ArrowUpRight size={15} aria-hidden="true" />
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

async function ReceiptStatus({ receiptIds, invoiceId }: { receiptIds: ReceiptRead; invoiceId: string }) {
  const matches = await receiptIds;
  if (!matches) return "Receipt status unavailable";
  return matches.has(invoiceId) ? "Receipt received" : "No matched receipt";
}

async function DeliveryStatus({ deliveries, invoiceId }: { deliveries: DeliveryRead; invoiceId: string }) {
  const delivery = (await deliveries)?.get(invoiceId);
  return <span className={delivery?.status === "sent" ? styles.approved : styles.pending}>{unifiEmailLabel(delivery)}</span>;
}

async function WebmailConnection() {
  const connection = await getUnifiWebmailConnectionStatus().catch(() => null);
  return <section className="panel" aria-labelledby="unifi-connection-heading">
    <div className={styles.detailHeader}>
      <h2 id="unifi-connection-heading" className={styles.panelTitle}>Webmail connection</h2>
      {connection && <span className={connection.connected ? styles.approved : styles.pending}>
        {connection.connected ? "Connected" : "Not connected"}
      </span>}
    </div>
    <dl className={styles.connectionFields}>
      <div><dt>Mailbox</dt><dd>project@keanlenggroup.com</dd></div>
      <div><dt>Mail server</dt><dd>mail.keanlenggroup.com</dd></div>
      {connection?.connected && <div><dt>Automatic check</dt><dd>Daily at 9:00 AM MYT</dd></div>}
      {connection?.lastCheckedAt && <div><dt>Last checked</dt><dd>
        <time dateTime={connection.lastCheckedAt}>{formatUnifiDateTime(connection.lastCheckedAt)}</time>
      </dd></div>}
    </dl>
    {!connection && <p className="error" role="alert">Unable to check Webmail connection status. Please refresh.</p>}
    {connection?.lastError && <p className="error" role="alert">{connection.lastError}</p>}
    <p className={styles.description}>Checked folders: {connection?.checkedFolders?.join(", ") || "Inbox and detected Junk / Spam folders"}.</p>
    <p className={styles.description}>Receipt check: {connection?.receiptCheckedAt ? formatUnifiDateTime(connection.receiptCheckedAt) : "Not checked yet"}</p>
    {connection?.receiptLastError && <p className="error">{connection.receiptLastError}</p>}
    <div className={styles.connectionActions}>
      <form className={styles.connectionForm} method="post" action="/api/unifi-invoices/connection">
        <label className={controls.label}>Webmail password
          <input className={controls.input} type="password" name="password" required autoComplete="off" />
        </label>
        <button className={`${controls.button} ${controls.primary}`} type="submit">
          <Link2 className={controls.icon} aria-hidden="true" /> {connection?.connected ? "Update connection" : "Connect Webmail"}
        </button>
      </form>
      {connection?.connected && <form method="post" action="/api/unifi-invoices/sync">
        <button className={`${controls.button} ${controls.secondary}`} type="submit">
          <RefreshCw className={controls.icon} aria-hidden="true" /> Sync now
        </button>
      </form>}
    </div>
  </section>;
}
