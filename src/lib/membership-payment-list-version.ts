import { documentReviewers } from '@/lib/document-review-status';
import type { createAdminClient } from '@/lib/supabase/admin';

export async function paymentListVersion(db: ReturnType<typeof createAdminClient>, month: string, actorId: string, signal?: AbortSignal) {
  const query = db.rpc('membership_payment_list_version', {
    p_month: month + '-01',
    p_include_report: documentReviewers.some(reviewer => reviewer.id === actorId),
  }, { get: true });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  return !error && typeof data === 'string' ? data : null;
}
