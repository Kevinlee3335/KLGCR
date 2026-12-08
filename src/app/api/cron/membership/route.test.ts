// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ db: vi.fn(), rpc: vi.fn(), enabled: vi.fn(), dates: vi.fn(), deliver: vi.fn(), deposits: vi.fn(), reports: vi.fn(), evidence: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.db }));
vi.mock("@/lib/membership", () => ({ membershipEnabled: mocks.enabled, reminderDates: mocks.dates }));
vi.mock("@/lib/membership-email", () => ({ deliverMembershipEmails: mocks.deliver }));
vi.mock("@/lib/deposit-documents", () => ({ retryDepositDocuments: mocks.deposits }));
vi.mock("@/lib/gym-report-delivery", () => ({ deliverDueGymReports: mocks.reports }));
vi.mock("@/lib/gym-payment-evidence-delivery", () => ({ deliverDueGymPaymentEvidenceDeliveries: mocks.evidence }));
import { GET } from "./route";
const request = (authorized = true) => new NextRequest("https://example.test/api/cron/membership", { headers: authorized ? { authorization: "Bearer cron-secret" } : {} });
type Operation = [string, ...unknown[]];
let queries: { table: string; operations: Operation[] }[];
const pool = [{ id: "resident", member_type: "resident", status: "active", expires_on: "2026-12-31" }, { id: "outsider", member_type: "outsider", status: "active", expires_on: "2026-12-31" }];
function from(table: string) {
  const record = { table, operations: [] as Operation[] }; queries.push(record);
  const q: Record<string, unknown> = {};
  for (const method of ["select", "eq", "lt", "order", "range", "update", "upsert"]) q[method] = (...args: unknown[]) => { record.operations.push([method, ...args]); return q; };
  q.then = (resolve: (value: unknown) => unknown) => {
    const rows = pool.filter(row => record.operations.every(([method, field, value]) => method !== "eq" || row[field as keyof typeof row] === value));
    return Promise.resolve({ data: table === "memberships" ? rows : null, error: null }).then(resolve);
  };
  return q;
}
beforeEach(() => {
  vi.clearAllMocks(); queries = [];
  vi.stubEnv("CRON_SECRET", "cron-secret");
  mocks.enabled.mockReturnValue(true);
  mocks.dates.mockReturnValue({ day: "2026-12-29", nextMonth: "2027-01-01", reminderDue: true });
  mocks.rpc.mockResolvedValue({ data: 1, error: null });
  mocks.db.mockReturnValue({ from, rpc: mocks.rpc });
  mocks.deliver.mockResolvedValue(0); mocks.deposits.mockResolvedValue({ attempted: 0, sent: 0 });
  mocks.reports.mockResolvedValue(undefined); mocks.evidence.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("preserved membership cron", () => {
  it("queues the existing pre-expiry notice only for Residence members", async () => {
    expect((await GET(request())).status).toBe(200);
    const selection = queries.find(query => query.table === "memberships")!;
    expect(selection.operations).toContainEqual(["eq", "member_type", "resident"]);
    const upsert = queries.flatMap(query => query.operations).find(operation => operation[0] === "upsert")!;
    expect(upsert[1]).toEqual([{ member_id: "resident", event_key: "reminder:resident:2027-01-01", kind: "reminder", period_start: "2027-01-01" }]);
    expect(upsert[2]).toEqual({ onConflict: "event_key", ignoreDuplicates: true });
    expect(mocks.deliver).toHaveBeenCalledOnce();
    expect(mocks.deposits).toHaveBeenCalledOnce();
    expect(mocks.reports).toHaveBeenCalledOnce();
    expect(mocks.evidence).toHaveBeenCalledOnce();
  });
  it("retains report, receipt and approval retry work outside the pre-expiry reminder dates", async () => {
    mocks.dates.mockReturnValue({ day: "2026-12-08", nextMonth: "2027-01-01", reminderDue: false });
    expect((await GET(request())).status).toBe(200);
    expect(queries.some(query => query.table === "memberships")).toBe(false);
    expect(queries.flatMap(query => query.operations).some(operation => operation[0] === "upsert")).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith("generate_due_membership_committee_reports");
    expect(mocks.deliver).toHaveBeenCalledOnce();
    expect(mocks.deposits).toHaveBeenCalledOnce();
    expect(mocks.reports).toHaveBeenCalledOnce();
    expect(mocks.evidence).toHaveBeenCalledOnce();
  });
  it("uses the same event key on another invocation instead of another reminder identity", async () => {
    await GET(request()); await GET(request());
    const writes = queries.flatMap(query => query.operations).filter(operation => operation[0] === "upsert");
    expect(writes).toHaveLength(2);
    expect(writes[0][1]).toEqual(writes[1][1]);
  });
  it("rejects unauthorized cron calls before queueing or existing business retries", async () => {
    expect((await GET(request(false))).status).toBe(401);
    expect(mocks.db).not.toHaveBeenCalled();
    expect(mocks.deliver).not.toHaveBeenCalled();
    expect(mocks.reports).not.toHaveBeenCalled();
  });
  it("respects disabled membership before business work", async () => {
    mocks.enabled.mockReturnValue(false);
    expect(await (await GET(request())).json()).toEqual({ skipped: true });
    expect(mocks.db).not.toHaveBeenCalled();
  });
});
