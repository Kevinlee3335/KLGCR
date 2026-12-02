import {cachedPaymentEvidencePdf} from '@/lib/payment-evidence-cache';
import { getSessionProfile } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { loadMembershipPaymentEvidence } from '@/lib/membership-payment-evidence';
import { membershipPaymentEvidencePdf } from '@/lib/membership-payment-evidence-pdf';
import { validPaymentListMonth, type PaymentListRow } from '@/lib/membership-payment-list';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionProfile();
  if (user?.role !== 'admin') return new Response('Access denied', { status: 403, headers });
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return new Response('Invalid report', { status: 400, headers });
  try {
    const db = createAdminClient();
    const result = await db.from('gym_monthly_approvals').select('kind,month,snapshot').eq('id', id).maybeSingle();
    if (result.error) throw Error('Unable to load report');
    if (!result.data || result.data.kind !== 'payments') return new Response('Payment report not found', { status: 404, headers });
    const month = result.data.month.slice(0, 7);
    if (!validPaymentListMonth(month) || !Array.isArray(result.data.snapshot)) throw Error('Invalid saved report');
    // Review and delivery use the approved report's exact saved rows, even after the live list changes.
    const rows=result.data.snapshot as PaymentListRow[];
    const pdf = await cachedPaymentEvidencePdf({kind:'membership',month,rows,scope:'saved:'+id,build:async()=>{
      const entries=await loadMembershipPaymentEvidence(month,rows,db);
      return membershipPaymentEvidencePdf({month,entries});
    }},db);
    return new Response(new Uint8Array(pdf), { headers: { ...headers, 'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="KLGCR-Payment-Supporting-Documents-${month}.pdf"` } });
  } catch {
    return new Response('Unable to prepare receipts and payment proofs. Please retry or check the saved documents.', { status: 503, headers });
  }
}
