'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Mail, LoaderCircle } from 'lucide-react';

type Delivery = { id: string | null; status: 'not_sent' | 'pending' | 'sending' | 'sent' | 'uncertain'; sent_at: string | null };
const labels: Record<Delivery['status'], string> = {
  not_sent: 'Not sent', pending: 'Queued after your confirmation', sending: 'Sending', sent: 'Sent', uncertain: 'Delivery needs checking',
};
const time = (value: string) => new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur' }) + ' MYT';

export function MonthlyPaymentReportSend({ reportId, month, rowCount, originalSentAt }: {
  reportId: string; month: string; rowCount: number; originalSentAt: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const description = useId();
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const endpoint = `/api/membership/payment-report/${reportId}/send`;

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok) throw Error();
      setDelivery(await response.json());
    }).catch(() => { if (!controller.signal.aborted) setError('Unable to check the supporting-document email.'); });
    return () => controller.abort();
  }, [endpoint]);

  async function checkStatus() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(endpoint, { cache: 'no-store' });
      if (!response.ok) throw Error();
      setDelivery(await response.json());
    } catch { setError('Unable to check the supporting-document email.'); }
    finally { setBusy(false); }
  }

  async function send() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
      if (!response.ok) throw Error();
      setDelivery(await response.json());
      dialog.current?.close();
    } catch { setError('Unable to queue this email. Check the saved approval and email status before trying again.'); }
    finally { setBusy(false); }
  }
  const canSend = delivery?.status === 'not_sent';
  return <div className="panel" style={{ marginTop: 16 }}>
    <h3>Send payment documents to Joey</h3>
    <p className="subtle">{month} · James-approved saved report · {rowCount} entries. This sends the saved report and its corresponding documents; later changes to the live list are not included.</p>
    <p className="subtle">Original Payment List email: <time dateTime={originalSentAt}>{time(originalSentAt)}</time>.</p>
    <p role="status" aria-live="polite">Payment List + receipts &amp; payment proofs: <strong>{delivery ? labels[delivery.status] : 'Checking…'}</strong>{delivery?.sent_at && <> · <time dateTime={delivery.sent_at}>{time(delivery.sent_at)}</time></>}</p>
    <div className="actions" style={{ flexWrap: 'wrap', gap: 10 }}>
      {canSend && <button className="button secondary" type="button" disabled={busy} onClick={() => { setError(''); dialog.current?.showModal(); }}><Mail size={16} aria-hidden="true"/>Send both PDFs to Joey</button>}
      <button className="button secondary" type="button" disabled={busy} onClick={() => void checkStatus()}>Check supporting-document email</button>
      <a className="button secondary" href={`/api/document-review/gym/${reportId}/supporting-documents`} target="_blank" rel="noopener noreferrer">Preview saved supporting PDF</a>
    </div>
    <dialog ref={dialog} className="panel job-completion-dialog" role="alertdialog" aria-modal="true" aria-labelledby={title} aria-describedby={description} onCancel={event => { if (busy) event.preventDefault(); }}>
      <h2 id={title}>Send payment documents to Joey?</h2>
      <div id={description}>
        <p>{month} · {rowCount} entries from the James-approved saved report.</p>
        <p>Send to <strong>Joey · account1@keanlenggroup.com</strong>:</p>
        <ul><li>Monthly Payment List PDF</li><li>Original receipts and student-uploaded payment proofs PDF</li></ul>
        <p>The receipts and payment proofs appear directly inside the PDF. Missing historical documents are clearly marked.</p>
      </div>
      <div className="actions" style={{ flexWrap: 'wrap', gap: 10 }}>
        <button className="button secondary" type="button" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="button" type="button" disabled={busy} onClick={() => void send()}>{busy && <LoaderCircle size={16} aria-hidden="true"/>}{busy ? 'Queuing…' : 'Send Payment List + receipts & payment proofs to Joey'}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </dialog>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}
