import { ImapFlow, type MessageStructureObject } from 'imapflow';
import { dispatchDocumentReviewPushes } from './document-review-notifications';
import {dispatchIncomingMailPushes} from './incoming-mail-notifications';
import { unifiBillAccount, unifiBillingMonth, unifiFirstBillingMonth, unifiFirstPage, unifiInvoiceDetails, unifiWebmailPdfLimit } from './unifi-invoice-pdf';
import { listUnifiInvoices, storeUnifiInvoice } from './unifi-invoices';
import { loadUnifiWebmailPassword, recordUnifiWebmailCheck, unifiWebmailAddress, unifiWebmailHost } from './unifi-webmail-connection';

import { unifiMailboxes, unifiMailSenders } from './unifi-mailboxes';
import { syncUnifiReceiptFolder } from './unifi-receipt-webmail';
import { rematchUnifiReceipts } from './unifi-receipts';
import { createAdminClient } from './supabase/admin';
import { isUnifiReceiptSubject } from './unifi-receipt-details';

const invoiceFilePattern = /^INV\d+\.pdf$/i;

export function unifiPdfParts(node?: MessageStructureObject): { part: string; fileName: string }[] {
  if (!node) return [];
  if (node.childNodes?.length) return node.childNodes.flatMap(unifiPdfParts);
  const fileName = node.dispositionParameters?.filename ?? node.parameters?.name;
  if (!node.part || !fileName || !invoiceFilePattern.test(fileName)) return [];
  return [{ part: node.part, fileName }];
}

function imapClient(password: string) {
  const client = new ImapFlow({
    host: unifiWebmailHost,
    port: 993,
    secure: true,
    auth: { user: unifiWebmailAddress, pass: password },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
    socketTimeout: 20_000,
  });
  client.on('error', () => {});
  return client;
}

export async function verifyUnifiWebmailPassword(password: string) {
  const client = imapClient(password);
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    lock.release();
  } finally {
    client.close();
  }
}

export async function syncUnifiWebmail() {
  const password = await loadUnifiWebmailPassword();
  if (!password) return { status: 'not_connected', imported: 0, needsReview: 0, receiptImported: 0, receiptErrors: 0, receiptRemaining: 0, folders: [] as string[] };
  try {
    const result = await checkInbox(password);
    await rematchUnifiReceipts();
    const receiptStatus = await createAdminClient().from('unifi_webmail_connection').update({
      receipt_checked_at: new Date().toISOString(),
      checked_folders: result.folders,
      receipt_last_error: result.receiptErrors ? `${result.receiptErrors} receipt email(s) could not be archived.`
        : result.receiptRemaining ? 'Receipt backfill is in progress. Run Sync now again to continue.' : null,
    }).eq('id', true);
    if (receiptStatus.error) throw Error('Unable to save the receipt sync status.');
    if (!result.receiptErrors && !result.receiptRemaining) {
      const reminders = await createAdminClient().rpc('queue_unifi_payment_checks');
      if (reminders.error) throw Error('Unable to queue Unifi payment receipt reminders.');
    }
    await recordUnifiWebmailCheck(result.needsReview
      ? `${result.needsReview} invoice attachment(s) could not be imported. ${result.failures.slice(0, 5).join(' ')}`
      : null, true);
    await dispatchIncomingMailPushes().catch(() => console.error('Incoming email phone alerts pending retry'));
    return result;
  } catch (error) {
    await recordUnifiWebmailCheck('Could not check Webmail. Verify the mailbox connection and try again.', false).catch(() => {});
    throw error;
  }
}

async function checkInbox(password: string) {
  const client = imapClient(password);
  const counts = { status: 'checked', imported: 0, needsReview: 0, failures: [] as string[], receiptImported: 0, receiptErrors: 0, receiptRemaining: 0, folders: [] as string[] };
  try {
    const archived = new Set((await listUnifiInvoices())
      .filter(invoice => invoice.invoice_number)
      .map(invoice => invoice.period + '/' + invoice.invoice_number));
    await client.connect();
    for (const folder of await unifiMailboxes(client)) {
    counts.folders.push(folder);
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const ids = await client.search({ since: new Date('2026-09-01T00:00:00Z'), or: unifiMailSenders.map(from=>({from})) }, { uid: true });
      const messages = ids && ids.length ? await client.fetchAll(ids, { envelope: true, bodyStructure: true, internalDate: true }, { uid: true }) : [];
      for (const message of messages) {
        const envelope = message.envelope;
        if (envelope?.from?.length !== 1 || !unifiMailSenders.includes(envelope.from[0].address?.trim().toLowerCase() || '')
          || isUnifiReceiptSubject(envelope.subject || '')) continue;
        const month = unifiBillingMonth(envelope.subject ?? '');
        const accountNumber = unifiBillAccount(envelope.subject ?? '');
        if (!month || month < unifiFirstBillingMonth) continue;
        const parts = unifiPdfParts(message.bodyStructure);
        if (!parts.length) {
          counts.needsReview++;
          counts.failures.push(`Message UID ${message.uid}: no recognised invoice PDF attachment.`);
        }
        for (const part of parts) {
          const invoiceNumber = part.fileName.slice(0, -4).toUpperCase();
          const key = month + '/' + invoiceNumber;
          if (archived.has(key)) continue;
          let step = 'download attachment';
          try {
            const download = await client.download(message.uid, part.part, { uid: true, maxBytes: unifiWebmailPdfLimit + 1 });
            if (!download.content) throw Error('Missing invoice attachment');
            const buffers: Buffer[] = [];
            for await (const chunk of download.content) buffers.push(Buffer.from(chunk));
            step = 'open PDF and extract page one';
            const bytes = await unifiFirstPage(Buffer.concat(buffers), accountNumber);
            step = 'read PDF invoice details';
            const details = await unifiInvoiceDetails(bytes);
            const received = message.internalDate && new Date(message.internalDate);
            const invalid = [
              details.period !== month && 'billing month',
              details.invoiceNumber !== invoiceNumber && 'invoice number',
              (!details.accountNumber || (accountNumber && details.accountNumber !== accountNumber)) && 'account number',
              !details.dueDate && 'due date',
              (!received || !Number.isFinite(received.getTime())) && 'received date',
            ].filter(Boolean);
            step = `validate invoice details (${invalid.join(', ')})`;
            if (invalid.length || !received || !details.accountNumber || !details.dueDate) throw Error('Invoice metadata differs from Webmail');
            step = 'save invoice PDF and record';
            const item = await storeUnifiInvoice({
              period: month,
              source: 'webmail',
              sourceMessageId: envelope.messageId || `${folder}:${client.mailbox ? client.mailbox.uidValidity : 'unknown'}:${message.uid}`,
              invoiceNumber,
              accountNumber: details.accountNumber,
              dueDate: details.dueDate,
              receivedAt: received.toISOString(),
              fileName: invoiceNumber + '.pdf',
              bytes,
            });
            archived.add(key);
            if (item.created) {
              counts.imported++;
              await dispatchDocumentReviewPushes(item.id).catch(() => {});
            }
          } catch (error) {
            counts.needsReview++;
            // Store only controlled diagnostics, never raw IMAP/server error text.
            const reason = error instanceof Error && /DOMMatrix|Path2D|ImageData/.test(error.message)
              ? ' (PDF runtime graphics support missing)'
              : error instanceof Error && /worker/i.test(error.message)
                ? ' (PDF worker unavailable)'
                : '';
            counts.failures.push(`${folder}/${part.fileName}: could not ${step}${reason}.`);
          }
        }
      }
      const receipts = await syncUnifiReceiptFolder(client,folder,unifiMailSenders);
      counts.receiptImported += receipts.imported;
      counts.receiptErrors += receipts.errors;
      counts.receiptRemaining += receipts.remaining;
    } finally {
      lock.release();
    }
    }
    return counts;
  } finally {
    client.close();
  }
}
