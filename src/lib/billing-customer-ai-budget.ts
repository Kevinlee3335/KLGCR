import {z} from 'zod';
import {CustomerInvoiceError} from './billing-customer-invoices';

export type CustomerAiBudgetCode = 'AI_BUDGET_EXHAUSTED' | 'AI_RATE_LIMITED' | 'AI_DAILY_LIMIT_REACHED' | 'AI_ACCOUNTING_UNAVAILABLE';

/** Stable Admin-facing failures; never expose raw database errors or change allowance state. */
export class CustomerAiBudgetError extends CustomerInvoiceError {
  constructor(message: string, status: number, public code: CustomerAiBudgetCode,
    public retryable: boolean, public retryAfterSeconds?: number) {
    super(message, status);
  }
}

function exhaustedAllowance(budgetMyr?: number) {
  const cap = budgetMyr === undefined ? '' : ` of RM${budgetMyr.toFixed(2)}`;
  return new CustomerAiBudgetError(
    `The shared internal AI allowance${cap} is exhausted. Administrator review is required before automatic reading can continue. No invoice was read or sent.`,
    429, 'AI_BUDGET_EXHAUSTED', false,
  );
}

export function customerAiReservationError(error?: {message?: string} | null): CustomerAiBudgetError {
  const message = error?.message || '';
  const reached = message.match(/\bRM(\d+(?:\.\d+)?) budget reached\b/i);
  if (reached || /\bAI budget reached\b/i.test(message)) return exhaustedAllowance(reached ? Number(reached[1]) : undefined);
  if (/\bPlease wait 10 seconds\b/i.test(message)) return new CustomerAiBudgetError(
    'Another AI request was made recently. Wait 10 seconds before trying again. No invoice was read or sent.',
    429, 'AI_RATE_LIMITED', true, 10,
  );
  if (/\bDaily limit reached\b/i.test(message)) return new CustomerAiBudgetError(
    'The rolling 24-hour AI request limit has been reached. Try again after earlier requests leave that window. No invoice was read or sent.',
    429, 'AI_DAILY_LIMIT_REACHED', true,
  );
  return new CustomerAiBudgetError(
    'AI usage accounting is unavailable. Contact Admin to check the connection and permissions. No invoice was read or sent.',
    503, 'AI_ACCOUNTING_UNAVAILABLE', false,
  );
}

const usageSchema = z.union([
  z.object({reservedMyr: z.number().finite().nonnegative(), budgetMyr: z.number().finite().positive()}),
  z.object({reservedMyr: z.number().finite().nonnegative(), budgetMyr: z.null(), freeTier: z.literal(true)}),
]);

/** Read-only check of the existing aggregate ledger. POST reserve remains authoritative for per-user limits. */
export function requireCustomerAiAllowance(usage: unknown): void {
  const parsed = usageSchema.safeParse(usage);
  if (!parsed.success) throw customerAiReservationError();
  if (parsed.data.budgetMyr === null) return;
  // Match the current ledger's conservative RM0.50 reservation without consuming it.
  if (parsed.data.reservedMyr + 0.50 > parsed.data.budgetMyr) throw exhaustedAllowance(parsed.data.budgetMyr);
}
