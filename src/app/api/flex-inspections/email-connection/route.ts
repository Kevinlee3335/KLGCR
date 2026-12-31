import { NextResponse } from "next/server";
import { getSessionProfile } from "@/lib/auth";
import { flexInspectionMailConnection } from "@/lib/flex-inspection-mail";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;
const headers = { "Cache-Control": "private, no-store" };

// Admin diagnostics only. No delivery or verification state changes.
export async function GET() {
  try {
    const profile = await getSessionProfile();
    if (profile?.role !== "admin") return NextResponse.json({ error: "Administrator access required" }, { status: 403, headers });
    return NextResponse.json(await flexInspectionMailConnection(), { headers });
  } catch {
    return NextResponse.json({ ready: false, code: "connection_unavailable" }, { status: 503, headers });
  }
}
