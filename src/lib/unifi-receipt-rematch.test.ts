// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { unifiReceiptDetails } from './unifi-receipt-details';
import { listUnifiReceiptSources, rematchUnifiReceipts, storeUnifiReceipt } from './unifi-receipts';

const mocks = vi.hoisted(() => ({request: vi.fn(), invoices: vi.fn()}));
vi.mock('./supabase/admin', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return {createAdminClient: () => createClient('https://database.example.test', 'test-key', {
    auth: {persistSession: false, autoRefreshToken: false}, global: {fetch: mocks.request},
  })};
});
vi.mock('./unifi-invoices', () => ({listUnifiInvoices: mocks.invoices}));

const text = 'Account No: 1111111111\nPayment Date: 2026-11-23\nAmount paid: RM 95.00\nReceipt No: RCP-1234\nINV123456';
const details = unifiReceiptDetails(text);
const invoice = {id: 'new-invoice', account_number: details.account_number, invoice_number: 'INV123456'};
function receipt(id: number) {
  return {...details, id: String(id), invoice_id: null as string | null, extracted_text: text,
    source_aliases: ['mail-alias'], match_method: null as string | null, amount: '95.00' as number | string | null};
}

function database(rows: ReturnType<typeof receipt>[], beforePatch?: () => void) {
  const writes: {where: URLSearchParams; values: Record<string, unknown>}[] = [];
  mocks.request.mockImplementation(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (init.method === 'GET') {
      const offset = Number(url.searchParams.get('offset') || 0);
      return Response.json(rows.slice(offset, offset + 1000));
    }
    if (init.method !== 'PATCH') throw Error('unexpected method');
    beforePatch?.();
    const values = JSON.parse(String(init.body));
    writes.push({where: url.searchParams, values});
    const row = rows.find(r => 'eq.' + r.id === url.searchParams.get('id'));
    if (row && (url.searchParams.get('invoice_id') !== 'is.null' || row.invoice_id === null)) Object.assign(row, values);
    return new Response(null, {status: 204});
  });
  return writes;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.invoices.mockResolvedValue([]);
});

it('checks 18 unchanged receipts without writing, including decimal text and equivalent reference sets', async () => {
  const rows = Array.from({length: 18}, (_, i) => receipt(i));
  rows[0].extracted_text += ' INV678901';
  rows[0].invoice_references = ['INV678901', 'INV123456'];
  rows[1].extracted_text = 'Unconfirmed amount and date';
  Object.assign(rows[1], unifiReceiptDetails(rows[1].extracted_text));
  const writes = database(rows);
  await rematchUnifiReceipts();
  expect(writes).toHaveLength(0);
  const select = new URL(mocks.request.mock.calls[0][0]).searchParams.get('select');
  expect(select).toContain('extracted_text');
  expect(select).not.toMatch(/\*|attachments|source_aliases|body_text/);
});

it('corrects just one changed receipt, preserves its manual assignment and skips the next pass', async () => {
  const rows = Array.from({length: 18}, (_, i) => ({...receipt(i), invoice_id: 'manual-invoice', match_method: 'manual'}));
  rows[17].amount = null;
  const writes = database(rows);
  await rematchUnifiReceipts();
  await rematchUnifiReceipts();
  expect(mocks.invoices).not.toHaveBeenCalled();
  expect(writes).toHaveLength(1);
  expect(writes[0].where.get('id')).toBe('eq.17');
  expect(writes[0].values).toEqual(details);
  expect(rows[17]).toMatchObject({amount: 95, invoice_id: 'manual-invoice', match_method: 'manual', source_aliases: ['mail-alias']});
});

it('links a later invoice once using historical stored evidence, without rewriting source or payment fields', async () => {
  const row = {...receipt(1), extracted_text: ''};
  const writes = database([row]);
  await rematchUnifiReceipts();
  expect(writes).toHaveLength(0);
  mocks.invoices.mockResolvedValue([invoice]);
  await rematchUnifiReceipts();
  await rematchUnifiReceipts();
  expect(writes).toHaveLength(1);
  expect(writes[0].where.get('invoice_id')).toBe('is.null');
  expect(writes[0].values).toEqual({invoice_id: invoice.id, match_method: 'auto', matched_at: expect.any(String)});
});

it('keeps a manual match that wins concurrently and retries a pending correction on the next cycle', async () => {
  const row = {...receipt(1), amount: 100 as number | string | null};
  const writes = database([row], () => {
    row.invoice_id = 'manual-invoice';
    row.match_method = 'manual';
    row.source_aliases = ['newly-discovered-alias'];
  });
  mocks.invoices.mockResolvedValue([invoice]);
  await rematchUnifiReceipts();
  expect(row).toMatchObject({amount: 100, invoice_id: 'manual-invoice', match_method: 'manual'});
  await rematchUnifiReceipts();
  expect(row).toMatchObject({amount: 95, invoice_id: 'manual-invoice', source_aliases: ['newly-discovered-alias']});
  expect(writes).toHaveLength(2);
});

it('loads folder deduplication keys without fetching message text or attachments', async () => {
  database([receipt(1)]);
  await listUnifiReceiptSources();
  expect(new URL(mocks.request.mock.calls[0][0]).searchParams.get('select')).toBe('source_message_id,source_aliases');
});

it('reports read or save failures so the next mailbox check can retry', async () => {
  const failure = () => Response.json({message: 'Database unavailable'}, {status: 400});
  mocks.request.mockResolvedValueOnce(failure());
  await expect(rematchUnifiReceipts()).rejects.toThrow('Unable to load Unifi payment receipts');
  const row = {...receipt(1), amount: null};
  mocks.request.mockResolvedValueOnce(Response.json([row])).mockResolvedValueOnce(failure());
  await expect(rematchUnifiReceipts()).rejects.toThrow('Unable to match archived Unifi receipts');
  const writes = database([row]);
  await rematchUnifiReceipts();
  expect(writes).toHaveLength(1);
});

it('retains both concurrent aliases, then skips reimporting any known source without writing', async () => {
  const archived = {id: 'existing-id', source_message_id: 'original', source_aliases: ['old-alias']};
  const newSource = 'new-alias';
  const receiptInput = {
    source_message_id: newSource, source_folder: 'Inbox', sender: 'sender@example.test', subject: 'Receipt',
    received_at: '2026-12-11T00:00:00Z', body_text: text, extracted_text: text,
    details, source: Buffer.from('original content'), attachments: [],
  };
  let writes = 0;
  mocks.request.mockImplementation(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    expect(url.pathname).toBe('/rest/v1/unifi_payment_receipts');
    if (init.method === 'GET') return Response.json([archived]);
    expect(init.method).toBe('PATCH');
    if (writes++ === 0) archived.source_aliases.push('concurrent-alias');
    if (!url.searchParams.has('source_aliases->>' + archived.source_aliases.length)) return Response.json([]);
    const values = JSON.parse(String(init.body));
    expect(Object.keys(values)).toEqual(['source_aliases']);
    archived.source_aliases = values.source_aliases;
    return Response.json([{id: archived.id}]);
  });
  await expect(storeUnifiReceipt(receiptInput)).resolves.toBe(false);
  expect(archived.source_aliases).toEqual(['old-alias', 'concurrent-alias', newSource]);
  expect(writes).toBe(2);
  for (const source of [newSource, 'original', 'concurrent-alias']) {
    await expect(storeUnifiReceipt({...receiptInput, source_message_id: source})).resolves.toBe(false);
  }
  expect(writes).toBe(2);
});
