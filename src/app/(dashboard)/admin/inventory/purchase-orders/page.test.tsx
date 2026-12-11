import type { ReactNode } from 'react';
import { PassThrough } from 'node:stream';
import { renderToPipeableStream } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import Page from './page';

const { requireRole, createClient } = vi.hoisted(() => ({ requireRole: vi.fn(), createClient: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireRole }));
vi.mock('@/lib/supabase/server', () => ({ createClient }));
vi.mock('@/components/app-shell', () => ({ AppShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/components/signature-pad', () => ({ SignaturePad: () => <button>Signature</button> }));

afterEach(() => { vi.clearAllMocks(); });

const rows = {
  inventory_items: [{ id: 'one', item_code: 'OFF-001', description: 'Office paper', unit: 'boxes', balance_qty: 2 }],
  inventory_purchase_orders: [{
    id: '00000000-0000-0000-0000-000000000001', po_no: '2026-0030', approved_at: '2026-10-01T10:00:00Z', approved_by: 'Mary', order_date: '2026-10-01',
    created_at: '2026-10-01T10:00:00Z', revision: 2, requested_by: 'Kevin', requested_date: '2026-10-01', approved_date: '',
    items: [{ itemId: 'one', code: 'OFF-001', description: 'Office paper', unit: 'boxes', quantity: 8, location: '', specification: '' }],
    received_quantities: { one: 3 },
  }],
  inventory_po_dispatch: [
    { order_id: '00000000-0000-0000-0000-000000000001', revision: 1, status: 'previous_revision' },
    { order_id: '00000000-0000-0000-0000-000000000001', revision: 2, status: 'sent' },
  ],
};
type Table = keyof typeof rows;
function database() {
  const gates = new Map<Table, ReturnType<typeof Promise.withResolvers<{ data: unknown[] | null; error?: string }>>>();
  const equal=vi.fn(), range=vi.fn(), dispatchFilter=vi.fn();
  const from = vi.fn((table: Table) => {
    const gate = Promise.withResolvers<{data: unknown[]|null; error?:string}>();
    gates.set(table,gate);
    return {
      select:vi.fn().mockReturnThis(), eq(...args: unknown[]){equal(...args);return this;}, order:vi.fn().mockReturnThis(), limit:()=>gate.promise,
      range(...args: unknown[]){range(...args);return gate.promise;},
      or(filter: string){dispatchFilter(filter);return gate.promise;},
    };
  });
  createClient.mockResolvedValue({ from });
  const finish = (table: Table, failure = false) => gates.get(table)?.resolve(failure ? { data: null, error: 'Failed' } : { data: rows[table] });
  return { from, equal, range, dispatchFilter, finish };
}
async function streamPage(query: { po?: string; draft?: string } = {}) {
  const page = await Page({ searchParams: Promise.resolve(query) });
  let html = '';
  const output = new PassThrough();
  output.setEncoding('utf8').on('data', chunk => { html += chunk; });
  const complete = new Promise<string>((resolve, reject) => {
    output.on('end', () => resolve(html)).on('error', reject);
    const stream = renderToPipeableStream(<html><body>{page}</body></html>, { onShellReady: () => stream.pipe(output), onError: reject });
  });
  return { html: () => html, complete };
}

it('fetches only the linked order and its current delivery, without loading any catalog or all order history', async () => {
  requireRole.mockResolvedValue({id:'admin',role:'admin',full_name:'Kevin'});
  const db=database(), id=rows.inventory_purchase_orders[0].id, page=await streamPage({po:id});
  expect(db.from.mock.calls.map(([table])=>table)).toEqual(['inventory_purchase_orders']);
  expect(db.equal).toHaveBeenCalledWith('id',id);
  expect(db.range).not.toHaveBeenCalled();
  db.finish('inventory_purchase_orders');
  await vi.waitFor(()=>expect(page.html()).toContain('Partially Received'));
  for(const label of ['Review PO','Receive Goods','Edit'])expect(page.html()).toContain(label);
  expect(db.dispatchFilter).toHaveBeenCalledWith('and(order_id.eq.'+id+',revision.eq.2)');
  db.finish('inventory_po_dispatch');
  const html=await page.complete;
  expect(html).toMatch(/Delivery: (?:<!-- -->)?sent/);
  expect(html).not.toContain('aria-label="Item 1"');
  expect(html).not.toContain('previous revision');
});

it('streams the empty editor before the bounded list resolves', async () => {
  requireRole.mockResolvedValue({id:'admin',role:'admin',full_name:'Kevin'});
  const db=database(), page=await streamPage();
  expect(db.range).toHaveBeenCalledWith(0,25);
  await vi.waitFor(()=>expect(page.html()).toContain('aria-label="Item 1"'));
  expect(db.from).toHaveBeenCalledTimes(1);
  db.finish('inventory_purchase_orders',true);
  expect(await page.complete).toContain('Purchase Order storage is unavailable.');
});

it('keeps management viewer read-only and PDF review available if dispatch status fails', async () => {
  requireRole.mockResolvedValue({id:'viewer',role:'management_viewer',full_name:'Viewer'});
  const db=database(),page=await streamPage();
  db.finish('inventory_purchase_orders');
  await vi.waitFor(()=>expect(db.dispatchFilter).toHaveBeenCalled());
  db.finish('inventory_po_dispatch',true);
  const html=await page.complete;
  expect(html).toContain('Review PO');
  expect(html).toContain('Status unavailable');
  expect(db.from.mock.calls.map(([table])=>table)).toEqual(['inventory_purchase_orders','inventory_po_dispatch']);
  for(const text of ['Create Purchase Order','Receive Goods','>Approve<','>Edit<']) expect(html).not.toContain(text);
});
