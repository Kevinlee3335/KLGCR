import { createClient } from './supabase/server';
import { validateSupplierQuotationSignature } from './supplier-quotation-reviewed-pdf';

// Read through the reviewer's own authenticated session. The service client
// deliberately has no access to the personal signature settings table.
export async function supplierQuotationReviewSignature(actorId: string) {
  const session = await createClient();
  const saved = await session.from('user_e_signatures').select('signature')
    .eq('user_id', actorId).maybeSingle();
  if (!saved.error) {
    try { return validateSupplierQuotationSignature(saved.data?.signature); }
    catch { /* A blank or malformed saved image is not review evidence. */ }
  }
  throw Error('Save your personal E-signature before reviewing this quotation.');
}
