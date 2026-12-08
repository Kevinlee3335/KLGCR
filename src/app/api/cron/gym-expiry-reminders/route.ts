import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { membershipEnabled, malaysiaDay } from '@/lib/membership';
import { deliverGymExpiryReminders } from '@/lib/gym-expiry-reminder-delivery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';
export const maxDuration = 180;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({error: 'Unauthorized'}, {status: 401});
  }
  if (!membershipEnabled()) return NextResponse.json({skipped: true});
  try {
    const db = createAdminClient();
    const queue = await db.rpc('queue_due_gym_expiry_reminders');
    if (queue.error) throw new Error('Unable to queue expiry reminders.');
    const delivery = await deliverGymExpiryReminders(db);
    return NextResponse.json({ok: delivery.blocked === 0, date: malaysiaDay(), queue: queue.data, delivery},
      {status: delivery.blocked ? 503 : 200});
  } catch {
    return NextResponse.json({error: 'Gym expiry reminders need review.'}, {status: 503});
  }
}
