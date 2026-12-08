// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ profile: vi.fn(), admin: vi.fn(), rpc: vi.fn(), enabled: vi.fn(), connection: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getSessionProfile: mocks.profile }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/lib/membership", () => ({ malaysiaDay: () => "2026-12-08", membershipEnabled: mocks.enabled }));
vi.mock("@/lib/gym-expiry-reminder-delivery", () => ({ gymExpiryReminderConnection: mocks.connection }));
import { GET, POST } from "./route";
const member = "10000000-0000-4000-8000-000000000001", actor = "20000000-0000-4000-8000-000000000001";
const get = (suffix = "") => new NextRequest("https://example.test/api/membership/expiry-reminders" + suffix);
const post = (input: unknown, origin = "https://example.test") => new NextRequest("https://example.test/api/membership/expiry-reminders", {
  method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(input),
});
const card = { id: "return", member_id: member, expires_on: "2026-11-30", returned_on: "2026-12-08", recorded_at: "2026-12-08T04:00:00Z", note: "Received", recorded_by: actor };
let queries: { table: string; operations: unknown[][] }[];
function from(table: string) {
  const record = { table, operations: [] as unknown[][] }; queries.push(record);
  const q: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "limit"]) q[method] = (...args: unknown[]) => { record.operations.push([method, ...args]); return q; };
  const result = () => ({ data: table === "memberships" ? { id: member, member_type: "outsider", expires_on: "2026-11-30" } : table === "gym_access_card_returns" ? card : [{ id: "history", stage: "first", status: "sent", period_start: "2026-12-01", expires_on: "2026-11-30", due_on: "2026-12-01", deadline_on: "2026-12-31", attempts: 1, sent_at: "2026-12-01T01:00:00Z", last_error: null }], error: null });
  q.maybeSingle = async () => result();
  q.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve);
  return q;
}
beforeEach(() => {
  vi.resetAllMocks(); queries = [];
  mocks.profile.mockResolvedValue({ id: actor, role: "admin", is_active: true });
  mocks.enabled.mockReturnValue(true); mocks.admin.mockReturnValue({ rpc: mocks.rpc, from });
  mocks.connection.mockResolvedValue({ ready: true, code: "connected", sender: "klgcr.noreply@gmail.com" });
  mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "record_gym_access_card_return" ? card : {
    checked_on: "2026-12-08", enabled_from: "2026-12-08", period_start: "2026-12-01",
    first_due_on: "2026-12-01", final_due_on: "2026-12-15", deadline_on: "2026-12-31", eligible_count: 2,
    eligible: [{ email: "private@example.test", token_ciphertext: "do-not-return" }],
    queue: [{ subject: "private", text_body: "private", html_body: "private", content_sha256: "private" }],
    queue_counts: { pending: 2, sending: 0, sent: 1, skipped: 0, uncertain: 0 },
  }, error: null }));
});

describe("Admin expiry email status", () => {
  it.each([null, { role: "management_viewer" }, { role: "gym_patrol" }, { role: "admin", is_active: false }])("denies reads and recording for %o before database access", async profile => {
    mocks.profile.mockResolvedValue(profile);
    expect((await GET(get())).status).toBe(403);
    expect((await GET(get("?connection=1"))).status).toBe(403);
    expect((await POST(post({ action: "record_card_return", member_id: member, confirmed: true }))).status).toBe(403);
    expect(mocks.admin).not.toHaveBeenCalled();
    expect(mocks.connection).not.toHaveBeenCalled();
  });
  it("returns a read-only schedule/count projection without tokens, recipients or message bodies", async () => {
    const response = await GET(get());
    const value = await response.json();
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(value).toMatchObject({ eligibleCount: 2, schedule: { firstDay: 1, finalDay: 15, sendTime: "09:00", timezone: "Asia/Kuala_Lumpur" } });
    expect(JSON.stringify(value)).not.toMatch(/private|token|ciphertext|text_body|html_body|content_sha256/);
    expect(mocks.rpc.mock.calls.map(call => call[0])).toEqual(["preview_due_gym_expiry_reminders"]);
    expect(queries).toEqual([]);
    expect(mocks.connection).not.toHaveBeenCalled();
  });
  it("checks gateway capability only on an explicit read-only request", async () => {
    const response = await GET(get("?connection=1"));
    expect(await response.json()).toEqual({ connection: { ready: true, code: "connected", sender: "klgcr.noreply@gmail.com" } });
    expect(mocks.connection).toHaveBeenCalledOnce();
    expect(mocks.admin).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(queries).toEqual([]);
  });
  it("scopes card returns to the selected member and current expiry cycle", async () => {
    const value = await (await GET(get("?member=" + member))).json();
    expect(value.member).toMatchObject({ id: member, expiresOn: "2026-11-30", cardReturn: { returned_on: "2026-12-08" } });
    const returns = queries.find(q => q.table === "gym_access_card_returns")!;
    expect(returns.operations).toContainEqual(["eq", "member_id", member]);
    expect(returns.operations).toContainEqual(["eq", "expires_on", "2026-11-30"]);
    expect(queries.find(q => q.table === "gym_expiry_reminders")?.operations).toContainEqual(["eq", "member_id", member]);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it("fails visibly instead of treating unavailable data as zero reminders", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "unavailable" } });
    expect((await GET(get())).status).toBe(503);
  });
  it("blocks invalid members and arbitrary future-date preview parameters", async () => {
    expect((await GET(get("?member=wrong"))).status).toBe(400);
    expect((await GET(get("?day=2027-01-01"))).status).toBe(400);
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it("respects the membership feature switch", async () => {
    mocks.enabled.mockReturnValue(false);
    expect((await GET(get())).status).toBe(404);
    expect(mocks.admin).not.toHaveBeenCalled();
  });
});

describe("recording an actual access card return", () => {
  it("uses the signed-in actor and records only the confirmed physical return", async () => {
    const response = await POST(post({ action: "record_card_return", member_id: member, confirmed: true, note: " Received " }));
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("record_gym_access_card_return", { p_member: member, p_actor: actor, p_returned_on: "2026-12-08", p_note: "Received" });
    expect(queries).toEqual([]);
    expect(JSON.stringify(await response.json())).not.toContain("recorded_by");
  });
  it("rejects cross-origin actions before creating the service client", async () => {
    expect((await POST(post({ action: "record_card_return", member_id: member, confirmed: true }, "https://evil.test"))).status).toBe(403);
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it.each([
    { action: "record_card_return", member_id: member, confirmed: false },
    { action: "record_card_return", member_id: member },
    { action: "record_card_return", member_id: member, confirmed: true, returned_on: "2026-12-09" },
    { action: "record_card_return", member_id: member, confirmed: true, actor_id: "other" },
    { action: "send", member_id: member, confirmed: true },
    { action: "refund", member_id: member, confirmed: true },
  ])("refuses invalid or unrelated actions %o", async input => {
    expect((await POST(post(input))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("preserves a clear failure for a rejected database record", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "Membership changed" } });
    expect((await POST(post({ action: "record_card_return", member_id: member, confirmed: true }))).status).toBe(409);
  });
});
