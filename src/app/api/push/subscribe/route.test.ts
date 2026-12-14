// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  upsert: vi.fn(), review: vi.fn(), incoming: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "active" } } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ upsert: mocks.upsert }) }),
}));
vi.mock("@/lib/push", () => ({ vapidPublicKey: () => "key" }));
vi.mock("@/lib/document-review-notifications", () => ({ dispatchDocumentReviewPushes: mocks.review }));
vi.mock("@/lib/incoming-mail-notifications", () => ({ dispatchIncomingMailPushes: mocks.incoming }));

function request(owner?: string) {
  return new NextRequest("https://klgcr-maintenance-system.vercel.app/api/push/subscribe", {
    method: "POST",
    headers: owner ? { "x-klgcr-push-owner": owner } : {},
    body: JSON.stringify({ endpoint: "https://push.example/device", keys: { auth: "auth", p256dh: "key" } }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.upsert.mockResolvedValue({ error: null });
  mocks.review.mockResolvedValue(undefined);
  mocks.incoming.mockResolvedValue(undefined);
});

it("rejects a stale account before changing the registered device or dispatching", async () => {
  expect((await POST(request("stale"))).status).toBe(409);
  expect(mocks.upsert).not.toHaveBeenCalled();
  expect(mocks.review).not.toHaveBeenCalled();
  expect(mocks.incoming).not.toHaveBeenCalled();
});

it.each(["active", undefined])("retains device registration and dispatch for current and previous clients (%s)", async owner => {
  expect((await POST(request(owner))).status).toBe(200);
  expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: "active" }), { onConflict: "endpoint" });
  expect(mocks.review).toHaveBeenCalledWith(undefined, "active");
  expect(mocks.incoming).toHaveBeenCalledWith("active");
});
