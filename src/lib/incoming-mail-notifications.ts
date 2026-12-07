import {after} from 'next/server';
import {createAdminClient} from './supabase/admin';
import {sendPushNotifications} from './push';

/** A provider acknowledgement is not proof that a handset displayed the alert. */
export async function dispatchIncomingMailPushes(recipientId?: string) {
  const deadline = Date.now() + 30_000;
  const db = createAdminClient();
  let query = db.from('incoming_mail_push_outbox').select('id,recipient_id,title,body,href')
    .is('push_accepted_at', null).is('cancelled_at', null)
    .lte('next_attempt_at', new Date().toISOString()).order('created_at').limit(30);
  if (recipientId) query = query.eq('recipient_id', recipientId);
  const due = await query;
  if (due.error) throw Error('Unable to load incoming email phone alerts');
  for (const event of due.data || []) {
    if (Date.now() >= deadline) break;
    const token = crypto.randomUUID();
    const claim = await db.rpc('claim_incoming_mail_push', {p_id: event.id, p_token: token});
    if (claim.error) throw Error('Unable to claim incoming email phone alert');
    if (!claim.data) continue;
    try {
      await sendPushNotifications({recipientIds: [event.recipient_id], title: event.title,
        body: event.body, href: event.href, strict: true, requireSubscription: true,
        tag: `incoming-mail-${event.id}`});
      const saved = await db.from('incoming_mail_push_outbox').update({
        push_accepted_at: new Date().toISOString(), locked_until: null, last_error: null,
      }).eq('id', event.id).eq('claim_token', token);
      if (saved.error) throw Error('Unable to record incoming email phone acknowledgement');
    } catch {
      const retry = await db.from('incoming_mail_push_outbox').update({locked_until: null,
        next_attempt_at: new Date(Date.now() + 5 * 60_000).toISOString(),
        last_error: 'Phone alert pending. Check device registration or retry.',
      }).eq('id', event.id).eq('claim_token', token);
      if (retry.error) console.error('Unable to release incoming email phone alert lease');
    }
  }
}

export function deferIncomingMailPushes() {
  // Ingestion is already committed. Phone failure must not undo or duplicate it.
  try {
    after(async () => {
      await dispatchIncomingMailPushes().catch(() => console.error('Incoming email phone alerts pending retry'));
    });
  } catch {
    // Outside a request lifecycle the durable cron and device registration retry.
  }
}
