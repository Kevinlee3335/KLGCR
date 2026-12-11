import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { PurchaseOrders } from '@/components/purchase-orders';
import { requireRole } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { loadPOHistory, loadPODispatch } from '@/lib/purchase-orders/lookup';

export default async function Page({ searchParams }: { searchParams: Promise<{ po?: string; draft?: string }> }) {
  const [query, profile] = await Promise.all([searchParams, requireRole(['admin', 'management_viewer'])]);
  const db = await createClient();
  const canCreate = profile.role === 'admin';
  const orders = loadPOHistory(db, 1, '', query.po);
  const dispatch = orders.then(result => loadPODispatch(db, result.rows));
  const canApprove = canCreate && ['eeab5f04-30c3-42bd-a095-58e56c814358', '1767d3e4-c907-45fe-8ed0-e433c0d0dca7'].includes(profile.id);

  return <AppShell profile={profile} title="Purchase Orders">
    <div className="section-head">
      <div><p className="eyebrow">Inventory</p><h2>Purchase Orders</h2></div>
      <Link className="button secondary-button" href="/admin/inventory">Back to Inventory</Link>
    </div>
    <PurchaseOrders
      orders={orders}
      dispatches={dispatch}
      orderId={query.po}
      draft={canCreate ? query.draft : undefined}
      viewerId={profile.id}
      requester={profile.full_name}
      canCreate={canCreate}
      canApprove={canApprove}
    />
  </AppShell>;
}
