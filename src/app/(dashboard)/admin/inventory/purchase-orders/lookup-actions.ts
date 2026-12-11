'use server';
import { requireRole } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { loadPOHistory, loadPODispatch, lookupCatalog, type CatalogQuery } from '@/lib/purchase-orders/lookup';

export async function readCatalog(input: CatalogQuery) {
  await requireRole(['admin']);
  return lookupCatalog(await createClient(), input);
}

export async function readHistory(page: number, search: string, orderId?: string) {
  await requireRole(['admin','management_viewer']);
  const db = await createClient();
  const orders = await loadPOHistory(db, page, search, orderId);
  return {orders, dispatch: await loadPODispatch(db, orders.rows)};
}
