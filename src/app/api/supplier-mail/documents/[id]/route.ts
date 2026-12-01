import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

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
    .select('document:supplier_mail_documents!inner(folder,storage_path,company),email:supplier_emails!inner(company)')
    .eq('document_id', id).eq('message_id', messageId).is('issue', null).limit(1).maybeSingle();
  const document = Array.isArray(data?.document) ? data.document[0] : data?.document;
  const email = Array.isArray(data?.email) ? data.email[0] : data?.email;
  if (error || document?.folder !== 'Quotation' || !document.storage_path || !email?.company || document.company !== email.company) {
    return fail('Quotation not found in this source email.', 404);
  }
  const signed = await db.storage.from('supplier-mail').createSignedUrl(document.storage_path, 300);
  if (signed.error || !signed.data?.signedUrl) return fail('Unable to preview this quotation. Please refresh or use Open PDF.', 503);
  const response = NextResponse.redirect(signed.data.signedUrl);
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
