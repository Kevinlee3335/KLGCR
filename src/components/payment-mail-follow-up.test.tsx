import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PaymentMailFollowUp } from './payment-mail-follow-up';
import type { JoeyFields } from '@/lib/payment-mail/joey-status';
import {incomingMailEvent,signalIncomingMail} from '@/lib/incoming-mail-events';
import styles from './monitoring-follow-up.module.css';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const pending = {
  id: 'payment-1', suggested_company_name: 'Example Tenant Sdn Bhd', suggested_amount: 250,
  received_at: '2026-11-01T03:00:00Z', status: 'pending_verification',
};
const response = (items: (typeof pending & JoeyFields)[]) => new Response(JSON.stringify({ items, total: items.length }));

it('hides an empty reminder and shows newly received payments on the next refresh, including unresolved older dates', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockResolvedValueOnce(response([])).mockResolvedValueOnce(response([pending]));
  vi.stubGlobal('fetch', fetcher);
  render(<PaymentMailFollowUp />);
  await act(async () => {});
  expect(screen.queryByRole('region', { name: 'Payment Verification' })).not.toBeInTheDocument();
  await act(async () => { vi.advanceTimersByTime(30_000); });
  expect(screen.getByRole('region', { name: 'Payment Verification' })).toBeInTheDocument();
  expect(screen.getByText('Example Tenant Sdn Bhd')).toBeInTheDocument();
  expect(screen.getByText(/Suggested.*250.00/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Verify/ })).toHaveAttribute('href', '/admin/payment-verification?id=payment-1');
  expect(fetcher.mock.calls[0][0]).toBe('/api/payment-mail?status=pending&limit=10');
});

it('retains pending rows and reports a refresh failure instead of showing an empty queue', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response([pending])).mockRejectedValueOnce(new Error('Offline')));
  render(<PaymentMailFollowUp />);
  await act(async () => {});
  await act(async () => { vi.advanceTimersByTime(30_000); });
  expect(screen.getByText('Example Tenant Sdn Bhd')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Payment reminders could not refresh');
});

it('shows an OCR-failed incoming payment on notification without waiting for its polling timer', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockResolvedValueOnce(response([])).mockResolvedValueOnce(response([{...pending,status:'needs_review'}]));
  vi.stubGlobal('fetch',fetcher);
  render(<PaymentMailFollowUp/>);
  await act(async()=>{});
  await act(async()=>{window.dispatchEvent(new Event(incomingMailEvent));vi.advanceTimersByTime(500);});
  expect(screen.getByText('Example Tenant Sdn Bhd')).toBeInTheDocument();
  expect(screen.getByText(/Needs review/)).toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('rechecks after a mail event arrives during an older in-flight queue read', async () => {
  vi.useFakeTimers();
  let finish!: (value: Response) => void;
  const stale = new Promise<Response>(resolve => {finish=resolve;});
  const fetcher=vi.fn().mockReturnValueOnce(stale).mockResolvedValueOnce(response([pending]));
  vi.stubGlobal('fetch',fetcher);render(<PaymentMailFollowUp/>);
  await act(async()=>{window.dispatchEvent(new Event(incomingMailEvent));vi.advanceTimersByTime(500);finish(response([]));});
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Example Tenant Sdn Bhd')).toBeInTheDocument();
});

it('ignores supplier mail while coalescing payment email bursts',async()=>{
 vi.useFakeTimers();const fetcher=vi.fn().mockResolvedValueOnce(response([])).mockResolvedValueOnce(response([pending]));
 vi.stubGlobal('fetch',fetcher);render(<PaymentMailFollowUp/>);await act(async()=>{});
 await act(async()=>{signalIncomingMail('/documents/suppliers/company/emails/id');vi.advanceTimersByTime(500);});
 expect(fetcher).toHaveBeenCalledTimes(1);
 await act(async()=>{signalIncomingMail('/admin/payment-verification?id=1');signalIncomingMail('/admin/payment-verification?id=2');vi.advanceTimersByTime(500);});
 expect(fetcher).toHaveBeenCalledTimes(2);expect(screen.getByText('Example Tenant Sdn Bhd')).toBeInTheDocument();
});

it('displays Joey bank confirmation in the Dashboard status column without treating acknowledgement as bank confirmation',async()=>{
 vi.useFakeTimers();
 vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(response([{...pending,joey_enabled:true,joey_forward_state:'sent',joey_bank_state:'not_received'}])));
 render(<PaymentMailFollowUp/>);
 await act(async()=>{});
 expect(screen.getByText('Payment Not Received')).toBeInTheDocument();
 expect(screen.getByRole('link',{name:/Open/})).toHaveAttribute('href','/admin/payment-verification?id=payment-1');
});

it('automatically refreshes blue, green and red Joey status badges on the Dashboard using only GET reads',async()=>{
 vi.useFakeTimers();
 const sent={...pending,joey_enabled:true,joey_forward_state:'sent'};
 const fetcher=vi.fn().mockResolvedValueOnce(response([{...sent,joey_bank_state:'awaiting'}])).mockResolvedValueOnce(response([{...sent,joey_bank_state:'received'}])).mockResolvedValueOnce(response([{...sent,joey_bank_state:'not_received'}]));
 vi.stubGlobal('fetch',fetcher);render(<PaymentMailFollowUp/>);await act(async()=>{});
 expect(screen.getByText('Awaiting Joey Confirmation')).toHaveClass(styles.awaitingJoey);
 expect(screen.getByText('Awaiting Joey Confirmation')).not.toHaveClass(styles.today);
 await act(async()=>{vi.advanceTimersByTime(30_000);});
 expect(screen.getByText('Payment Received')).toHaveClass(styles.confirmed);
 await act(async()=>{vi.advanceTimersByTime(30_000);});
 expect(screen.getByText('Payment Not Received')).toHaveClass(styles.overdue);
 expect(fetcher.mock.calls.every(([url,options])=>url==='/api/payment-mail?status=pending&limit=10'&&!options.method)).toBe(true);
});
