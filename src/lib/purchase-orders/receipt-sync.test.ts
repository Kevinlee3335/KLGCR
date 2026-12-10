// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { syncGoodsReceipt } from './receipt-sync';
import type { GoodsReceipt } from './receipts';

const { createAdminClient, pushInventoryItemToGoogle } = vi.hoisted(() => ({
  createAdminClient: vi.fn(), pushInventoryItemToGoogle: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient }));
vi.mock('@/lib/inventory-google-sync', () => ({ pushInventoryItemToGoogle }));
const receipt: GoodsReceipt = {
  id: 'receipt', order_id: 'po', received_by: 'admin', received_at: '2026-12-10T03:30:00Z',
  note: '', sheet_status: 'pending', sheet_error: null,
  items: [{ itemId: 'item', code: 'B00008', description: 'Rubbish bags', quantity: 575, excessQuantity: 75 }],
};
const stock = {item_code:'KLGCR-B00008',description:'Rubbish bags',category:'Building',movement_category:'slow',balance_qty:601,reorder_level:0,unit:'KG',updated_at:'2026-12-10T03:30:00Z'};
let update: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.resetAllMocks();
  update = vi.fn();
  const from = vi.fn((table: string) => {
    let patch: Record<string, unknown> = {};
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      update: vi.fn((value: Record<string, unknown>) => { patch=value; update(table,value); return query; }),
      single: vi.fn(async () => ({data:table==='inventory_items'?stock:{...receipt,...patch}})),
    };
    return query;
  });
  createAdminClient.mockReturnValue({from,rpc:vi.fn().mockResolvedValue({data:true})});
  pushInventoryItemToGoogle.mockResolvedValue({ok:true,skipped:false});
});
it('pushes the actual stock balance including all 575 KG and never changes inventory while syncing',async()=>{
  expect((await syncGoodsReceipt(receipt)).sheet_status).toBe('synced');
  expect(pushInventoryItemToGoogle).toHaveBeenCalledExactlyOnceWith(stock);
  expect(update.mock.calls.map(call=>call[0])).toEqual(['inventory_po_sheet_leases','inventory_po_receipts']);
});
it('retains failed sync for retry and sends the balance again without adding another receipt',async()=>{
  pushInventoryItemToGoogle.mockResolvedValueOnce({ok:false,skipped:false});
  const failed=await syncGoodsReceipt(receipt);
  expect(failed.sheet_status).toBe('failed');
  expect((await syncGoodsReceipt(failed)).sheet_status).toBe('synced');
  expect(pushInventoryItemToGoogle).toHaveBeenCalledTimes(2);
  expect(update.mock.calls.every(call=>call[0]!=='inventory_items')).toBe(true);
});
it('does not push already synced receipts again',async()=>{
  await syncGoodsReceipt({...receipt,sheet_status:'synced'});
  expect(pushInventoryItemToGoogle).not.toHaveBeenCalled();
  expect(createAdminClient).not.toHaveBeenCalled();
});
