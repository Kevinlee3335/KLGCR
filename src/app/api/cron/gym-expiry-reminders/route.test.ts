// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({db: vi.fn(), deliver: vi.fn(), enabled: vi.fn()}));
vi.mock('@/lib/supabase/admin', () => ({createAdminClient: mocks.db}));
vi.mock('@/lib/gym-expiry-reminder-delivery', () => ({deliverGymExpiryReminders: mocks.deliver}));
vi.mock('@/lib/membership', () => ({membershipEnabled: mocks.enabled, malaysiaDay: () => '2026-12-08'}));
import { GET } from './route';
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('CRON_SECRET', 'cron-secret'); mocks.enabled.mockReturnValue(true);
  mocks.db.mockReturnValue({rpc: vi.fn().mockResolvedValue({data: {queued: 0}, error: null})});
  mocks.deliver.mockResolvedValue({claimed: 0, sent: 0, blocked: 0});
});
afterEach(() => vi.unstubAllEnvs());
it('rejects unauthenticated requests before any database or delivery action', async () => {
  expect((await GET(new Request('https://example.test/api/cron/gym-expiry-reminders'))).status).toBe(401);
  expect(mocks.db).not.toHaveBeenCalled(); expect(mocks.deliver).not.toHaveBeenCalled();
});
it('honors membership enablement without queueing messages', async () => {
  mocks.enabled.mockReturnValue(false);
  expect(await (await GET(new Request('https://example.test/api/cron/gym-expiry-reminders', {headers: {authorization: 'Bearer cron-secret'}}))).json()).toEqual({skipped: true});
  expect(mocks.db).not.toHaveBeenCalled();
});
it('uses the actual database date rather than accepting a caller-supplied future date', async () => {
  const response = await GET(new Request('https://example.test/api/cron/gym-expiry-reminders?date=2027-01-01', {headers: {authorization: 'Bearer cron-secret'}}));
  expect(response.status).toBe(200);
  expect(mocks.db().rpc).toHaveBeenCalledWith('queue_due_gym_expiry_reminders');
  expect(await response.json()).toMatchObject({ok: true, date: '2026-12-08'});
});
it('surfaces a gateway block and leaves the queue available for later recovery', async () => {
  mocks.deliver.mockResolvedValue({claimed: 0, sent: 0, blocked: 3});
  const response = await GET(new Request('https://example.test/api/cron/gym-expiry-reminders', {headers: {authorization: 'Bearer cron-secret'}}));
  expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ok: false, delivery: {blocked: 3}});
});
