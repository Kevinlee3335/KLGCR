import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PurchaseOrders } from './purchase-orders';
import type { PurchaseOrder } from '@/lib/purchase-orders/schema';
import { writePODraft } from '@/lib/po-draft';

const {readCatalog, readHistory} = vi.hoisted(()=>({readCatalog:vi.fn(),readHistory:vi.fn()}));
vi.mock('@/app/(dashboard)/admin/inventory/purchase-orders/lookup-actions',()=>({readCatalog, readHistory}));
vi.mock('./signature-pad', () => ({ SignaturePad: () => null }));
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

const item = { id: '00000000-0000-0000-0000-000000000001', item_code: 'OFF-001', description: 'Office paper', unit: 'box' };
const building = { id: '00000000-0000-0000-0000-000000000002', item_code: 'B001', description: 'Cement', unit: 'bag' };
const previous: PurchaseOrder = {
  id: 'previous', po_no: '2026-0002', order_date: '2026-10-01', created_at: '2026-10-01T10:00:00Z',
  requested_date: '2026-10-01', requested_by: 'Mary', approved_date: '', approved_by: '', revision: 2,
  items: [{ itemId: item.id, code: item.item_code, description: item.description, unit: item.unit, quantity: 2, location: '', specification: '' }],
};

it('edits a historical line absent from the active catalog and keeps its revision and PDF after saving', async () => {
  vi.stubGlobal('scrollTo', vi.fn());
  const saved = { ...previous, revision: 3, items: [{ ...previous.items[0], quantity: 4 }] };
  const post = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ order: saved }) });
  vi.stubGlobal('fetch', post);
  readCatalog.mockResolvedValue([]);
  render(<PurchaseOrders orders={[previous]} requester="Kevin" canCreate />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  await screen.findByText('Edit '+previous.po_no);
  expect(screen.getByLabelText('Inventory')).toHaveValue('office');
  expect(screen.getByLabelText('Requested by')).toHaveValue('Mary');
  expect(screen.getByLabelText('Item 1')).toHaveValue('Office paper');
  fireEvent.change(screen.getByLabelText('Quantity 1'), { target: { value: '4' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Save Changes' }).closest('form')!);
  await screen.findByText('Revision 3 · Awaiting Delivery');
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    orderId: previous.id, expectedRevision: 2, useSignature: true, requestedDate: previous.requested_date,
    items: [{ itemId: item.id, quantity: 4 }],
  });
  expect(screen.getAllByRole('link', { name: 'Review PO' }).every(link =>
    link.getAttribute('href') === '/api/purchase-orders/previous/pdf?view=1')).toBe(true);
});

it('recovers the stored single-warehouse draft after rejecting a mixed-warehouse link', async () => {
  writePODraft('building', [{ itemId: building.id, quantity: 7 }]);
  const draft = JSON.stringify([{ itemId: item.id, quantity: 10 }, { itemId: building.id, quantity: 15 }]);
  readCatalog.mockResolvedValueOnce([item,building]).mockResolvedValueOnce([building]);
  render(<PurchaseOrders orders={[]} requester="Kevin" canCreate draft={draft} />);
  await screen.findByDisplayValue('Cement');
  expect(screen.getByLabelText('Inventory')).toHaveValue('building');
  expect(screen.getByLabelText('Item 1')).toHaveValue('Cement');
  expect(screen.getByLabelText('Quantity 1')).toHaveValue(7);
  expect(screen.queryByLabelText('Item 2')).toBeNull();
});

it('retains the PO saved while its historical list is still in flight', async () => {
  const history = Promise.withResolvers<{ rows: PurchaseOrder[]; failed: boolean }>();
  const saved = { ...previous, id: 'new', po_no: '2026-0003' };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ order: saved }) }));
  readCatalog.mockResolvedValue([item]);
  await act(async () => {
    render(<PurchaseOrders orders={history.promise} requester="Kevin" canCreate draft={JSON.stringify([{ itemId:item.id, quantity:2 }])} />);
  });
  await act(async () => {
    fireEvent.submit(screen.getByRole('button', { name: 'Save PO' }).closest('form')!);
  });
  await screen.findByText(/2026-0003 saved successfully/);
  await act(async () => history.resolve({ rows: [previous], failed: false }));
  expect(screen.getByText('2026-0002')).toBeInTheDocument();
  expect(screen.getByText('2026-0003')).toBeInTheDocument();
});

it.each([
  { failed: false, message: 'Delivery: sent' },
  { failed: true, message: 'Delivery: Status unavailable' },
])('resolves approved-order badges when the streamed dispatch thenable returns void ($message)', async ({ failed, message }) => {
  const currentRevision = { order_id: previous.id, revision: 2, status: 'sent' };
  const result = { failed, rows: failed ? [] : [{ ...currentRevision, revision: 1, status: 'obsolete' }, currentRevision] };
  const pending = Promise.withResolvers<typeof result>();
  // React Flight chunks notify subscribers but their .then() does not return a chainable promise.
  const then = vi.fn((resolve: (value: typeof result) => void, reject?: (reason: unknown) => void) => {
    void pending.promise.then(resolve, reject);
  });
  const streamed = { then } as unknown as Promise<typeof result>;
  const other = { ...previous, id: 'second', po_no: '2026-0003' };
  const approved = [previous, other].map(order => ({ ...order, approved_at: '2026-10-01T10:00:00Z' }));
  await act(async () => {
    render(<PurchaseOrders orders={approved} dispatches={streamed} requester="Mary" canCreate={false} />);
  });
  expect(screen.getAllByText('Delivery: Loading…')).toHaveLength(2);
  expect(screen.getAllByRole('link', { name: 'Review PO' })).toHaveLength(2);
  await act(async () => pending.resolve(result));
  expect(screen.getAllByText(message)).toHaveLength(failed ? 2 : 1);
  if (!failed) expect(screen.getByText('Delivery: Not queued (historical PO)')).toBeInTheDocument();
  expect(then).toHaveBeenCalledTimes(1);
});

it('requests only the selected store after typing and retains its full grouped balance', async () => {
  readCatalog.mockReset().mockResolvedValue([{...item,balance:18}]);
  render(<PurchaseOrders orders={[]} requester="Kevin" canCreate/>);
  expect(readCatalog).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Inventory'),{target:{value:'office'}});
  fireEvent.change(screen.getByLabelText('Item 1'),{target:{value:'OFF'}});
  const option=await screen.findByRole('button',{name:/Office paper/});
  expect(readCatalog).toHaveBeenCalledTimes(1);
  expect(readCatalog).toHaveBeenCalledWith({store:'office',term:'OFF'});
  fireEvent.click(option);
  expect(screen.getByText('Balance Qty: 18 box')).toBeInTheDocument();
});
it('finds older records outside the linked PO and can page without losing the editor', async () => {
 const older={...previous,id:'older',po_no:'2026-0001'};
 readHistory.mockReset().mockResolvedValueOnce({orders:{rows:[previous],hasMore:true,failed:false},dispatch:{rows:[],failed:false}})
   .mockResolvedValueOnce({orders:{rows:[older],failed:false},dispatch:{rows:[],failed:false}});
 render(<PurchaseOrders orders={[previous]} orderId={previous.id} requester="Mary" canCreate/>);
 expect(screen.queryByLabelText('Item 1')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'New Purchase Order'}));
 fireEvent.change(screen.getByLabelText('Requested by'),{target:{value:'Unsaved requester'}});
 fireEvent.click(screen.getByRole('button',{name:'View all purchase orders'}));
 fireEvent.click(await screen.findByRole('button',{name:'Next'}));
 await screen.findByText('2026-0001');
 expect(readHistory.mock.calls).toEqual([[1,''],[2,'']]);
 expect(screen.getByLabelText('Requested by')).toHaveValue('Unsaved requester');
});

it('ignores slow search results after a new query or warehouse is selected', async () => {
 const late = Promise.withResolvers<typeof item[]>();
 readCatalog.mockReset().mockReturnValueOnce(late.promise).mockResolvedValueOnce([item]);
 render(<PurchaseOrders orders={[]} requester="Kevin" canCreate/>);
 fireEvent.change(screen.getByLabelText('Item 1'),{target:{value:'aa'}});
 await vi.waitFor(()=>expect(readCatalog).toHaveBeenCalledWith({store:'building',term:'aa'}));
 fireEvent.change(screen.getByLabelText('Inventory'),{target:{value:'office'}});
 fireEvent.change(screen.getByLabelText('Item 1'),{target:{value:'pa'}});
 await screen.findByRole('button',{name:/Office paper/});
 await act(async()=>late.resolve([building]));
 expect(screen.queryByRole('button',{name:/Cement/})).toBeNull();
 expect(screen.getByRole('button',{name:/Office paper/})).toBeInTheDocument();
});

it('reads the approved revision delivery immediately without repeating approval', async () => {
 const approved = {...previous,approved_at:'2026-11-02T06:00:00Z',approved_by:'Mary'};
 vi.stubGlobal('confirm',()=>true);
 const post=vi.fn().mockResolvedValue({ok:true,json:async()=>({order:approved})});
 vi.stubGlobal('fetch',post);
 readHistory.mockReset().mockResolvedValue({orders:{rows:[approved],failed:false},dispatch:{rows:[{order_id:approved.id,revision:approved.revision,status:'sent'}],failed:false}});
 render(<PurchaseOrders orders={[previous]} requester="Mary" canCreate canApprove viewerId="1767d3e4-c907-45fe-8ed0-e433c0d0dca7"/>);
 fireEvent.click(screen.getByRole('button',{name:'Approve'}));
 await screen.findByText('Delivery: sent');
 expect(readHistory).toHaveBeenCalledWith(1,'',approved.id);
 expect(post).toHaveBeenCalledTimes(1);
});
