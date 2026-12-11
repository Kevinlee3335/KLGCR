import { getSessionProfile } from '@/lib/auth';
import { malaysiaDay, membershipEnabled } from '@/lib/membership';
import { validPaymentListMonth } from '@/lib/membership-payment-list';
import { paymentListVersion } from '@/lib/membership-payment-list-version';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(_request: Request, { params }: { params: Promise<{ month: string }> }) {
  const user = await getSessionProfile();
  if (user?.role !== 'admin') return new Response(null, { status: 403, headers });
  if (!membershipEnabled()) return new Response(null, { status: 404, headers });
  const { month } = await params;
  if (!validPaymentListMonth(month)) return new Response(null, { status: 400, headers });
  const version = await paymentListVersion(createAdminClient(), month, user.id);
  return version ? Response.json({ version, today: malaysiaDay(), actorId: user.id }, { headers }) : new Response(null, { status: 503, headers });
}
