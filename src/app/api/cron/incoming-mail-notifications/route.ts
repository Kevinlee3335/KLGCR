import {NextResponse} from 'next/server';
import {dispatchIncomingMailPushes} from '@/lib/incoming-mail-notifications';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({error: 'Unauthorized'}, {status: 401});
  }
  try {
    await dispatchIncomingMailPushes();
    return NextResponse.json({ok: true});
  } catch {
    return NextResponse.json({error: 'Incoming email phone alerts pending retry'}, {status: 503});
  }
}
