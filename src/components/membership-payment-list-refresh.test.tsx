import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MembershipPaymentListRefresh } from './membership-payment-list-refresh';

const { router, request } = vi.hoisted(() => ({ router: { refresh: vi.fn() }, request: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const initial = { month: '2026-11', today: '2026-12-31', actorId: 'admin', initialVersion: 'first' };
const tick = (milliseconds = 15_000) => act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); });
let visible: DocumentVisibilityState;
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.stubGlobal('fetch', request);
  visible = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible);
  request.mockImplementation(async () => Response.json({ today: '2026-12-31', actorId: 'admin', version: 'first' }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('checks only the selected historical month, skips unchanged cycles, and stops after navigation', async () => {
  const view = render(<MembershipPaymentListRefresh {...initial}/>);
  await tick(60_000);
  expect(request).toHaveBeenCalledTimes(4);
  expect(request).toHaveBeenCalledWith('/api/membership/payment-list/2026-11/version', expect.objectContaining({ cache: 'no-store' }));
  expect(router.refresh).not.toHaveBeenCalled();
  request.mockImplementation(async () => Response.json({ today: '2026-12-31', actorId: 'admin', version: 'corrected' }));
  await tick();
  expect(router.refresh).toHaveBeenCalledTimes(1);
  view.rerender(<MembershipPaymentListRefresh {...initial} initialVersion="corrected"/>);
  await tick();
  expect(router.refresh).toHaveBeenCalledTimes(1);
  view.unmount();
  request.mockClear();
  await tick(60_000);
  expect(request).not.toHaveBeenCalled();
});

it('waits for unsaved receipt edits, skips hidden tabs and recovers on reconnect after a failed request', async () => {
  const view = render(<><form data-unsaved-receipt/><MembershipPaymentListRefresh {...initial}/></>);
  visible = 'hidden';
  await tick();
  expect(request).not.toHaveBeenCalled();
  visible = 'visible';
  request.mockRejectedValueOnce(new Error('offline')).mockImplementation(async () => Response.json({ today: '2026-12-31', actorId: 'admin', version: 'changed' }));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
  expect(request).toHaveBeenCalledTimes(1);
  await tick(1100);
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(request).toHaveBeenCalledTimes(2);
  expect(router.refresh).not.toHaveBeenCalled();
  view.container.querySelector('form')!.removeAttribute('data-unsaved-receipt');
  await tick();
  expect(router.refresh).toHaveBeenCalledOnce();
});

it('retries a failed page section even when the underlying data is unchanged', async () => {
  render(<><span data-payment-list-retry/><MembershipPaymentListRefresh {...initial}/></>);
  await tick();
  expect(router.refresh).toHaveBeenCalledOnce();
});

it.each(['2026-12', '2026-09'])('refreshes the displayed month and month tabs after Malaysia midnight for %s', async month => {
  vi.setSystemTime(new Date('2026-12-31T15:59:30Z'));
  request.mockImplementation(async () => Response.json({
    version: 'first',
    actorId: 'admin', today: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0,10),
  }));
  render(<MembershipPaymentListRefresh {...initial} month={month}/>);
  await tick();
  expect(router.refresh).not.toHaveBeenCalled();
  await tick();
  expect(router.refresh).toHaveBeenCalledOnce();
});

it('backs off to a clean-page refresh at most once per minute while the version service remains unavailable', async () => {
  const view = render(<div className="payment-list-compact"><dialog open/><MembershipPaymentListRefresh {...initial}/></div>);
  request.mockImplementation(async () => new Response(null, { status: 503 }));
  await tick(75_000);
  expect(router.refresh).not.toHaveBeenCalled();
  view.container.querySelector('dialog')!.removeAttribute('open');
  await tick(60_000);
  expect(router.refresh).toHaveBeenCalledOnce();
  await tick();
  expect(router.refresh).toHaveBeenCalledTimes(2);
  request.mockImplementation(async () => Response.json({ today: '2026-12-31', actorId: 'admin', version: 'first' }));
  await tick(90_000);
  expect(router.refresh).toHaveBeenCalledTimes(2);
});

it('reloads the account-keyed shell if another tab switches admins, including when the previous account has an unsaved receipt', async () => {
  render(<><form data-unsaved-receipt/><MembershipPaymentListRefresh {...initial}/></>);
  request.mockImplementation(async () => Response.json({ today: initial.today, actorId: 'another-admin', version: initial.initialVersion }));
  await tick();
  expect(router.refresh).toHaveBeenCalledOnce();
});
