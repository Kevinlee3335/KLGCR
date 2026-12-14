import {NextRequest} from 'next/server';
// Other scheduled dispatches must not consume the reminder fixture's database calls.
vi.mock('@/lib/compliance-expiry-reminders', () => ({ dispatchComplianceExpiryReminders: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/document-review-notifications', () => ({ dispatchDocumentReviewPushes: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/rental-automation', () => ({ ensureDueRentalInvoice: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/purchase-orders/dispatch',()=>({dispatchPendingPurchases:vi.fn().mockResolvedValue(undefined)}));
vi.mock('@/lib/purchase-orders/notifications',()=>({dispatchPoNotifications:vi.fn().mockResolvedValue(undefined)}));
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const notifyDailyTaskAssigned = vi.fn();
  const taskList = { select: vi.fn(), eq: vi.fn(), not: vi.fn(), is: vi.fn() };
  const claim = { update: vi.fn(), eq: vi.fn(), is: vi.fn(), select: vi.fn(), maybeSingle: vi.fn() };
  Object.values(taskList).forEach((method) => vi.mocked(method).mockReturnValue(taskList as never));
  taskList.not.mockImplementationOnce(() => taskList as never).mockImplementationOnce(() => Promise.resolve({ data: [{ id: 42, title: "Check pump room", assigned_to: "staff-id" }], error: null }) as never);
  Object.values(claim).forEach((method) => vi.mocked(method).mockReturnValue(claim as never));
  claim.maybeSingle.mockResolvedValue({ data: { id: 42 }, error: null });
  const db = {
    rpc: vi.fn().mockResolvedValue({ error: null }),
    from: vi.fn().mockImplementationOnce(() => taskList).mockImplementation(() => claim),
  };
  return { notifyDailyTaskAssigned, db };
});

vi.mock("@/lib/daily-task-notifications", () => ({ notifyDailyTaskAssigned: mocks.notifyDailyTaskAssigned }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => mocks.db) }));

vi.mock("../meeting-reminders/route", () => ({ GET: vi.fn(async () => new Response("{}", { status: 200 })) }));
import { GET } from "./route";

describe("daily task reminders", () => {
  it("creates the due task and sends one phone reminder without a numeric UUID field", async () => {
    const previousSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "test-secret";
    const response = await GET(new NextRequest("https://klgcr.example/api/cron/daily-task-reminders", { headers: { authorization: "Bearer test-secret" } }) as never);
    process.env.CRON_SECRET = previousSecret;

    expect(response.status).toBe(200);
    expect(mocks.db.rpc).toHaveBeenCalledWith("materialize_recurring_tasks", expect.objectContaining({ p_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
    expect(mocks.notifyDailyTaskAssigned).toHaveBeenCalledWith(expect.objectContaining({
      recipientId: "staff-id",
      title: "Check pump room",
      taskId: 42,
      reminder: true,
    }));
  });
});
