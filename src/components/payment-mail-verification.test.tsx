import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PaymentMailDetail, PaymentMailItem } from '@/lib/payment-mail/types';
import type { OfficialReceipt } from '@/lib/official-receipt';
import { PaymentMailVerification, type PaymentInboxSnapshot } from './payment-mail-verification';

vi.mock('./payment-mail-connection', () => ({ PaymentMailConnection: () => null }));
const acknowledgements = vi.hoisted(() => vi.fn());
vi.mock('@/components/acknowledge-incoming-email', () => ({
  AcknowledgeIncomingEmail: ({sourceKind,sourceId}:{sourceKind:string;sourceId:string}) =>
    <button type="button" onClick={() => acknowledgements(sourceKind,sourceId)}>Acknowledge</button>,
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const item: PaymentMailItem = {
  id: '11111111-1111-4111-8111-111111111111', mailbox: 'klgresidenceenquiry@gmail.com',
  gmail_message_id: 'gmail-1', gmail_thread_id: null, sender_email: 'remittance@untrusted.example', sender_name: 'Payment sender',
  subject: 'Payment for October invoices', body_text: 'Attached is our payment slip.', received_at: '2026-10-30T02:00:00Z',
  status: 'needs_review', suggested_company_key: 'accounts@tenant.example', suggested_company_name: 'Example Tenant Sdn Bhd',
  suggested_amount: 150, suggested_paid_on: '2026-10-30', suggested_reference: 'BANK-123', suggested_invoice_numbers: [],
  review_reasons: ['Confirm the company and bank amount.'], extraction_status: 'needs_review', extraction_details: {},
  attachment_count: 1, ingestion_completed_at: '2026-10-30T02:01:00Z', duplicate_of: null, receipt_id: null,
  verified_by: null, verified_at: null, rejected_by: null, rejected_at: null, rejection_reason: null,
  verification_details: {}, created_at: '2026-10-30T02:00:00Z', updated_at: '2026-10-30T02:00:00Z',
  attachments: [{ id: '33333333-3333-4333-8333-333333333333', message_id: '11111111-1111-4111-8111-111111111111', gmail_part_id: 'part-1', filename: 'payment.pdf', mime_type: 'application/pdf', size_bytes: 1234, content_hash: 'hash', storage_path: 'mail/proof.pdf', status: 'ready', created_at: '2026-10-30T02:01:00Z' }],
};

const detail: PaymentMailDetail = {
  item,
  companies: [{ key: 'accounts@tenant.example', email: 'accounts@tenant.example', name: 'Example Tenant Sdn Bhd', accounts: [{ kind: 'rental', account_key: '1', account_name: 'Example Tenant Sdn Bhd' }, { kind: 'utility', account_key: 'tenant', account_name: 'Example Tenant Sdn Bhd' }] }],
  invoiceOptions: [
    { run_id: '44444444-4444-4444-8444-444444444444', line_index: 0, kind: 'rental', period: '2026-09', issue_date: '2026-09-01', created_at: '2026-09-01', account_key: '1', account_name: 'Example Tenant Sdn Bhd', bill_no: 'RENT-SEP', amount: 120, description: 'September rent', approved_at: '2026-09-01', approved_by: 'James', paid: 20, balance: 100 },
    { run_id: '55555555-5555-4555-8555-555555555555', line_index: 1, kind: 'utility', period: '2026-10', issue_date: '2026-10-01', created_at: '2026-10-01', account_key: 'tenant', account_name: 'Example Tenant Sdn Bhd', bill_no: 'UTIL-OCT', amount: 80, description: 'October utilities', approved_at: '2026-10-01', approved_by: 'James', paid: 0, balance: 80 },
  ],
  receipt: null,
};

const receipt: OfficialReceipt = { id: '66666666-6666-4666-8666-666666666666', receipt_no: 'KLGCR/260123', kind: 'rental', paid_on: '2026-10-30', payer: 'Example Tenant Sdn Bhd', email: 'accounts@tenant.example', amount: 150, description: 'Rental Sep and Utilities Oct', bank_reference: 'BANK-123', proof_path: 'mail/proof.pdf', emailed_at: '2026-11-10T04:00:00Z', email_error: null };

function mockApi(selectedDetail = detail) {
  let verified = false;
  const actions: Record<string, unknown>[] = [];
  const fetcher = vi.fn(async (url: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      const body = JSON.parse(String(options.body)); actions.push(body); verified = true;
      return new Response(JSON.stringify({ ok: true, item: { ...selectedDetail.item, status: 'verified', verified_at: '2026-11-10T04:00:00Z' }, receipt, mail: 'sent' }));
    }
    if (url.startsWith('/api/payment-mail/receipts?')) {
      return new Response(JSON.stringify({ items: [{ ...receipt, verifier_name: 'Example Admin' }], total: 1 }));
    }
    if (url.includes('?id=')) return new Response(JSON.stringify(selectedDetail));
    return new Response(JSON.stringify({ items: verified ? [] : [selectedDetail.item], total: verified ? 0 : 1 }));
  });
  vi.stubGlobal('fetch', fetcher);
  return { actions, fetcher };
}

async function preparePayment() {
  render(<PaymentMailVerification initialId={item.id} />);
  await screen.findByRole('heading', { name: 'Confirm bank payment & invoices' });
  expect(screen.getByRole('region', { name: 'Selected payment email' })).toHaveFocus();
  const amount = screen.getByRole('spinbutton', { name: 'Actual amount received (RM)' });
  expect(amount).toHaveValue(null);
  fireEvent.change(amount, { target: { value: '150.00' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Select.*Rental.*RENT-SEP/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Select.*Utilities.*UTIL-OCT/ }));
}

it('requires explicit bank and company confirmation, supports cross-month partial allocation, and preserves review inputs during inbox refresh', async () => {
  const { fetcher } = mockApi();
  await preparePayment();
  expect(screen.getByRole('spinbutton', { name: 'Allocation for RENT-SEP' })).toHaveValue(100);
  expect(screen.getByRole('spinbutton', { name: 'Allocation for UTIL-OCT' })).toHaveValue(50);
  const verify = screen.getByRole('button', { name: 'Verify & Email Receipt' });
  expect(verify).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /I checked the bank account/ }));
  expect(verify).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm this payment covers/ }));
  expect(verify).toBeEnabled();
  fireEvent(window, new Event('focus'));
  await waitFor(() => expect(fetcher.mock.calls.filter(([url]) => url.includes('status=pending')).length).toBeGreaterThan(1));
  expect(screen.getByRole('spinbutton', { name: 'Actual amount received (RM)' })).toHaveValue(150);
  expect(verify).toBeEnabled();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Allocation for UTIL-OCT' }), { target: { value: '49.00' } });
  expect(verify).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: /I checked the bank account/ })).not.toBeChecked();
  expect(screen.getByText('The invoice allocations must equal the amount received.')).toBeInTheDocument();
});

it('acknowledges the selected source email without changing verification or entered allocation values', async () => {
  acknowledgements.mockClear();
  const {actions} = mockApi();
  await preparePayment();
  fireEvent.click(screen.getByRole('button',{name:'Acknowledge'}));
  expect(acknowledgements).toHaveBeenCalledTimes(1);
  expect(acknowledgements).toHaveBeenCalledWith('payment',item.id);
  expect(screen.getByRole('spinbutton',{name:'Actual amount received (RM)'})).toHaveValue(150);
  expect(screen.getByRole('spinbutton',{name:'Allocation for RENT-SEP'})).toHaveValue(100);
  expect(screen.getByRole('spinbutton',{name:'Allocation for UTIL-OCT'})).toHaveValue(50);
  expect(screen.getByRole('button',{name:'Verify & Email Receipt'})).toBeDisabled();
  expect(actions).toEqual([]);
});

it('submits the trusted contact and exact allocations, then shows the existing Receipt when the pending email leaves the list', async () => {
  const { actions } = mockApi();
  await preparePayment();
  fireEvent.click(screen.getByRole('checkbox', { name: /I checked the bank account/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm this payment covers/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Verify & Email Receipt' }));
  await screen.findByRole('heading', { name: 'KLGCR/260123' });
  expect(actions).toEqual([expect.objectContaining({ action: 'verify', id: item.id, companyKey: 'accounts@tenant.example', amount: 150, bankReceived: true, companyConfirmed: true, proofId: item.attachments[0].id, allocations: [{ run_id: detail.invoiceOptions[0].run_id, line_index: 0, amount: 100 }, { run_id: detail.invoiceOptions[1].run_id, line_index: 1, amount: 50 }] })]);
  expect(actions[0]).not.toHaveProperty('email');
  expect(screen.queryByRole('button', { name: 'Verify & Email Receipt' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'View Receipt PDF' })).toHaveAttribute('href', `/api/finance?receipt=${receipt.id}`);
  await screen.findByText('No payments awaiting verification.');
  expect(screen.getByRole('heading', { name: 'KLGCR/260123' })).toBeInTheDocument();
});

it('shows a duplicate warning and the original payment without allowing another Receipt', async () => {
  mockApi({ ...detail, item: { ...item, status: 'duplicate', duplicate_of: 'original-id' } });
  render(<PaymentMailVerification initialId={item.id} />);
  await screen.findByText('Duplicate payment proof');
  expect(screen.getByRole('button', { name: 'View original payment' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Verify & Email Receipt' })).not.toBeInTheDocument();
});

it('opens the receipt list on demand and preserves payment review input when returning to the inbox', async () => {
  const { fetcher } = mockApi();
  await preparePayment();
  expect(fetcher.mock.calls.some(([url]) => url.startsWith('/api/payment-mail/receipts?'))).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: 'Receipt List' }));
  const pdf = await screen.findByRole('link', { name: 'View Receipt KLGCR/260123' });
  expect(pdf).toHaveAttribute('href', `/api/finance?receipt=${receipt.id}`);
  expect(screen.getByText('Example Admin')).toBeInTheDocument();
  expect(screen.getByText('Rental Sep and Utilities Oct')).toBeInTheDocument();

  fireEvent.change(screen.getByRole('searchbox', { name: 'Receipt number or customer' }), { target: { value: 'KLGCR/260123' } });
  fireEvent.click(screen.getByRole('button', { name: /^Search$/ }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/payment-mail/receipts?page=1&q=KLGCR%2F260123', expect.anything()));
  await screen.findByRole('link', { name: 'View Receipt KLGCR/260123' });

  fireEvent.click(screen.getByRole('button', { name: /^Payment inbox$/ }));
  expect(screen.getByRole('spinbutton', { name: 'Actual amount received (RM)' })).toHaveValue(150);
});

it('uses the initial authorized list once and refreshes it on demand', async () => {
  const { fetcher } = mockApi();
  const snapshot = Promise.resolve({ data: { items: [{ ...item, subject: 'Server pending row' }], total: 1 }, error: '', checkedAt: '2026-11-10T10:00:00Z' });
  await act(async () => { render(<PaymentMailVerification initialInbox={snapshot} />); });
  expect(screen.getByText('Server pending row')).toBeInTheDocument();
  expect(fetcher.mock.calls.some(([url]) => url.includes('status=pending'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(screen.queryByText('Server pending row')).toBeNull());
  expect(fetcher.mock.calls.filter(([url]) => url.includes('status=pending'))).toHaveLength(1);
});

it('lets the user change filter before the first list arrives and ignores the old pending result', async () => {
  const { fetcher } = mockApi();
  let resolveServer!: (value:PaymentInboxSnapshot)=>void;
  const server = {promise:new Promise<PaymentInboxSnapshot>(resolve=>{resolveServer=resolve;}),resolve:(value:PaymentInboxSnapshot)=>resolveServer(value)};
  await act(async () => { render(<PaymentMailVerification initialInbox={server.promise} />); });
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
  fireEvent(window, new Event('focus'));
  expect(fetcher.mock.calls.some(([url]) => url.includes('status=pending'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Verified' }));
  await screen.findByText(item.subject);
  await act(async () => { server.resolve({ data: { items: [{ ...item, subject: 'Stale result' }], total: 1 }, error: '', checkedAt: '' }); });
  expect(screen.queryByText('Stale result')).toBeNull();
  expect(screen.getByRole('button', { name: 'Verified' })).toHaveAttribute('aria-pressed', 'true');
  expect(fetcher.mock.calls.filter(([url]) => url.includes('status=verified'))).toHaveLength(1);
});

it('allows historical outstanding selection with provenance and no invented invoice or approval', async () => {
  const historical = {...detail.invoiceOptions[0], approved_at:null, approved_by:null, period:'2025-11', bill_no:'',
    description:'Bil sewa untuk November 2025 : RM 450.00', amount:450,paid:0,balance:450,
    historical_balance:{confirmed_by:'owner',confirmed_at:'2026-12-07T07:00:00Z',source:'Owner confirmed old outstanding'}};
  const {actions}=mockApi({...detail,invoiceOptions:[historical]});
  render(<PaymentMailVerification initialId={item.id}/>);
  await screen.findByText(historical.description);
  expect(screen.getByText(historical.historical_balance.source)).toBeInTheDocument();
  expect(screen.queryByText('Awaiting approval')).not.toBeInTheDocument();
  expect(screen.queryByRole('link',{name:/RENT-SEP/})).not.toBeInTheDocument();
  const checkbox=screen.getByRole('checkbox',{name:/Select.*Rental.*2025-11/});
  expect(checkbox).toBeEnabled();fireEvent.click(checkbox);
  expect(actions).toHaveLength(0);
  expect(screen.getByRole('button',{name:'Verify & Email Receipt'})).toBeDisabled();
});

it('re-reads saved proof without verifying and keeps entered dates, amount, reference and allocations',async()=>{
 const legacy=['Automatic reading failed; Admin can read the saved proof','Confirm the transferred amount','Confirm the payment date','Confirm the bank reference','Currency is not clearly MYR','Payment evidence is unclear','Bank transfer is not clearly successful; check the actual bank account'];
 const failedItem={...item,review_reasons:legacy};
 const actions:Record<string,unknown>[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,options?:RequestInit)=>{
  if(options?.method==='POST'){
   actions.push({url,...JSON.parse(String(options.body))});
   return new Response(JSON.stringify({ok:true,reading:'completed',item:{...failedItem,suggested_amount:150,suggested_paid_on:'2026-10-01',suggested_reference:'READ-REFERENCE',review_reasons:[]}}));
  }
  return new Response(JSON.stringify(url.includes('?id=')?{...detail,item:failedItem}:{items:[failedItem],total:1}));
 }));
 render(<PaymentMailVerification initialId={item.id}/>);
 await screen.findByRole('button',{name:'Re-read saved proof'});
 expect(screen.getByText('Manual checks: confirm the amount, actual payment date and bank reference against the saved proof and your bank account.')).toBeInTheDocument();
 expect(screen.queryByText('Currency is not clearly MYR')).not.toBeInTheDocument();
 fireEvent.change(screen.getByRole('spinbutton',{name:'Actual amount received (RM)'}),{target:{value:'150.00'}});
 fireEvent.change(screen.getByLabelText('Payment date'),{target:{value:'2026-10-25'}});
 fireEvent.change(screen.getByLabelText('Bank reference'),{target:{value:'MY-MANUAL-REFERENCE'}});
 fireEvent.click(screen.getByRole('checkbox',{name:/Select.*Rental.*RENT-SEP/}));
 fireEvent.click(screen.getByRole('button',{name:'Re-read saved proof'}));
 await screen.findByText('Proof re-read. Suggestions updated; your entered bank details and invoice selections were kept.');
 expect(screen.getByRole('spinbutton',{name:'Actual amount received (RM)'})).toHaveValue(150);
 expect(screen.getByLabelText('Payment date')).toHaveValue('2026-10-25');
 expect(screen.getByLabelText('Bank reference')).toHaveValue('MY-MANUAL-REFERENCE');
 expect(screen.getByRole('checkbox',{name:/Select.*Rental.*RENT-SEP/})).toBeChecked();
 expect(screen.getByRole('spinbutton',{name:'Allocation for RENT-SEP'})).toHaveValue(100);
 expect(screen.getByRole('button',{name:'Verify & Email Receipt'})).toBeDisabled();
 expect(actions).toHaveLength(1);expect(actions[0]).toMatchObject({url:'/api/payment-mail/reread',id:item.id,proofId:item.attachments[0].id,requestId:expect.any(String)});
 expect(actions[0]).not.toHaveProperty('action');expect(actions[0]).not.toHaveProperty('amount');
});

it('locks Verify until Joey replies Received; negative and refreshed positive statuses preserve payment inputs',async()=>{
 const selectedDetail:PaymentMailDetail={...detail,item:{...item,joey_enabled:true,joey_forward_state:'sent',joey_bank_state:'awaiting'}};
 const {actions}=mockApi(selectedDetail);
 await preparePayment();
 const verify=screen.getByRole('button',{name:'Verify & Email Receipt'});
 fireEvent.click(screen.getByRole('checkbox',{name:/I confirm this payment covers/}));
 expect(verify).toBeDisabled();
 expect(screen.getAllByText('Awaiting Joey Confirmation').length).toBeGreaterThan(0);
 expect(screen.getByRole('status')).toHaveAttribute('data-tone','pending');
 expect(screen.getByRole('region',{name:'Payment emails'}).querySelector('[data-tone]')).toHaveAttribute('data-tone','pending');
 selectedDetail.item.joey_bank_state='not_received';
 fireEvent(document,new Event('visibilitychange'));
 await waitFor(()=>expect(screen.getAllByText(/Payment Not Received/).length).toBeGreaterThan(0));
 await waitFor(()=>expect(screen.getByRole('status')).toHaveAttribute('data-tone','danger'));
 expect(screen.getByRole('region',{name:'Payment emails'}).querySelector('[data-tone]')).toHaveAttribute('data-tone','danger');
 expect(verify).toBeDisabled();
 expect(actions).toEqual([]);
 selectedDetail.item.joey_bank_state='received';
 fireEvent(window,new Event('focus'));
 await waitFor(()=>expect(screen.getByRole('checkbox',{name:/Joey confirmed the bank payment/})).toBeEnabled());
 expect(screen.getByRole('status')).toHaveAttribute('data-tone','success');
 expect(screen.getByRole('region',{name:'Payment emails'}).querySelector('[data-tone]')).toHaveAttribute('data-tone','success');
 expect(screen.getByRole('spinbutton',{name:'Actual amount received (RM)'})).toHaveValue(150);
 fireEvent.click(screen.getByRole('checkbox',{name:/Joey confirmed the bank payment/}));
 expect(verify).toBeEnabled();
});
