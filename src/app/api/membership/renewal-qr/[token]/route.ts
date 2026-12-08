import QRCode from "qrcode";
import { NextResponse } from "next/server";
import { memberLink, membershipEnabled, validToken } from "@/lib/membership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const privacyHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

/** An image for an existing bearer renewal link, with no member-data lookup. */
export async function GET({ method }: Request, { params }: { params: Promise<{ token: string }> }) {
  if (method !== "GET" && method !== "HEAD") {
    return new NextResponse("Method not allowed", { status: 405, headers: privacyHeaders });
  }
  if (!membershipEnabled()) return new NextResponse("Not available", { status: 404, headers: privacyHeaders });
  const { token } = await params;
  if (!validToken(token)) return new NextResponse("Invalid renewal link", { status: 400, headers: privacyHeaders });
  try {
    // Encoding is local: never disclose the renewal token to a QR service.
    const png = await QRCode.toBuffer(memberLink(token), { type: "png", width: 720, margin: 4, errorCorrectionLevel: "M" });
    return new NextResponse(new Uint8Array(png), { headers: { ...privacyHeaders, "Content-Type": "image/png" } });
  } catch {
    // Never include the bearer token or an encoder exception in a response/log.
    return new NextResponse("Renewal QR code is temporarily unavailable", { status: 503, headers: privacyHeaders });
  }
}
