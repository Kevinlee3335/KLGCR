import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from './route';
import { documentReviewers } from '@/lib/document-review-status';

const mocks = vi.hoisted(() => ({ profile: vi.fn(), enabled: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getSessionProfile: mocks.profile }));
vi.mock('@/lib/membership', async importActual => ({ ...await importActual<typeof import('@/lib/membership')>(), membershipEnabled: mocks.enabled }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));
const get = (month = '2026-09') => GET(new Request('https://test.local'), { params: Promise.resolve({ month }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-31T15:59:59Z'));
  mocks.profile.mockResolvedValue({ role: 'admin', id: 'admin' });
  mocks.enabled.mockReturnValue(true);
  mocks.rpc.mockResolvedValue({ data: 'fingerprint', error: null });
});

afterEach(() => vi.useRealTimers());

it.each([null, { role: 'viewer' }, { role: 'staff' }])('denies %s before any database access', async actor => {
  mocks.profile.mockResolvedValue(actor);
  expect((await get()).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('rejects disabled membership and invalid months', async () => {
  expect((await get('2026-13')).status).toBe(400);
  mocks.enabled.mockReturnValue(false);
  expect((await get()).status).toBe(404);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it.each([['ordinary-admin', false], [documentReviewers[0].id, true]])('returns only a private fingerprint and scopes reports to reviewers', async (id, includeReport) => {
  mocks.profile.mockResolvedValue({ role: 'admin', id });
  const result = await get();
  expect(result.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await result.json()).toEqual({ version: 'fingerprint', today: '2026-12-31', actorId: id });
  vi.setSystemTime(new Date('2026-12-31T16:00:00Z'));
  expect((await (await get()).json()).today).toBe('2027-01-01');
  expect(mocks.rpc).toHaveBeenCalledWith('membership_payment_list_version', { p_month: '2026-09-01', p_include_report: includeReport }, { get: true });
});

it('returns a retryable response when the database read fails', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: {message:'failed'} });
  expect((await get()).status).toBe(503);
});
