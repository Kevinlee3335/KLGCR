import { NextResponse } from 'next/server';
import { syncUnifiWebmail } from '@/lib/unifi-webmail';
import {createAdminClient} from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
export const preferredRegion = 'sin1';

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const db = createAdminClient();
  const id = crypto.randomUUID();
  try {
    const claim = await db.rpc('claim_unifi_scheduled_mail_check', {p_id: id});
    if (claim.error) throw Error('Unable to claim scheduled mailbox check');
    if (!claim.data) return NextResponse.json({status: 'already_running'}, {status: 202});
    const result = await syncUnifiWebmail();
    const state = result.status === 'not_connected' ? 'not_connected'
      : result.needsReview || result.receiptErrors || result.receiptRemaining ? 'needs_review' : 'completed';
    const saved = await db.from('unifi_scheduled_mail_checks').update({state,
      finished_at: new Date().toISOString(), imported: result.imported, needs_review: result.needsReview,
      receipts_imported: result.receiptImported, receipt_errors: result.receiptErrors,
      receipt_remaining: result.receiptRemaining,
      last_error: state === 'completed' ? null : state === 'not_connected' ? 'Mailbox is not connected'
        : 'Mailbox checked; some emails need review or further processing',
    }).eq('id', id).eq('state', 'running');
    if (saved.error) throw Error('Unable to record scheduled mailbox outcome');
    return NextResponse.json(result);
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    await db.from('unifi_scheduled_mail_checks').update({state: 'failed',finished_at: new Date().toISOString(),
      provider_code: /^[A-Z][A-Z0-9_]{0,48}$/.test(code) ? code : null,
      last_error: 'Scheduled mailbox check failed; inspect connection status',
    }).eq('id', id).eq('state', 'running').then(() => {}, () => {});
    console.error('TM Unifi Webmail sync could not finish.');
    return NextResponse.json({ error: 'Unable to check TM Unifi Webmail.' }, { status: 503 });
  }
}
