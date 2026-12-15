import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) return new NextResponse("Access denied", { status: 403 });
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut();
  if (error) return new NextResponse("Unable to sign out. Please try again.", { status: 503, headers: { "Cache-Control": "private, no-store" } });
  return NextResponse.redirect(new URL("/login?logout=1", request.url), { status: 303, headers: { "Cache-Control": "private, no-store" } });
}
