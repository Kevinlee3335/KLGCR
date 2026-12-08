import { createHash, randomUUID } from 'node:crypto';
import { createAdminClient } from './supabase/admin';
import { buildEmailContent } from './email-layout';
import { buildGymExpiryReminderEmail } from './gym-expiry-reminder-email';
import { openToken } from './membership-secrets';

const sender = 'klgcr.noreply@gmail.com';
type Db = ReturnType<typeof createAdminClient>;
type Envelope = { to: string; subject: string; text: string; html: string };
type Claim = {
  id: string; member_id: string; stage: 'first' | 'final'; expires_on: string;
  period_start: string; delivery_key: string; full_name: string; email: string;
  token_ciphertext: string; recipient_email?: string | null; subject?: string | null;
  text_body?: string | null; html_body?: string | null; content_sha256?: string | null;
};
type DeliveryIdentity = { delivery_key: string; recipient_email?: string | null; content_sha256?: string | null };

/** Length prefixes count UTF-8 bytes; PostgreSQL and Apps Script independently verify this encoding. */
export function gymExpiryReminderDigest(envelope: Envelope) {
  const input = [envelope.to, envelope.subject, envelope.text, envelope.html]
    .map(value => `${Buffer.byteLength(value, 'utf8')}:${value}`).join('');
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

async function gateway(payload: Record<string, unknown>, timeoutMs = 20_000) {
  const url = process.env.KLGCR_GMAIL_WEB_APP_URL;
  const secret = process.env.KLGCR_GMAIL_WEB_APP_SECRET;
  if (!url || !secret) throw new Error('missing_configuration');
  // Unlike the legacy gateway helper, the envelope here is already branded and
  // frozen. Never wrap it again after calculating its delivery digest.
  const response = await fetch(url, {
    method: 'POST', signal: AbortSignal.timeout(timeoutMs),
    headers: {'Content-Type': 'text/plain;charset=utf-8'},
    body: JSON.stringify({...payload, secret}),
  });
  if (!response.ok) throw new Error('gateway_http_error');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('invalid_gateway_response');
  return result as Record<string, unknown>;
}

export async function gymExpiryReminderConnection() {
  try {
    const result = await gateway({action: 'gym-expiry-reminder-capabilities'}, 10_000);
    const capabilities = result.capabilities;
    const ready = result.ok === true && result.sender === sender && result.version === 1
      && Array.isArray(capabilities)
      && ['gymExpiryReminder', 'idempotency', 'renewalQr'].every(value => capabilities.includes(value));
    return ready
      ? {ready: true, code: 'connected', sender}
      : {ready: false, code: 'gateway_not_ready', error: 'The existing Gmail gateway has not confirmed expiry reminder support.'};
  } catch {
    return {ready: false, code: 'gateway_unavailable', error: 'Unable to verify the expiry reminder mail connection.'};
  }
}

function frozenEnvelope(row: Claim): Envelope | null {
  if (!row.recipient_email || !row.subject || !row.text_body || !row.html_body || !row.content_sha256) return null;
  const envelope = {to: row.recipient_email, subject: row.subject, text: row.text_body, html: row.html_body};
  if (gymExpiryReminderDigest(envelope) !== row.content_sha256) throw new Error('Stored reminder content needs review.');
  return envelope;
}

function matchesIdentity(receipt: Record<string, unknown>, identity: DeliveryIdentity) {
  return receipt.key === identity.delivery_key && receipt.sender === sender
    && receipt.to === identity.recipient_email && receipt.sha256 === identity.content_sha256;
}

function confirmsSent(receipt: Record<string, unknown>, identity: DeliveryIdentity) {
  return receipt.ok === true && receipt.status === 'sent' && matchesIdentity(receipt, identity)
    && typeof receipt.sentAt === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(receipt.sentAt)
    && Number.isFinite(Date.parse(receipt.sentAt));
}

function confirmsNoSend(receipt: Record<string, unknown>, identity: DeliveryIdentity) {
  return receipt.ok === false && receipt.noSend === true && matchesIdentity(receipt, identity)
    && ((receipt.status === 'busy' && receipt.code === 'gateway_busy')
      || (receipt.status === 'rejected' && receipt.code === 'quota_exceeded'));
}

export async function deliverGymExpiryReminders(db: Db = createAdminClient()) {
  const summary = {claimed: 0, sent: 0, skipped: 0, pending: 0, uncertain: 0, blocked: 0, checked: 0, reconciled: 0};
  const [queued, uncertain] = await Promise.all([
    db.from('gym_expiry_reminders').select('id').eq('status', 'pending').order('due_on').order('id').limit(40),
    db.from('gym_expiry_reminders').select('id,delivery_key,recipient_email,content_sha256')
      .eq('status', 'uncertain').order('updated_at').order('id').limit(10),
  ]);
  if (queued.error || uncertain.error) throw new Error('Unable to read expiry reminder queue.');
  if (!queued.data?.length && !uncertain.data?.length) return summary;
  const connection = await gymExpiryReminderConnection();
  if (!connection.ready) return {...summary, blocked: (queued.data?.length ?? 0) + (uncertain.data?.length ?? 0)};
  const deadline = Date.now() + 140_000;
  for (const queuedRow of queued.data ?? []) {
    if (Date.now() >= deadline) break;
    const lease = randomUUID();
    const claimed = await db.rpc('claim_gym_expiry_reminder', {p_id: queuedRow.id, p_claim: lease});
    if (claimed.error) throw new Error('Unable to claim expiry reminder.');
    if (!claimed.data) { summary.skipped++; continue; }
    const row = claimed.data as Claim;
    summary.claimed++;
    let started = false;
    let status: 'pending' | 'sent' | 'uncertain' = 'pending';
    let error: string | null = null;
    let receipt: Record<string, unknown> = {};
    try {
      if (row.delivery_key !== `gym_expiry_${row.id}`) throw new Error('Invalid reminder delivery key.');
      let envelope = frozenEnvelope(row);
      if (!envelope) {
        const token = row.stage === 'first' ? await openToken(row.token_ciphertext) : '';
        const message = buildGymExpiryReminderEmail({stage: row.stage, fullName: row.full_name,
          expiresOn: row.expires_on, periodStart: row.period_start, renewalToken: token});
        envelope = {to: row.email, subject: message.subject, ...buildEmailContent(message)};
        const prepared = await db.rpc('prepare_gym_expiry_reminder', {
          p_id: row.id, p_claim: lease, p_recipient: envelope.to, p_subject: envelope.subject,
          p_text: envelope.text, p_html: envelope.html, p_sha256: gymExpiryReminderDigest(envelope),
        });
        if (prepared.error) throw new Error('Unable to preserve expiry reminder content.');
        if (!prepared.data) { summary.skipped++; continue; }
      }
      const digest = gymExpiryReminderDigest(envelope);
      const start = await db.rpc('start_gym_expiry_reminder_send', {p_id: row.id, p_claim: lease});
      if (start.error) throw new Error('Unable to recheck expiry reminder eligibility.');
      if (!start.data) { summary.skipped++; continue; }
      // From this point onward even a timeout may have sent mail. Never put an
      // interrupted attempt back into a sendable state or create a new key.
      started = true;
      receipt = await gateway({action: 'gym-expiry-reminder-send', from: sender,
        key: row.delivery_key, ...envelope, sha256: digest});
      const identity = {delivery_key: row.delivery_key, recipient_email: envelope.to, content_sha256: digest};
      if (confirmsSent(receipt, identity)) {
        status = 'sent';
      } else if (confirmsNoSend(receipt, identity)) {
        status = 'pending';
        error = receipt.code === 'quota_exceeded'
          ? 'Gmail quota is temporarily unavailable. The gateway confirmed no send; the reminder remains queued.'
          : 'The mail gateway is busy. The gateway confirmed no send; the reminder remains queued.';
      } else {
        status = 'uncertain';
        error = 'Delivery needs review. Check the existing Gmail delivery key and Sent before any resend.';
      }
    } catch {
      status = started ? 'uncertain' : 'pending';
      error = started
        ? 'Delivery confirmation was interrupted. Check Gmail before any resend.'
        : 'Unable to prepare the reminder. No send was started; it remains queued.';
    }
    const finished = await db.rpc('finish_gym_expiry_reminder', {
      p_id: row.id, p_claim: lease, p_status: status, p_error: error, p_delivery: receipt,
    });
    if (finished.error || !finished.data) throw new Error('Expiry reminder status needs review before retry.');
    summary[status]++;
  }

  // Reconcile old interrupted sends only through the gateway's read-only
  // journal lookup. Missing, started, mismatched or unavailable results never
  // become sendable again, and this path never invokes a send action.
  for (const row of uncertain.data ?? []) {
    if (Date.now() >= deadline) break;
    if (row.delivery_key !== `gym_expiry_${row.id}` || !row.recipient_email
      || typeof row.content_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(row.content_sha256)) continue;
    summary.checked++;
    try {
      const receipt = await gateway({action: 'gym-expiry-reminder-status', from: sender,
        key: row.delivery_key, to: row.recipient_email, sha256: row.content_sha256}, 10_000);
      if (!confirmsSent(receipt, row)) continue;
      const resolved = await db.rpc('resolve_gym_expiry_reminder_sent', {p_id: row.id, p_delivery: receipt});
      if (!resolved.error && resolved.data === true) summary.reconciled++;
    } catch {
      // Retain the original uncertain attempt and its private frozen envelope.
    }
  }
  return summary;
}
