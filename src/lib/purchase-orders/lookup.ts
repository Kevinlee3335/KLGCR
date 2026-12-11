import type { createClient } from '@/lib/supabase/server';
import { searchTerms } from '@/lib/business-documents';
import type { PurchaseOrder } from './schema';

type Database = Awaited<ReturnType<typeof createClient>>;
export type CatalogItem = { id: string; item_code: string; description: string; unit: string | null; balance: number | null };
export type DispatchRow = { order_id: string; revision: number; status: string; error?: string | null; sent_at?: string | null };
export type ReadResult<T> = { rows: T[]; failed: boolean; hasMore?: boolean };
export type CatalogQuery = { ids: string[] } | { store: string; term: string };
export const poPageSize = 25;
const orderColumns = 'id,po_no,order_date,requested_by,approved_by,requested_date,approved_date,items,created_at,revision,updated_at,received_quantities,approved_at,approved_by_user,created_by';
const uuid = /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export async function lookupCatalog(db: Database, input: CatalogQuery): Promise<CatalogItem[]> {
  const byId = 'ids' in input;
  if (byId ? !Array.isArray(input.ids) || input.ids.length > 100 || input.ids.some(id => !uuid.test(id))
           : !['building','office','cleaner'].includes(input.store) || typeof input.term !== 'string' || input.term.length > 200) {
    throw Error('Invalid inventory selection.');
  }
  if (byId ? !input.ids.length : !input.term.trim()) return [];
  const { data, error } = await db.rpc('lookup_purchase_order_items', {
    p_ids: byId ? [...new Set(input.ids)] : null, p_store: byId ? null : input.store, p_term: byId ? null : input.term.trim()
  });
  if (error) throw Error('Unable to load inventory items.');
  return data || [];
}

export async function loadPOHistory(db: Database, page = 1, search = '', id?: string): Promise<ReadResult<PurchaseOrder>> {
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || typeof search !== 'string' || search.length > 200) {
    return { rows: [], failed: true };
  }
  if (id && !uuid.test(id)) return { rows: [], failed: false };
  const offset = (page - 1) * poPageSize;
  const table = () => db.from('inventory_purchase_orders').select(orderColumns);
  const result = id ? await table().eq('id',id).limit(1) :
    search.trim() ? await db.rpc('search_saved_purchase_orders', {p_terms: searchTerms(search)}).select(orderColumns)
                    .order('order_date',{ascending:false}).order('created_at',{ascending:false}).order('id') :
    await table().order('order_date',{ascending:false}).order('created_at',{ascending:false}).order('id').range(offset,offset+poPageSize);
  const rows: PurchaseOrder[] = Array.isArray(result.data) ? result.data : [];
  return { rows: rows.slice(0,poPageSize), failed: Boolean(result.error) || !Array.isArray(result.data), hasMore: rows.length > poPageSize };
}

export async function loadPODispatch(db: Database, orders: PurchaseOrder[]): Promise<ReadResult<DispatchRow>> {
  const approved = orders.filter(order => order.approved_at);
  if (!approved.length) return { rows: [], failed: false };
  // IDs come from the database, and revision is a database integer.
  const revisions = approved.map(order => `and(order_id.eq.${order.id},revision.eq.${order.revision || 1})`).join(',');
  const { data, error } = await db.from('inventory_po_dispatch').select('order_id,revision,status,error,sent_at').or(revisions);
  return { rows: data || [], failed: Boolean(error) };
}
