'use server';

import {requireRole} from '@/lib/auth';
import {createClient} from '@/lib/supabase/server';

export async function acknowledgeIncomingEmail(sourceKind: 'supplier' | 'payment' | 'unifi_receipt', sourceId: string) {
  const profile = await requireRole(['admin']);
  if (!['supplier','payment','unifi_receipt'].includes(sourceKind) || typeof sourceId !== 'string' ||
      !(sourceKind === 'supplier' ? /^[0-9a-f]{10,40}$/ : /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i).test(sourceId)) {
    throw Error('Invalid email.');
  }
  const db = await createClient();
  const {data,error} = await db.rpc('acknowledge_incoming_email',{p_source_kind:sourceKind,p_source_id:sourceId});
  if(error || !Array.isArray(data)) throw Error('Unable to acknowledge this email. Please try again.');
  return {owner:profile.id,ids:data as string[]};
}
