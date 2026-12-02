import { after, NextResponse } from 'next/server';
import { getSessionProfile } from '@/lib/auth';
import { documentReviewers } from '@/lib/document-review-status';
import { getGymPaymentEvidenceDeliveryStatus, queueGymPaymentEvidenceDelivery, deliverGymPaymentEvidenceDelivery } from '@/lib/gym-payment-evidence-delivery';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
const validId = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
async function authorized() {
  const user = await getSessionProfile();
  return user?.role === 'admin' && documentReviewers.some(reviewer => reviewer.id === user.id) ? user : null;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!await authorized()) return NextResponse.json({ error: 'Access denied' }, { status: 403, headers });
  const { id } = await params;
  if (!validId(id)) return NextResponse.json({ error: 'Invalid report' }, { status: 400, headers });
  try {
    return NextResponse.json(await getGymPaymentEvidenceDeliveryStatus(id), { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to check the supporting-document email.' }, { status: 503, headers });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await authorized();
  if (!user) return NextResponse.json({ error: 'Access denied' }, { status: 403, headers });
  const { id } = await params;
  if (!validId(id)) return NextResponse.json({ error: 'Invalid report' }, { status: 400, headers });
  // Cookies alone cannot authorize a cross-site request to queue an email.
  if (request.headers.get('origin') !== new URL(request.url).origin ||
      !request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return NextResponse.json({ error: 'Open this action from KLGCR.' }, { status: 403, headers });
  }
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Confirm sending both PDFs to Joey.' }, { status: 400, headers }); }
  if (!body || typeof body !== 'object' || (body as { confirm?: unknown }).confirm !== true || Object.keys(body).some(key => key !== 'confirm')) {
    return NextResponse.json({ error: 'Confirm sending both PDFs to Joey.' }, { status: 400, headers });
  }
  try {
    // The service rechecks James approval, the original sent report and actor permissions.
    const delivery = await queueGymPaymentEvidenceDelivery(id, user.id);
    if (delivery.id && delivery.status === 'pending') after(async () => {
      try { await deliverGymPaymentEvidenceDelivery(delivery.id!); }
      catch { console.error('Explicit monthly payment supporting-document email remains pending'); }
    });
    return NextResponse.json(delivery, { status: delivery.status === 'sent' ? 200 : 202, headers });
  } catch {
    return NextResponse.json({ error: 'Unable to queue this email. Check the saved James-approved report and its delivery status.' }, { status: 503, headers });
  }
}
