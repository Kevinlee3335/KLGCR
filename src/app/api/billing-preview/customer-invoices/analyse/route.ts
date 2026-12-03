import {NextRequest, NextResponse} from 'next/server';
import {getSessionProfile} from '@/lib/auth';
import {billingPreviewEnabled, monthSchema} from '@/lib/billing-preview';
import {analyseCustomerInvoicePdf} from '@/lib/billing-customer-auto-read';
import {CustomerInvoiceError, maxCustomerInvoiceUpload} from '@/lib/billing-customer-invoices';
import {MANUALLY_SENT_CUSTOMER_INVOICE_PERIOD, MANUALLY_SENT_CUSTOMER_INVOICE_MESSAGE} from '@/lib/billing-mail-settings';
export const runtime = 'nodejs';
export const maxDuration = 60;
const headers = {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'};
export async function POST(req: NextRequest) {
  try {
    const admin = await getSessionProfile();
    if (!billingPreviewEnabled() || admin?.role !== 'admin') throw new CustomerInvoiceError('Administrator access required.', 403);
    if (req.headers.get('origin') !== req.nextUrl.origin) throw new CustomerInvoiceError('Invalid origin.', 403);
    if (Number(req.headers.get('content-length') || 0) > maxCustomerInvoiceUpload + 50_000) throw new CustomerInvoiceError('Keep the Accounts PDF upload under 4 MB.', 413);
    const form = await req.formData(), parsed = monthSchema.safeParse(form.get('period'));
    if (!parsed.success) throw new CustomerInvoiceError('Choose a valid billing month.');
    if (parsed.data === MANUALLY_SENT_CUSTOMER_INVOICE_PERIOD) throw new CustomerInvoiceError(MANUALLY_SENT_CUSTOMER_INVOICE_MESSAGE, 409);
    const file = form.get('source');
    if (!(file instanceof File)) throw new CustomerInvoiceError('Choose the Accounts PDF.');
    return NextResponse.json(await analyseCustomerInvoicePdf(file, parsed.data, admin.id), {headers});
  } catch (error) {
    return NextResponse.json({error: error instanceof CustomerInvoiceError ? error.message : 'Unable to read the Accounts PDF. No invoices were sent.'},
      {status: error instanceof CustomerInvoiceError ? error.status : 503, headers});
  }
}

// Read-only release/configuration check: never uploads a document, reserves AI
// credit, generates content or creates/sends a customer invoice.
export async function GET() {
  try {
    const admin = await getSessionProfile();
    if (!billingPreviewEnabled() || admin?.role !== 'admin') throw new CustomerInvoiceError('Administrator access required.', 403);
    const key = process.env.GEMINI_API_KEY;
    if (!key) throw new CustomerInvoiceError('Automatic invoice reading is not configured.', 503);
    const {AI_MODEL} = await import('@/lib/ai-assistant');
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${AI_MODEL}`, {
      headers: {'x-goog-api-key': key}, cache: 'no-store', signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new CustomerInvoiceError('Automatic invoice reading is temporarily unavailable. No document was uploaded.', 503);
    const model = await response.json();
    if (!model.supportedGenerationMethods?.includes('generateContent')) throw new CustomerInvoiceError('The configured model cannot read invoice documents.', 503);
    return NextResponse.json({ready: true}, {headers});
  } catch (error) {
    return NextResponse.json({error: error instanceof CustomerInvoiceError ? error.message : 'Unable to check automatic invoice reading. No document was uploaded.'},
      {status: error instanceof CustomerInvoiceError ? error.status : 503, headers});
  }
}
