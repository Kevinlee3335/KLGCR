import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionProfile } from "@/lib/auth";
import { malaysiaDay, membershipEnabled } from "@/lib/membership";
import { createAdminClient } from "@/lib/supabase/admin";
import { gymExpiryReminderConnection } from "@/lib/gym-expiry-reminder-delivery";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const json = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
});
const querySchema = z.object({ member: z.string().uuid().optional(), connection: z.literal("1").optional() }).strict();
const returnSchema = z.object({
  action: z.literal("record_card_return"), member_id: z.string().uuid(),
  confirmed: z.literal(true), returned_on: z.string().date().optional(),
  note: z.string().trim().max(1000).default(""),
}).strict();

async function adminAccess() {
  const profile = await getSessionProfile();
  return profile?.role === "admin" && profile.is_active !== false ? profile : null;
}

/** Viewing status never queues, retries or sends an email. */
export async function GET(request: NextRequest) {
  const profile = await adminAccess();
  if (!profile) return json({ error: "Admin permission required." }, 403);
  if (!membershipEnabled()) return json({ error: "Membership is not enabled." }, 404);
  const parsed = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return json({ error: "Invalid reminder status request." }, 400);
  if (parsed.data.connection) return json({ connection: await gymExpiryReminderConnection() });
  const db = createAdminClient();
  try {
    const { data, error } = await db.rpc("preview_due_gym_expiry_reminders");
    if (error || !data) throw new Error("Unable to load reminder status.");
    // Deliberately omit eligible names/emails and all prepared delivery envelopes.
    const result: Record<string, unknown> = {
      checkedOn: data.checked_on,
      schedule: {
        timezone: "Asia/Kuala_Lumpur", sendTime: "09:00", firstDay: 1, finalDay: 15,
        enabledFrom: data.enabled_from, periodStart: data.period_start,
        firstDueOn: data.first_due_on, finalDueOn: data.final_due_on, deadlineOn: data.deadline_on,
      },
      eligibleCount: data.eligible_count, counts: data.queue_counts,
    };
    if (parsed.data.member) {
      const memberId = parsed.data.member;
      const member = await db.from("memberships").select("id,member_type,expires_on").eq("id", memberId).maybeSingle();
      if (member.error) throw new Error("Unable to load member.");
      if (!member.data) return json({ error: "Member not found." }, 404);
      const [returned, history] = await Promise.all([
        member.data.expires_on ? db.from("gym_access_card_returns")
          .select("id,expires_on,returned_on,recorded_at,note").eq("member_id", memberId)
          .eq("expires_on", member.data.expires_on).maybeSingle() : Promise.resolve({ data: null, error: null }),
        db.from("gym_expiry_reminders").select("id,stage,period_start,expires_on,due_on,deadline_on,status,attempts,sent_at,last_error")
          .eq("member_id", memberId).order("created_at", { ascending: false }).limit(20),
      ]);
      if (returned.error || history.error) throw new Error("Unable to load member reminder history.");
      result.member = {
        id: memberId, memberType: member.data.member_type, expiresOn: member.data.expires_on,
        cardReturn: returned.data, history: history.data ?? [],
      };
    }
    return json(result);
  } catch {
    return json({ error: "Unable to load expiry email status. Please try again." }, 503);
  }
}

/** Records physical card receipt only; deposit refunds use the existing cash flow. */
export async function POST(request: NextRequest) {
  const profile = await adminAccess();
  if (!profile) return json({ error: "Admin permission required." }, 403);
  if (!membershipEnabled()) return json({ error: "Membership is not enabled." }, 404);
  if (request.headers.get("origin") !== request.nextUrl.origin) return json({ error: "Invalid origin." }, 403);
  const raw = await request.text();
  if (raw.length > 6000) return json({ error: "The request is too large." }, 413);
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return json({ error: "Invalid request." }, 400); }
  const parsed = returnSchema.safeParse(input);
  if (!parsed.success) return json({ error: "Confirm the returned card and check the details." }, 400);
  const value = parsed.data;
  const today = malaysiaDay();
  const returnedOn = value.returned_on ?? today;
  if (returnedOn > today) return json({ error: "The card return date cannot be in the future." }, 400);
  try {
    const db = createAdminClient();
    const { data, error } = await db.rpc("record_gym_access_card_return", {
      p_member: value.member_id, p_actor: profile.id, p_returned_on: returnedOn, p_note: value.note,
    });
    if (error || !data) return json({ error: "Card return could not be recorded. Refresh the member and check the details." }, 409);
    return json({ ok: true, cardReturn: {
      id: data.id, member_id: data.member_id, expires_on: data.expires_on,
      returned_on: data.returned_on, recorded_at: data.recorded_at, note: data.note,
    } });
  } catch {
    return json({ error: "Card return could not be recorded. Please try again." }, 503);
  }
}
