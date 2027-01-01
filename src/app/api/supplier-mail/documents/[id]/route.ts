import { INVOICE_SIGNATURE_SPACE_ERROR } from '@/lib/supplier-quotation-reviewed-pdf';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { ensureSupplierQuotationReviewArtifact, type SupplierQuotationArtifactReview } from '@/lib/supplier-quotation-review-artifact';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const profile = await getSessionProfile();
  const fail = (error: string, status: number) => NextResponse.json({ error }, {
    status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });
  if (!profile) return fail('Sign in to preview this quotation.', 401);
  if (!['admin', 'management_viewer'].includes(profile.role)) return fail('This quotation is available to management only.', 403);
  const { id } = await params;
  const messageId = new URL(request.url).searchParams.get('messageId') ?? '';
  if (!z.string().uuid().safeParse(id).success || !/^[0-9a-f]{10,40}$/i.test(messageId)) return fail('Invalid quotation or source email.', 400);
  const db = await createClient();
  const { data, error } = await db.from('supplier_mail_attachments')
    .select('document:supplier_mail_documents!inner(folder,storage_path,company,content_hash),email:supplier_emails!inner(company)')
    .eq('document_id', id).eq('message_id', messageId).is('issue', null).limit(1).maybeSingle();
  const document = Array.isArray(data?.document) ? data.document[0] : data?.document;
  const email = Array.isArray(data?.email) ? data.email[0] : data?.email;
  if (error || !document?.storage_path || !email?.company || document.company !== email.company) {
    return fail('Quotation not found in this source email.', 404);
  }
  if (new URL(request.url).searchParams.get('original') !== '1') {
    const review = await db.from('compliance_cycle_documents')
      .select('id,kind,source,file_name,sha256,review_stage,fikri_verified_by,fikri_verified_at,kevin_verified_by,kevin_verified_at,james_approved_by,james_approved_at,review_signatures,supplier_review_folder')
      .eq('supplier_document_id',id).eq('source_message_id',messageId).in('kind',['quotation','supplier_document']).eq('source','supplier_email')
      .in('review_stage',['james','approved']).order('review_stage').order('created_at').limit(1).maybeSingle();
    if (review.error) return fail('Unable to load the quotation signatures. Please refresh.',503);
    if (review.data) {
      if (review.data.sha256 !== document.content_hash) return fail('The reviewed quotation does not match this original PDF.',409);
      try {
        const original = await db.storage.from('supplier-mail').download(document.storage_path);
        if (original.error || !original.data) throw Error('Original PDF unavailable');
        const artifact = await ensureSupplierQuotationReviewArtifact(createAdminClient(),review.data as SupplierQuotationArtifactReview,
          new Uint8Array(await original.data.arrayBuffer()));
        return new Response(new Uint8Array(artifact.bytes), {headers:{
          'Content-Type':'application/pdf',
          'Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(artifact.fileName)}`,
          'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
        }});
      } catch (cause) {
        if (cause instanceof Error && cause.message === INVOICE_SIGNATURE_SPACE_ERROR) return fail(INVOICE_SIGNATURE_SPACE_ERROR,409);
        return fail('The reviewed PDF is unavailable. Check the saved review signatures before continuing.',503);
      }
    }
  }
  const signed = await db.storage.from('supplier-mail').createSignedUrl(document.storage_path, 300);
  if (signed.error || !signed.data?.signedUrl) return fail('Unable to preview this quotation. Please refresh or use Open PDF.', 503);
  const response = NextResponse.redirect(signed.data.signedUrl);
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
