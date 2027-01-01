import { INVOICE_SIGNATURE_SPACE_ERROR } from '@/lib/supplier-quotation-reviewed-pdf';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionProfile } from '@/lib/auth';
import { complianceDocumentBucket } from '@/lib/compliance-workflow';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { ensureSupplierQuotationReviewArtifact } from '@/lib/supplier-quotation-review-artifact';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const profile = await getSessionProfile();
  if (!profile) return NextResponse.json({ error: 'Sign in to open this PDF.' }, { status: 401 });
  if (!['admin', 'management_viewer'].includes(profile.role)) {
    return NextResponse.json({ error: 'This PDF is available to management only.' }, { status: 403 });
  }
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'Invalid document.' }, { status: 400 });
  const db = await createClient();
  const { data, error } = await db.from('compliance_cycle_documents').select('id,cycle_id,kind,source,storage_path,file_name,sha256,supplier_review_folder,review_stage,fikri_verified_by,fikri_verified_at,kevin_verified_by,kevin_verified_at,james_approved_by,james_approved_at,review_signatures').eq('id', id).maybeSingle();
  if (error || !data?.storage_path) return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
  const bucket = data.source === 'supplier_email' ? 'supplier-mail' : complianceDocumentBucket;
  // The original is retained unchanged. Only a management session that can
  // already read the row may request its signed derivative.
  const signedReview = ['invoice','quotation'].includes(data.kind) && ['upload','supplier_email'].includes(data.source)
    && ['james','approved'].includes(data.review_stage);
  if (signedReview && new URL(request.url).searchParams.get('original') !== '1') {
    try {
      if (data.source === 'upload' && data.storage_path !== `${data.cycle_id}/${data.sha256}.pdf`) throw Error('Invalid original path');
      const original = await db.storage.from(bucket).download(data.storage_path);
      if (original.error || !original.data) throw Error('Original inaccessible');
      const review = data.kind === 'invoice' && data.source === 'supplier_email'
        ? {...data,kind:'supplier_document',supplier_review_folder:'Invoice'} : data;
      const artifact = await ensureSupplierQuotationReviewArtifact(createAdminClient(), review, new Uint8Array(await original.data.arrayBuffer()));
      return new NextResponse(Buffer.from(artifact.bytes), {headers:{
        'Content-Type':'application/pdf',
        'Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(artifact.fileName)}`,
        'Cache-Control':'private, no-store',
      }});
    } catch (cause) {
      if (cause instanceof Error && cause.message === INVOICE_SIGNATURE_SPACE_ERROR) return NextResponse.json({error:INVOICE_SIGNATURE_SPACE_ERROR},{status:409,headers:{'Cache-Control':'private, no-store'}});
      return NextResponse.json({error:'Unable to prepare the verified PDF. The original remains available.'},{status:409});
    }
  }
  const signed = await db.storage.from(bucket).createSignedUrl(data.storage_path, 300);
  if (signed.error || !signed.data) return NextResponse.json({ error: 'Unable to open this PDF.' }, { status: 404 });
  const response = NextResponse.redirect(signed.data.signedUrl);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

