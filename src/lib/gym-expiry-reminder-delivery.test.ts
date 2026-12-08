// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({db: vi.fn(), open: vi.fn()}));
vi.mock('./supabase/admin', () => ({createAdminClient: mocks.db}));
vi.mock('./membership-secrets', () => ({openToken: mocks.open}));
import { deliverGymExpiryReminders, gymExpiryReminderConnection, gymExpiryReminderDigest } from './gym-expiry-reminder-delivery';

const id = '00000000-0000-4000-8000-000000000001';
const sender = 'klgcr.noreply@gmail.com';
const claim = {id, member_id: 'member', stage: 'first', expires_on: '2026-11-30',
  period_start: '2026-12-01', delivery_key: `gym_expiry_${id}`, full_name: 'Test Member',
  email: 'member@example.test', token_ciphertext: 'private-ciphertext'};

function database(options: {claim?: unknown; prepare?: boolean; start?: boolean; prepareError?: boolean; empty?: boolean;
  uncertain?: Record<string, unknown>[]; resolve?: boolean; resolveError?: boolean} = {}) {
  const rpc = vi.fn(async (name: string, _parameters?: Record<string, unknown>) => {
    void _parameters;
    if (name === 'claim_gym_expiry_reminder') return {data: Object.hasOwn(options, 'claim') ? options.claim : claim, error: null};
    if (name === 'prepare_gym_expiry_reminder') return {data: options.prepare !== false, error: options.prepareError ? {message: 'database error'} : null};
    if (name === 'start_gym_expiry_reminder_send') return {data: options.start !== false, error: null};
    if (name === 'resolve_gym_expiry_reminder_sent') return {data: options.resolve !== false, error: options.resolveError ? {message: 'database error'} : null};
    return {data: true, error: null};
  });
  const db = {from: vi.fn(() => {
    let status = 'pending';
    const query: Record<string, unknown> = {};
    for (const method of ['select', 'order', 'limit']) query[method] = vi.fn(() => query);
    query.eq = vi.fn((column: string, value: string) => { if (column === 'status') status = value; return query; });
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({
      data: status === 'uncertain' ? options.uncertain ?? [] : options.empty ? [] : [{id}], error: null,
    }).then(resolve);
    return query;
  }), rpc};
  mocks.db.mockReturnValue(db);
  return db;
}

function gateway(options: {wrongSender?: boolean; timeout?: boolean; mismatchedReceipt?: boolean;
  journal?: Record<string, unknown>; noSend?: {status: string; code: string}; receiptChanges?: Record<string, unknown>} = {}) {
  const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    if (body.action === 'gym-expiry-reminder-capabilities') return Response.json({ok: true, version: 1,
      sender: options.wrongSender ? 'other@example.test' : sender,
      capabilities: ['gymExpiryReminder', 'idempotency', 'renewalQr']});
    if (options.timeout) throw new Error('timeout containing an unsafe provider URL');
    if (body.action === 'gym-expiry-reminder-status') {
      expect(Object.keys(body).sort()).toEqual(['action', 'from', 'key', 'secret', 'sha256', 'to']);
      return Response.json(options.journal ?? {ok: true, status: 'missing', key: body.key, sender, to: body.to, sha256: body.sha256});
    }
    expect(body.action).toBe('gym-expiry-reminder-send');
    expect(body.sha256).toBe(gymExpiryReminderDigest(body));
    expect(body).not.toHaveProperty('pdfBase64');
    expect(body).not.toHaveProperty('attachments');
    if (options.noSend) return Response.json({ok: false, ...options.noSend, noSend: true,
      key: body.key, sender, to: body.to, sha256: body.sha256, ...options.receiptChanges});
    return Response.json({ok: true, status: 'sent', key: body.key, sender,
      to: options.mismatchedReceipt ? 'wrong@example.test' : body.to, sha256: body.sha256,
      sentAt: '2026-12-01T01:00:00Z', ...options.receiptChanges});
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('KLGCR_GMAIL_WEB_APP_URL', 'https://gateway.example.test/exec');
  vi.stubEnv('KLGCR_GMAIL_WEB_APP_SECRET', 'test-secret');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://klgcr-maintenance-system.vercel.app');
  vi.stubEnv('VERCEL_ENV', 'production');
  mocks.open.mockResolvedValue('a'.repeat(64));
});
afterEach(() => {vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks();});

describe('Gym expiry reminder delivery', () => {
  it('freezes a branded personal renewal message before the final eligibility check and confirmed send', async () => {
    const db = database(); const fetcher = gateway();
    expect(await deliverGymExpiryReminders()).toMatchObject({claimed: 1, sent: 1, uncertain: 0});
    expect(db.rpc.mock.calls.map(call => call[0])).toEqual(['claim_gym_expiry_reminder', 'prepare_gym_expiry_reminder', 'start_gym_expiry_reminder_send', 'finish_gym_expiry_reminder']);
    const send = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
    expect(send.html).toContain('K HOTEL SDN BHD');
    expect(send.html).toContain(`/membership/manage/${'a'.repeat(64)}`);
    expect(send.html).toContain(`/api/membership/renewal-qr/${'a'.repeat(64)}`);
    expect(send.text.match(/Your reply will go directly/g)).toHaveLength(1);
    expect(db.rpc.mock.calls.at(-1)?.[1]).toMatchObject({p_status: 'sent', p_delivery: {to: claim.email, key: claim.delivery_key, sender}});
  });
  it('does not contact a gateway when there is no eligible queue', async () => {
    database({empty: true}); const fetcher = gateway();
    expect(await deliverGymExpiryReminders()).toMatchObject({claimed: 0, sent: 0});
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('blocks before claiming when the existing gateway cannot confirm the required sender', async () => {
    const db = database(); gateway({wrongSender: true});
    expect(await deliverGymExpiryReminders()).toMatchObject({blocked: 1, claimed: 0});
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it('retains a timeout as uncertain and never releases it for another automatic send', async () => {
    const db = database(); gateway({timeout: true});
    expect(await deliverGymExpiryReminders()).toMatchObject({uncertain: 1, pending: 0});
    const finish = db.rpc.mock.calls.at(-1)?.[1] as {p_status: string; p_error: string};
    expect(finish.p_status).toBe('uncertain');
    expect(finish.p_error).not.toContain('unsafe');
  });
  it('requires a matching recipient, key, hash and sender receipt before recording sent', async () => {
    const db = database(); gateway({mismatchedReceipt: true});
    expect(await deliverGymExpiryReminders()).toMatchObject({sent: 0, uncertain: 1});
    expect(db.rpc.mock.calls.at(-1)?.[1]).toMatchObject({p_status: 'uncertain'});
  });
  it.each([{status: 'busy', code: 'gateway_busy'}, {status: 'rejected', code: 'quota_exceeded'}])('retries only an explicit matching no-send receipt: %o', async noSend => {
    const db = database(); gateway({noSend});
    expect(await deliverGymExpiryReminders()).toMatchObject({pending: 1, sent: 0, uncertain: 0});
    expect(db.rpc.mock.calls.at(-1)?.[1]).toMatchObject({p_status: 'pending', p_delivery: {
      ok: false, noSend: true, ...noSend, key: claim.delivery_key, sender, to: claim.email,
    }});
  });
  it.each([
    {noSend: false}, {ok: true}, {key: 'gym_expiry_other'}, {sender: 'other@example.test'},
    {to: 'other@example.test'}, {sha256: 'f'.repeat(64)}, {status: 'missing'}, {code: 'quota_exceeded'},
  ])('keeps an incomplete or mismatched no-send claim uncertain: %j', async receiptChanges => {
    const db = database(); gateway({noSend: {status: 'busy', code: 'gateway_busy'}, receiptChanges});
    expect(await deliverGymExpiryReminders()).toMatchObject({pending: 0, sent: 0, uncertain: 1});
    expect(db.rpc.mock.calls.at(-1)?.[1]).toMatchObject({p_status: 'uncertain'});
  });
  it.each([{prepare: false}, {start: false}])('does not send after an eligibility change: %o', async options => {
    const db = database(options); const fetcher = gateway();
    expect(await deliverGymExpiryReminders()).toMatchObject({sent: 0, skipped: 1});
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(db.rpc.mock.calls.some(call => call[0] === 'finish_gym_expiry_reminder')).toBe(false);
  });
  it('keeps a pre-send preparation fault retryable without contacting the send action', async () => {
    const db = database({prepareError: true}); const fetcher = gateway();
    expect(await deliverGymExpiryReminders()).toMatchObject({pending: 1, uncertain: 0});
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(db.rpc.mock.calls.at(-1)?.[1]).toMatchObject({p_status: 'pending'});
  });
  it('reuses an already frozen envelope rather than regenerating its private URL or content', async () => {
    const envelope = {to: claim.email, subject: 'Stored subject', text: 'Stored text', html: '<p>Stored body</p>'};
    const db = database({claim: {...claim, recipient_email: envelope.to, subject: envelope.subject,
      text_body: envelope.text, html_body: envelope.html, content_sha256: gymExpiryReminderDigest(envelope)}});
    const fetcher = gateway();
    expect(await deliverGymExpiryReminders()).toMatchObject({sent: 1});
    expect(mocks.open).not.toHaveBeenCalled();
    expect(db.rpc.mock.calls.some(call => call[0] === 'prepare_gym_expiry_reminder')).toBe(false);
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toMatchObject(envelope);
  });
  it('refuses a changed frozen digest without sending', async () => {
    const db = database({claim: {...claim, recipient_email: claim.email, subject: 'Stored subject', text_body: 'text', html_body: '<p>text</p>', content_sha256: '0'.repeat(64)}});
    const fetcher = gateway();
    expect(await deliverGymExpiryReminders()).toMatchObject({pending: 1, sent: 0});
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(db.rpc.mock.calls.at(-1)?.[1]).toMatchObject({p_status: 'pending'});
  });
  it('reports a read-only connection check without invoking any send action', async () => {
    const fetcher = gateway();
    expect(await gymExpiryReminderConnection()).toEqual({ready: true, code: 'connected', sender});
    expect(fetcher).toHaveBeenCalledOnce();
  });

  function uncertainFixture() {
    const envelope = {to: claim.email, subject: 'Original saved subject', text: 'Original text', html: '<p>Original body</p>'};
    const sha256 = gymExpiryReminderDigest(envelope);
    const row = {id, delivery_key: claim.delivery_key, recipient_email: envelope.to, content_sha256: sha256};
    const proof = {ok: true, status: 'sent', key: claim.delivery_key, sender, to: envelope.to, sha256, sentAt: '2026-12-01T01:00:00Z'};
    return {row, proof};
  }

  it('reconciles a prior uncertain send through read-only gateway proof without any new send attempt', async () => {
    const {row, proof} = uncertainFixture();
    const db = database({empty: true, uncertain: [row]}); const fetcher = gateway({journal: proof});
    expect(await deliverGymExpiryReminders()).toMatchObject({claimed: 0, sent: 0, checked: 1, reconciled: 1});
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith('resolve_gym_expiry_reminder_sent', {p_id: id, p_delivery: proof});
    expect(fetcher.mock.calls.map(call => JSON.parse(String(call[1]?.body)).action)).toEqual([
      'gym-expiry-reminder-capabilities', 'gym-expiry-reminder-status',
    ]);
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it.each([
    {status: 'missing'}, {status: 'uncertain'}, {status: 'busy', noSend: true, code: 'gateway_busy'},
    {ok: false}, {key: 'wrong'}, {sender: 'other@example.test'}, {to: 'other@example.test'},
    {sha256: 'f'.repeat(64)}, {sentAt: 'not-a-date'}, {sentAt: 'December 1, 2026'},
  ])('does not resolve or resend an uncertain row from an incomplete gateway journal: %j', async changes => {
    const {row, proof} = uncertainFixture();
    const db = database({empty: true, uncertain: [row]}); const fetcher = gateway({journal: {...proof, ...changes}});
    expect(await deliverGymExpiryReminders()).toMatchObject({claimed: 0, sent: 0, checked: 1, reconciled: 0});
    expect(db.rpc).not.toHaveBeenCalled();
    expect(fetcher.mock.calls.every(call => JSON.parse(String(call[1]?.body)).action !== 'gym-expiry-reminder-send')).toBe(true);
  });

  it('retains uncertain delivery after a status timeout or failed database reconciliation', async () => {
    const {row, proof} = uncertainFixture();
    let db = database({empty: true, uncertain: [row]}); gateway({timeout: true});
    expect(await deliverGymExpiryReminders()).toMatchObject({checked: 1, reconciled: 0, claimed: 0});
    expect(db.rpc).not.toHaveBeenCalled();
    db = database({empty: true, uncertain: [row], resolveError: true}); gateway({journal: proof});
    expect(await deliverGymExpiryReminders()).toMatchObject({checked: 1, reconciled: 0, claimed: 0});
    expect(db.rpc).toHaveBeenCalledOnce();
  });

  it('does not look up an uncertain row with a changed key or missing frozen recipient/hash', async () => {
    const {row} = uncertainFixture();
    const db = database({empty: true, uncertain: [{...row, delivery_key: 'changed'}, {...row, recipient_email: null}, {...row, content_sha256: 'invalid'}]});
    const fetcher = gateway();
    expect(await deliverGymExpiryReminders()).toMatchObject({checked: 0, reconciled: 0, claimed: 0});
    expect(fetcher).toHaveBeenCalledOnce(); expect(db.rpc).not.toHaveBeenCalled();
  });

  it('keeps gateway status checks within the same bounded run budget', async () => {
    const {row} = uncertainFixture();
    const db = database({empty: true, uncertain: [row]}); const fetcher = gateway();
    vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(141_000);
    expect(await deliverGymExpiryReminders()).toMatchObject({checked: 0, reconciled: 0});
    expect(fetcher).toHaveBeenCalledOnce(); expect(db.rpc).not.toHaveBeenCalled();
  });
});
