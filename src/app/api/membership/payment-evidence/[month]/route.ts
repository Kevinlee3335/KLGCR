import {cachedPaymentEvidencePdf} from '@/lib/payment-evidence-cache';
import { getSessionProfile } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { membershipEnabled } from '@/lib/membership';
import { paymentListRange, validPaymentListMonth, type PaymentListRow } from '@/lib/membership-payment-list';
import { loadMembershipPaymentEvidence } from '@/lib/membership-payment-evidence';
import { membershipPaymentEvidencePdf } from '@/lib/membership-payment-evidence-pdf';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };

export async function GET(_request: Request, { params }: { params: Promise<{ month: string }> }) {
  const user = await getSessionProfile();
  if (user?.role !== 'admin') return new Response('Access denied', { status: 403, headers });
  if (!membershipEnabled()) return new Response('Not available', { status: 404, headers });
  const { month } = await params;
  if (!validPaymentListMonth(month)) return new Response('Invalid month', { status: 400, headers });
  try {
    const db = createAdminClient();
    const { start, end } = paymentListRange(month);
    const rows: PaymentListRow[] = [];
    for (let offset = 0; ; offset += 500) {
      const result = await db.from('membership_payment_ledger')
        .select('id,collected_on,full_name,member_reference,member_type,source,approved_at,amount,receipt_no,kind')
        .is('deleted_at', null).gte('collected_on', start).lt('collected_on', end)
        .order('collected_on').order('approved_at', { nullsFirst: true }).order('source_row', { nullsFirst: false }).order('id')
        .range(offset, offset + 499);
      if (result.error) throw Error('Unable to load payment records');
      rows.push(...result.data);
      if (result.data.length < 500) break;
    }
    const pdf = await cachedPaymentEvidencePdf({kind:'membership',month,rows,scope:'live',build:async()=>{
      const entries=await loadMembershipPaymentEvidence(month,rows,db);
      return membershipPaymentEvidencePdf({month,entries});
    }},db);
    return new Response(new Uint8Array(pdf), { headers: { ...headers, 'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="KLGCR-Payment-Supporting-Documents-${month}.pdf"` } });
  } catch {
    return new Response('Unable to prepare receipts and payment proofs. Please retry or check the saved documents.', { status: 503, headers });
  }
}
