'use client';

import {useEffect, useState, type FormEvent} from 'react';
import Link from 'next/link';
import {ExternalLink, FilePlus, FileText, RefreshCw, Send, Trash2} from 'lucide-react';
import type {AutoInvoiceGroup, AutoInvoicePlan} from '@/lib/billing-customer-auto-match';
import type {CustomerInvoiceCatalog} from '@/lib/billing-customer-invoices';
import {MANUALLY_SENT_CUSTOMER_INVOICE_MESSAGE, MANUALLY_SENT_CUSTOMER_INVOICE_PERIOD} from '@/lib/billing-mail-settings';
import styles from './customer-invoice-packages.module.css';

const apiPath = '/api/billing-preview/customer-invoices';
const emptySelection = {value: '', page: '', invoiceNo: ''};
const labels = {rental: 'Rental', utility: 'Utilities'};
const statuses = {draft: 'Awaiting preview and confirmation', sending: 'Sending', delivery_pending: 'Delivery needs checking', sent: 'Sent'};
type Kind = keyof typeof labels;
type Selection = typeof emptySelection;
type Package = CustomerInvoiceCatalog['packages'][number];
const idFor = (account: CustomerInvoiceCatalog['accounts'][number]) => `${account.id}:${account.index}`;

async function readResponse(response: Response) {
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'Unable to process the package. Refresh the list before retrying.');
  return result;
}

function usePdfUrl(file: File | null) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!file) { setUrl(''); return; }
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return url;
}

export function CustomerInvoicePackages({initialPeriod}: {initialPeriod: string}) {
  const [period, setPeriod] = useState(initialPeriod);
  const [catalog, setCatalog] = useState<CustomerInvoiceCatalog>();
  const [reload, setReload] = useState(0);
  const [source, setSource] = useState<File | null>(null);
  const [utilitySource, setUtilitySource] = useState<File | null>(null);
  const [selection, setSelection] = useState({rental: emptySelection, utility: emptySelection});
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [reviewId, setReviewId] = useState<string>();
  const [confirmed, setConfirmed] = useState(false);
  const [manual, setManual] = useState(false);
  const [autoPlan, setAutoPlan] = useState<AutoInvoicePlan>();
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [batchConfirmed, setBatchConfirmed] = useState(false);
  const sourceUrl = usePdfUrl(source);
  const utilityUrl = usePdfUrl(utilitySource);
  const manuallySent = period === MANUALLY_SENT_CUSTOMER_INVOICE_PERIOD;

  useEffect(() => {
    const controller = new AbortController();
    if (period) fetch(`${apiPath}?period=${encodeURIComponent(period)}`, {cache: 'no-store', signal: controller.signal})
      .then(readResponse).then(data => {if (!controller.signal.aborted) setCatalog(data);})
      .catch(error => {if (!controller.signal.aborted) setMessage(error.message);});
    return () => controller.abort();
  }, [period, reload]);

  const selectedAccounts = catalog?.accounts.filter(account => selection[account.kind].value === idFor(account)) || [];
  const registered = [...new Set(selectedAccounts.map(account => account.email).filter(Boolean))];
  const additionalEmails = [...new Set(selectedAccounts.flatMap(account => account.additionalEmails || []))];
  const recipientList = (pack: Package) => [pack.recipient, ...(pack.additional_recipients || [])].join(', ');
  const review = catalog?.packages.find(pack => pack.id === reviewId);
  const reviewedAccounts = catalog?.accounts.filter(account => review && (
    account.kind === 'rental' ? account.id === review.rental_run_id && account.index === review.rental_line_index
      : account.id === review.utility_run_id && account.index === review.utility_line_index
  )) || [];
  const pdfUrl = (id: string) => `${apiPath}?pdf=${encodeURIComponent(id)}`;

  function select(kind: Kind, patch: Partial<Selection>) {
    setSelection(current => ({...current, [kind]: {...current[kind], ...patch}}));
  }

  function openReview(id: string) {
    setReviewId(id);
    setConfirmed(false);
  }

  function resetAutomatic() {
    setAutoPlan(undefined);
    setBatchIds([]);
    setBatchConfirmed(false);
  }

  function resolveGroup(group: AutoInvoiceGroup) {
    const selectionFor = (value: AutoInvoiceGroup['rental']) => value
      ? {value: `${value.runId}:${value.lineIndex}`, page: String(value.page), invoiceNo: value.invoiceNo}
      : emptySelection;
    setSelection({rental: selectionFor(group.rental), utility: selectionFor(group.utility)});
    setEmail(group.email);
    setManual(true);
    setMessage(`Review ${group.company}: ${group.reasons.join(' ')}`);
  }

  async function prepareAutomatically() {
    if (!source || busy || manuallySent) return;
    setBusy(true);
    resetAutomatic();
    setMessage('Reading all Accounts pages. No emails will be sent.');
    const form = new FormData();
    form.set('source', source);
    form.set('period', period);
    try {
      const plan: AutoInvoicePlan = await readResponse(await fetch(`${apiPath}/analyse`, {method: 'POST', body: form}));
      setAutoPlan(plan);
      const prepared: string[] = [];
      for (let index = 0; index < plan.groups.length; index++) {
        const group = plan.groups[index];
        if (group.reasons.length) continue;
        setMessage(`Preparing ${group.company} (${index + 1}/${plan.groups.length}), including previous/current meter photos…`);
        const draft = new FormData();
        draft.set('source', source);
        draft.set('mapping', JSON.stringify({period, rental: group.rental, utility: group.utility, email: group.email}));
        try {
          const pack: Package = await readResponse(await fetch(apiPath, {method: 'POST', body: draft}));
          prepared.push(pack.id);
          setBatchIds([...prepared]);
          setCatalog(current => current && ({...current, packages: [...current.packages.filter(row => row.id !== pack.id), pack]}));
        } catch (error) {
          group.reasons.push(error instanceof Error ? error.message : 'Could not prepare this tenant PDF. Check saved history before retrying.');
          setAutoPlan({...plan, groups: [...plan.groups]});
        }
      }
      setAutoPlan({...plan, groups: [...plan.groups]});
      if (prepared.length) openReview(prepared[0]);
      setMessage(`${prepared.length} tenant PDF drafts prepared. Review the PDFs and recipients before sending. No emails have been sent.`);
      setReload(value => value + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to read this PDF. No emails were sent.');
    } finally {setBusy(false);}
  }

  async function sendPrepared() {
    if (busy || !batchConfirmed || manuallySent) return;
    setBusy(true);
    setBatchConfirmed(false);
    try {
      const current: CustomerInvoiceCatalog = await readResponse(await fetch(`${apiPath}?period=${encodeURIComponent(period)}`, {cache: 'no-store'}));
      const drafts = current.packages.filter(pack => batchIds.includes(pack.id) && pack.status === 'draft');
      let sentAddresses = 0;
      for (const pack of drafts) {
        setMessage(`Sending to ${pack.company_name}…`);
        const result: Package = await readResponse(await fetch(apiPath, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: pack.id, action: 'send'})}));
        if (result.status !== 'sent') throw Error(`${pack.company_name}: delivery needs checking. Remaining drafts were not sent; check history before retrying.`);
        sentAddresses += 1 + (result.additional_recipients || []).length;
      }
      setMessage(`${sentAddresses} tenant emails sent. Check each delivery in Package history.`);
    } catch (error) {setMessage(error instanceof Error ? error.message : 'Check delivery history before retrying.');}
    finally {setReload(value => value + 1); setBusy(false);}
  }

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!source || busy || manuallySent) return;
    const mapping = (kind: Kind) => {
      const current = selection[kind];
      if (!current.value) return null;
      const [runId, lineIndex] = current.value.split(':');
      return {runId, lineIndex: Number(lineIndex), page: Number(current.page), invoiceNo: current.invoiceNo};
    };
    const form = new FormData();
    form.set('source', source);
    if (utilitySource && selection.utility.value) form.set('utilitySource', utilitySource);
    form.set('mapping', JSON.stringify({period, rental: mapping('rental'), utility: mapping('utility'), email: registered[0] || email}));
    setBusy(true);
    setMessage('');
    try {
      const pack = await readResponse(await fetch(apiPath, {method: 'POST', body: form}));
      setCatalog(current => current && ({...current, packages: [...current.packages, pack]}));
      setSelection({rental: emptySelection, utility: emptySelection});
      setEmail('');
      openReview(pack.id);
      setReload(value => value + 1);
      setMessage('Draft saved. Check the exact PDF and recipient before confirming delivery.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to prepare the PDF.');
      setReload(value => value + 1);
    } finally { setBusy(false); }
  }

  async function changePackage(pack: Package, action: 'send' | 'discard') {
    if (busy || (action === 'send' && pack.period === MANUALLY_SENT_CUSTOMER_INVOICE_PERIOD)) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await readResponse(await fetch(apiPath, {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: pack.id, action}),
      }));
      if (action === 'discard') {
        setReviewId(undefined);
        setMessage('Draft discarded. Its invoice pages can now be reassigned.');
      } else {
        setMessage(result.status === 'sent' ? `Invoice package sent to ${recipientList(result)}.` : statuses[result.status as Package['status']]);
      }
      setReload(value => value + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to update this package.');
      setReload(value => value + 1);
    } finally { setBusy(false); }
  }

  return <div className={styles.packages}>
    <section className="panel">
      <h3>Customer invoice delivery</h3>
      <label className={styles.monthField}>
        <span>Billing month</span>
        <input type="month" value={period} disabled={busy} onChange={event => {
          setCatalog(undefined);
          setPeriod(event.target.value);
          setSelection({rental: emptySelection, utility: emptySelection});
          setEmail('');
          setMessage('');
          setReviewId(undefined);
          resetAutomatic();
        }}/>
      </label>
      {manuallySent ? <p role="status">{MANUALLY_SENT_CUSTOMER_INVOICE_MESSAGE} Continue in <Link className={styles.action} href="/admin/payment-verification">Payment Verification</Link>.</p>
        : <p className="subtle">Upload the combined Accounts PDF once. AI matches invoice pages to approved tenants and prepares separate PDFs with previous/current meter photos. Review the exact PDFs and registered recipients, then send. Unclear pages, amount differences and missing evidence need review.</p>}
      {!manuallySent && <form onSubmit={saveDraft}>
        <fieldset className={styles.formFields} disabled={busy || !catalog?.accounts.length}>
          <div className={styles.uploadGrid}>
            <div>
              <label>Accounts PDF <input type="file" accept="application/pdf,.pdf" required onChange={event => {setSource(event.target.files?.[0] || null); resetAutomatic();}}/></label>
              {sourceUrl && <a className={styles.action} href={sourceUrl} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden="true"/> Open Accounts PDF</a>}
            </div>
            {manual && <div>
              <label>Separate Accounts Utilities PDF, if supplied <input type="file" accept="application/pdf,.pdf" onChange={event => setUtilitySource(event.target.files?.[0] || null)}/></label>
              {utilityUrl && <a className={styles.action} href={utilityUrl} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden="true"/> Open separate Utilities PDF</a>}
            </div>}
          </div>
          <button className={`${styles.action} ${styles.primary}`} type="button" disabled={!source || busy} onClick={() => void prepareAutomatically()}><FilePlus size={16} aria-hidden="true"/>{busy ? 'Processing…' : 'Read PDF and prepare tenant drafts'}</button>
          <button className={styles.action} type="button" onClick={() => setManual(value => !value)}>{manual ? 'Hide manual review' : 'Manual review / corrections'}</button>
          {manual && <>
          {(['rental', 'utility'] as const).map(kind => {
            const current = selection[kind];
            const url = kind === 'utility' && utilityUrl ? utilityUrl : sourceUrl;
            return <div key={kind} className={styles.invoiceGrid}>
              <label>{labels[kind]} invoice <select value={current.value} onChange={event => select(kind, {...emptySelection, value: event.target.value})}>
                <option value="">No {labels[kind]} invoice in this package</option>
                {catalog?.accounts.filter(account => account.kind === kind).map(account =>
                  <option key={idFor(account)} value={idFor(account)} disabled={account.packaged}>{account.name} · {account.billNo}{account.packaged ? ' · Already assigned' : ''}</option>)}
              </select></label>
              {current.value && <>
                <label>Accounts PDF page <input type="number" min="1" max="500" required value={current.page} onChange={event => select(kind, {page: event.target.value})}/></label>
                <label>Official Accounts invoice no. <input type="text" maxLength={70} placeholder="e.g. KH/2611-09" value={current.invoiceNo} onChange={event => select(kind, {invoiceNo: event.target.value})}/></label>
                {url && Number(current.page) > 0 && <p><a className={styles.action} href={`${url}#page=${Number(current.page)}`} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden="true"/> Open source page {current.page}</a></p>}
              </>}
            </div>;
          })}
          {registered.length > 1 && <p role="alert">The selected accounts have different registered email addresses. Check the company selection.</p>}
          {selectedAccounts.length > 0 && registered.length <= 1 && <>
            <label>Company email <input type="email" maxLength={254} required readOnly={Boolean(registered[0])} value={registered[0] || email} onChange={event => setEmail(event.target.value)}/></label>
            {additionalEmails.length > 0 && <p>Additional registered recipients: {additionalEmails.join(', ')}</p>}
            {selectedAccounts.some(account => !account.email) && <p className="subtle">Confirming the package registers this email for the selected company accounts that do not have an address yet.</p>}
          </>}
          <button className={`${styles.action} ${styles.primary}`} type="submit" disabled={!source || !selectedAccounts.length || registered.length > 1}><FilePlus size={16} aria-hidden="true"/>{busy ? 'Preparing…' : 'Prepare PDF draft'}</button>
          </>}
        </fieldset>
      </form>}
      {!manuallySent && !catalog && period && <p className="subtle">Loading approved invoices…</p>}
      {!manuallySent && catalog && !catalog.accounts.length && <p className="subtle">No James-approved Rental or Utilities invoices are available for this month.</p>}
      {message && <p role="status">{message}</p>}
    </section>
    {autoPlan && <section className="panel">
      <h3>Automatic invoice review</h3>
      {autoPlan.issues.length > 0 && <ul role="alert">{autoPlan.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
      <p>Utilities PDFs include the original Accounts invoice and the approved previous/current meter reading photos. Missing evidence blocks preparation.</p>
      {autoPlan.groups.filter(group => group.reasons.length).map(group => <div key={group.company}>
        <strong>{group.company} · Needs review</strong><ul>{group.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
        <button className={styles.action} type="button" disabled={busy} onClick={() => resolveGroup(group)}>Review manually</button>
      </div>)}
      {batchIds.length > 0 && <>
        <p>{batchIds.length} prepared PDFs. Open each from Package history to check the invoice, photos and registered recipient.</p>
        <label className={styles.confirmation}><input type="checkbox" checked={batchConfirmed} disabled={busy} onChange={event => setBatchConfirmed(event.target.checked)}/> I reviewed all prepared PDFs, amounts, meter photos and recipients. Send each tenant package to its registered email address(es).</label>
        <button className={`${styles.action} ${styles.primary}`} type="button" disabled={busy || !batchConfirmed || !catalog?.packages.some(pack => batchIds.includes(pack.id) && pack.status === 'draft')} onClick={() => void sendPrepared()}><Send size={16} aria-hidden="true"/> Send prepared tenant emails</button>
      </>}
    </section>}
    {review && <section className="panel">
      <h3>Review {review.company_name}</h3>
      <p>{review.period} · {review.page_count} PDF pages · <strong>{recipientList(review)}</strong></p>
      {reviewedAccounts.length > 0 && <ul>{reviewedAccounts.map(account => {
        const invoiceNo = account.kind === 'rental' ? review.rental_invoice_no : review.utility_invoice_no;
        return <li key={idFor(account)}>{labels[account.kind]} · {account.name} · {invoiceNo || account.billNo} · {account.amount.toLocaleString('en-MY', {style: 'currency', currency: 'MYR'})}</li>;
      })}</ul>}
      <p><a className={styles.action} href={pdfUrl(review.id)} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden="true"/> Open exact PDF in a new tab</a></p>
      <iframe title={`Invoice package for ${review.company_name}`} src={pdfUrl(review.id)} width="100%" height="680"/>
      {review.status === 'draft' && <div>
        {!manuallySent && <label className={styles.confirmation}><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)}/> I checked the official invoice pages and amounts against the approved invoices, and verified the company and recipient.</label>}
        <div className={styles.actions}>{!manuallySent && <button className={`${styles.action} ${styles.primary}`} type="button" disabled={!confirmed || busy} onClick={() => void changePackage(review, 'send')}><Send size={16} aria-hidden="true"/> Confirm and send from noreply</button>}
          <button className={`${styles.action} ${styles.danger}`} type="button" disabled={busy} onClick={() => void changePackage(review, 'discard')}><Trash2 size={16} aria-hidden="true"/> Discard draft</button></div>
      </div>}
      {!manuallySent && review.status !== 'draft' && <p>{statuses[review.status]}{review.delivery_error ? ` · ${review.delivery_error}` : ''}</p>}
    </section>}
    <section className="panel">
      <h3>Package history · {period}</h3>
      {!catalog?.packages.length ? <p className="subtle">No invoice packages saved for this month.</p> : <div className="table-wrap" role="region" aria-label="Customer invoice package history" tabIndex={0}><table className="table">
        <thead><tr><th scope="col">Company</th><th scope="col">Recipient</th><th scope="col">Pages</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
        <tbody>{catalog.packages.map(pack => <tr key={pack.id}>
          <td>{pack.company_name}</td><td>{recipientList(pack)}</td><td>{pack.page_count}</td>
          <td>{manuallySent && pack.status !== 'sent' ? 'Delivery closed' : statuses[pack.status]}{pack.sent_at && <small> · {new Date(pack.sent_at).toLocaleString('en-GB', {timeZone: 'Asia/Kuala_Lumpur'})} MYT</small>}</td>
          <td><div className={styles.actions}><button className={styles.action} type="button" disabled={busy} onClick={() => openReview(pack.id)}><FileText size={16} aria-hidden="true"/>{pack.status === 'draft' ? 'Review draft' : 'View PDF'}</button>
            {!manuallySent && (pack.status === 'delivery_pending' || pack.status === 'sending') && <button className={styles.action} type="button" disabled={busy} onClick={() => void changePackage(pack, 'send')}><RefreshCw size={16} aria-hidden="true"/> Check / retry delivery</button>}</div></td>
        </tr>)}</tbody>
      </table></div>}
    </section>
  </div>;
}
