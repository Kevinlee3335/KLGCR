import { createHash } from 'node:crypto';
import { createAdminClient } from './supabase/admin';
import { matchUnifiReceipt, unifiReceiptDetails } from './unifi-receipt-details';
import { listUnifiInvoices } from './unifi-invoices';

export const unifiReceiptsPath = '/documents/unifi-receipts';
export const unifiReceiptBucket = 'unifi-payment-receipts';
export type UnifiReceiptAttachment = { name: string; mime_type: string; storage_path: string; size_bytes: number };
type ReceiptDetails = ReturnType<typeof unifiReceiptDetails>;
export type UnifiReceipt = ReceiptDetails & {
  id: string; source_message_id: string; source_aliases: string[]; source_folder: string; sender: string; subject: string;
  received_at: string; body_text: string; extracted_text?: string; invoice_id: string | null; match_method: 'auto' | 'manual' | null;
  email_path: string; attachments: UnifiReceiptAttachment[];
};
async function readReceiptPages<Row>(columns: string): Promise<Row[]> {
  const db = createAdminClient();
  const rows: Row[] = [];
  for (let offset = 0; ; offset += 1000) {
    const result = await db.from('unifi_payment_receipts').select(columns).order('received_at', { ascending: false })
      .order('id').range(offset,offset+999).overrideTypes<Row[], { merge: false }>();
    if (result.error) throw Error('Unable to load Unifi payment receipts.');
    rows.push(...result.data);
    if (result.data.length < 1000) return rows;
  }
}
export function listUnifiReceipts() {
  return readReceiptPages<UnifiReceipt>('*');
}

export function listUnifiReceiptSources() {
  return readReceiptPages<Pick<UnifiReceipt, 'source_message_id' | 'source_aliases'>>('source_message_id,source_aliases');
}
// The invoice register needs only the existence of a matched receipt for each invoice.
export async function listMatchedUnifiInvoiceIds(): Promise<Set<string>> {
  const db = createAdminClient();
  const ids = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from('unifi_payment_receipts').select('invoice_id')
      .not('invoice_id', 'is', null).order('id').range(offset, offset + 999);
    if (error) throw Error('Unable to check matched Unifi receipts.');
    for (const row of data) ids.add(row.invoice_id);
    if (data.length < 1000) return ids;
  }
}

export async function getUnifiReceipt(id: string): Promise<UnifiReceipt | null> {
  const result = await createAdminClient().from('unifi_payment_receipts').select('*').eq('id',id).maybeSingle();
  if (result.error) throw Error('Unable to load the receipt.');
  return result.data as UnifiReceipt | null;
}

async function rememberArchivedSource(db: ReturnType<typeof createAdminClient>, contentHash: string, sourceId: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const {data, error} = await db.from('unifi_payment_receipts').select('id,source_message_id,source_aliases')
      .eq('content_hash', contentHash).maybeSingle();
    if (error) throw Error('Unable to check existing receipts.');
    if (!data) return false;
    const aliases: string[] = data.source_aliases;
    if (sourceId === data.source_message_id || aliases.includes(sourceId)) return true;

    // Aliases are append-only. If the next array slot is already occupied,
    // a concurrent import added an alias; reread so neither source is lost.
    const saved = await db.from('unifi_payment_receipts').update({source_aliases: [...aliases, sourceId]})
      .eq('id', data.id).is('source_aliases->>' + aliases.length, null).select('id').maybeSingle();
    if (saved.error) throw Error('Unable to record a duplicate receipt email.');
    if (saved.data) return true;
  }
  throw Error('Receipt sources changed during import. Please retry.');
}

export async function storeUnifiReceipt(input: {
  source_message_id: string; source_folder: string; sender: string; subject: string; received_at: string; body_text: string; extracted_text: string;
  details: ReturnType<typeof unifiReceiptDetails>; source: Uint8Array;
  attachments: { name: string; mime_type: string; bytes: Uint8Array }[];
}) {
  const db = createAdminClient();
  const pdfHashes = input.attachments.filter(file=>file.mime_type==='application/pdf').map(file=>createHash('sha256').update(file.bytes).digest('hex')).sort().join('\n');
  const contentHash = createHash('sha256').update(pdfHashes || input.source).digest('hex');
  if (await rememberArchivedSource(db, contentHash, input.source_message_id)) return false;
  const bucket = db.storage.from(unifiReceiptBucket);
  const put = async (path: string, bytes: Uint8Array, contentType: string) => {
    const result = await bucket.upload(path,bytes,{contentType,upsert:false});
    if (result.error) {
      const existing = await bucket.download(path);
      if (!existing.data || existing.error || createHash('sha256').update(Buffer.from(await existing.data.arrayBuffer())).digest('hex')
        !== createHash('sha256').update(bytes).digest('hex')) throw Error('Unable to archive a receipt file.');
    }
  };
  const emailPath = `emails/${createHash('sha256').update(input.source).digest('hex')}.eml`;
  await put(emailPath,input.source,'message/rfc822');
  const attachments: UnifiReceiptAttachment[] = [];
  for (const item of input.attachments) {
    const extension = item.mime_type === 'application/pdf' ? 'pdf' : item.mime_type === 'image/png' ? 'png' : 'jpg';
    const path = `attachments/${createHash('sha256').update(item.bytes).digest('hex')}.${extension}`;
    await put(path,item.bytes,item.mime_type);
    attachments.push({name:item.name,mime_type:item.mime_type,storage_path:path,size_bytes:item.bytes.length});
  }
  const invoiceId = matchUnifiReceipt(input.details,await listUnifiInvoices());
  const { source, details, attachments: files, ...mail } = input;
  void source; void files;
  const saved = await db.from('unifi_payment_receipts').insert({ ...mail, ...details, content_hash:contentHash,
    email_path:emailPath,attachments,invoice_id:invoiceId,match_method:invoiceId?'auto':null,matched_at:invoiceId?new Date().toISOString():null });
  if (saved.error?.code === '23505') {
    await rememberArchivedSource(db, contentHash, input.source_message_id);
    return false;
  }
  if (saved.error) throw Error('Unable to save the receipt record.');
  return true;
}
export async function matchUnifiReceiptToInvoice(receiptId: string, invoiceId: string, actorId: string) {
  const db = createAdminClient();
  const [receipt, invoices] = await Promise.all([getUnifiReceipt(receiptId),listUnifiInvoices()]);
  const invoice = invoices.find(item=>item.id===invoiceId);
  if (!receipt || !invoice || (receipt.account_number && receipt.account_number !== invoice.account_number)) throw Error('The receipt account does not match this invoice.');
  if (!receipt.confirmed) throw Error('This email does not confirm a completed payment.');
  if (receipt.invoice_id) throw Error('This receipt is already linked.');
  const result = await db.from('unifi_payment_receipts').update({invoice_id:invoiceId,match_method:'manual',matched_at:new Date().toISOString(),matched_by:actorId})
    .eq('id',receiptId).is('invoice_id',null).select('id').maybeSingle();
  if (result.error || !result.data) throw Error('Unable to link this receipt. Refresh and try again.');
}

function sameReceiptDetails(saved: ReceiptDetails, parsed: ReceiptDetails) {
  // Postgres DATE is YYYY-MM-DD. NUMERIC may be returned as decimal text.
  const savedAmount = saved.amount === null ? null : Number(saved.amount);
  return saved.account_number === parsed.account_number
    && saved.payment_date === parsed.payment_date
    && savedAmount === parsed.amount
    && saved.receipt_number === parsed.receipt_number
    && saved.confirmed === parsed.confirmed
    && saved.invoice_references.length === parsed.invoice_references.length
    && parsed.invoice_references.every(reference => saved.invoice_references.includes(reference));
}

export async function rematchUnifiReceipts() {
  const receipts = await readReceiptPages<ReceiptDetails & Pick<UnifiReceipt, 'id' | 'invoice_id' | 'extracted_text'>>(
    'id,invoice_id,extracted_text,account_number,payment_date,amount,receipt_number,invoice_references,confirmed',
  );
  const invoices = receipts.some(receipt => !receipt.invoice_id) ? await listUnifiInvoices() : [];
  const db = createAdminClient();
  for (const receipt of receipts) {
    const parsed = receipt.extracted_text ? unifiReceiptDetails(receipt.extracted_text) : null;
    const corrected = parsed && !sameReceiptDetails(receipt, parsed) ? parsed : null;
    const newInvoice = receipt.invoice_id ? null : matchUnifiReceipt(parsed ?? receipt, invoices);
    if (!corrected && !newInvoice) continue;

    const match = newInvoice ? {invoice_id: newInvoice, match_method: 'auto', matched_at: new Date().toISOString()} : null;
    let update = db.from('unifi_payment_receipts').update({...corrected, ...match}).eq('id', receipt.id);
    // A manual assignment made after our read takes precedence.
    if (newInvoice) update = update.is('invoice_id', null);
    const result = await update;
    if (result.error) throw Error('Unable to match archived Unifi receipts.');
  }
}
