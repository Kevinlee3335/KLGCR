// @vitest-environment node
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dispatchFlexInspectionMail, retryQueuedFlexInspectionMail, flexInspectionMailConnection } from "./flex-inspection-mail";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  claim: vi.fn(),
  filter: vi.fn(),
  save: vi.fn(),
  update: vi.fn(),
  gateway: vi.fn(),
  inspection: vi.fn(),
  render: vi.fn(),
  config: vi.fn(),
  queue: vi.fn(),
  cutoff: vi.fn(),
  defects: vi.fn(),
  groups: vi.fn(),
  upload: vi.fn(),
  download: vi.fn(),
  list: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/lib/billing-mail", () => ({ gmailGateway: mocks.gateway }));
vi.mock("@/lib/flex-inspection-store", () => ({ loadFlexInspectionForReport: mocks.inspection }));
vi.mock("@/lib/flex-inspection-catalog", () => ({ loadFlexGroups: mocks.groups }));
vi.mock("@/lib/flex-reports/generate", () => ({ generateFlexInspectionReportPack: mocks.render }));

const period = "2026-11";
const pinnedRecipient = "inspection-fixture@flex.com";
const cc = ["inspection-fixture-cc1@flex.com", "inspection-fixture-cc2@flex.com"];
const sender = "klgcr.noreply@gmail.com";
const sentAt = "2026-11-16T07:00:00Z";
const inspection = { period, completedAt: sentAt, inspectionDate: `${period}-11`, inspectedByName: "Fixture Inspector", exceptions: {} };
const inspectorSignature = { strokes: [[[0.1, 0.2], [0.3, 0.4]]] };
const cap = { ok: true, sender, contract: 2, capabilities: ["combinedPdf", "cc", "idempotency", "sha256", "status"] };
const missing = (key = `flex-inspection_${period}`) => ({ ok: true, status: "missing", sender, to: pinnedRecipient, cc, key });
const group = { report: "emergency-light", units: [{ id: "emergency-light-d-g20-1" }] };
let pdf: Uint8Array;
let sha256: string;
let archived: Uint8Array | null;


beforeEach(async () => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(sentAt));
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("KLGCR_FLEX_MAIL_RECIPIENTS", JSON.stringify({ to: pinnedRecipient, cc }));
  const doc = await PDFDocument.create();
  for (let i = 0; i < 3; i++) doc.addPage().drawText(`Fixture report ${i + 1}`);
  pdf = await doc.save();
  sha256 = createHash("sha256").update(pdf).digest("hex");
  archived = null;
  mocks.groups.mockResolvedValue([group]);
  mocks.defects.mockResolvedValue({ data: [], error: null });
  mocks.list.mockImplementation(async () => ({ data: archived ? [{ name: "flex-delivery.pdf" }] : [], error: null }));
  mocks.download.mockImplementation(async () => ({ data: new Blob([Buffer.from(archived!)]), error: null }));
  mocks.upload.mockImplementation(async (_path, bytes: Buffer) => {
    archived = new Uint8Array(bytes);
    return { error: null };
  });
  const queue = {
    lte: (...args: unknown[]) => {
      mocks.cutoff(...args);
      return queue;
    },
    not: () => queue,
    neq: () => queue,
    or: () => queue,
    order: () => queue,
    limit: mocks.queue,
  };
  mocks.admin.mockImplementation(() => ({
    rpc: (...args: unknown[]) => ({ maybeSingle: () => mocks.claim(...args) }),
    storage: { from: () => ({ list: mocks.list, download: mocks.download, upload: mocks.upload }) },
    from: (table: string) => ({
      select: (columns: string) => table === "flex_inspection_reviews" ? queue : table === "fire_safety_inspection_defects" ? ({
        eq: () => ({ eq: mocks.defects }),
      }) : ({
        eq: (key: string, value: boolean) => ({
          maybeSingle: () => mocks.config({ table, columns, key, value }),
        }),
      }),
      update: (value: Record<string, unknown>) => {
        mocks.update(value);
        const query = {
          eq(key: string, value: string) {
            mocks.filter(key, value);
            return query;
          },
          select: () => ({ maybeSingle: mocks.save }),
        };
        return query;
      },
    }),
  }));
  mocks.claim.mockResolvedValue({
    data: { period, recipient: pinnedRecipient, kevin_verified_at: sentAt, fikri_verified_at: sentAt },
    error: null,
  });
  mocks.inspection.mockImplementation(async (month: string) => ({ inspection: { ...inspection, period: month, inspectionDate: `${month}-11` }, inspectorId: "genuine-fixture-id", inspectorSignature }));
  mocks.render.mockResolvedValue(pdf);
  mocks.save.mockResolvedValue({ data: { period }, error: null });
  mocks.gateway.mockImplementation(async ({ action, key }: { action: string; key?: string }) =>
    action === "flex-inspection-capabilities" ? cap
      : action === "flex-inspection-status" ? missing(key)
      : { ok: true, status: "sent", sender, to: pinnedRecipient, cc, sentAt, key, sha256 },
  );
});

it("loads the exact approved To and CC from private production settings", async () => {
  vi.stubEnv("KLGCR_FLEX_MAIL_RECIPIENTS", undefined);
  mocks.config.mockResolvedValue({
    data: { recipients: { to: pinnedRecipient, cc } }, error: null,
  });

  await dispatchFlexInspectionMail(period);

  expect(mocks.config).toHaveBeenCalledWith({
    table: "flex_inspection_mail_config", columns: "recipients", key: "id", value: true,
  });
  expect(mocks.gateway).toHaveBeenCalledWith(expect.objectContaining({
    action: "flex-inspection-send", to: pinnedRecipient, cc,
  }), 25_000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("does not read or claim outbound mail from preview", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  await dispatchFlexInspectionMail(period);
  await retryQueuedFlexInspectionMail();
  expect(mocks.admin).not.toHaveBeenCalled();
  expect(mocks.gateway).not.toHaveBeenCalled();
});

it("does not claim a delivery with fewer than two CC contacts or with duplicate or non-Flex addresses", async () => {
  for (const recipients of [
    { to: pinnedRecipient, cc: cc.slice(0, 1) },
    { to: pinnedRecipient, cc: [pinnedRecipient.toUpperCase(), cc[1]] },
    { to: pinnedRecipient, cc: [cc[0], "someone@example.test"] },
  ]) {
    vi.stubEnv("KLGCR_FLEX_MAIL_RECIPIENTS", JSON.stringify(recipients));
    await dispatchFlexInspectionMail(period);
    await retryQueuedFlexInspectionMail();
  }
  expect(mocks.admin).not.toHaveBeenCalled();
  expect(mocks.gateway).not.toHaveBeenCalled();
});

it("does not load or send the PDFs before any verification", async () => {
  mocks.claim.mockResolvedValueOnce({ data: null, error: null });
  await dispatchFlexInspectionMail(period);
  expect(mocks.inspection).not.toHaveBeenCalled();
  expect(mocks.gateway).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});

it("does not claim a verified inspection before its scheduled Malaysia date", async () => {
  await dispatchFlexInspectionMail("2027-02", new Date("2027-02-04T15:59:59Z"));
  expect(mocks.admin).not.toHaveBeenCalled();
  expect(mocks.gateway).not.toHaveBeenCalled();
});

it("only loads due reports in the retry queue before and at the local send date", async () => {
  mocks.queue.mockResolvedValue({ data: [], error: null });
  await retryQueuedFlexInspectionMail(new Date("2027-02-04T15:59:59Z"));
  await retryQueuedFlexInspectionMail(new Date("2027-02-04T16:00:00Z"));
  expect(mocks.cutoff.mock.calls).toEqual([["period", "2027-01"], ["period", "2027-02"]]);
});

it("allows a verified report to be dispatched immediately on its scheduled Malaysia date", async () => {
  const holidayPeriod = "2027-02";
  mocks.claim.mockResolvedValueOnce({
    data: { period: holidayPeriod, recipient: pinnedRecipient, kevin_verified_at: sentAt, fikri_verified_at: sentAt },
    error: null,
  });
  await dispatchFlexInspectionMail(holidayPeriod, new Date("2027-02-04T16:00:00Z"));
  expect(mocks.gateway).toHaveBeenCalledWith(expect.objectContaining({
    action: "flex-inspection-send", key: "flex-inspection_2027-02",
  }), 25_000);
});

it("uses the approved To and both CC addresses and keeps one delivery key across retries", async () => {
  mocks.save.mockResolvedValueOnce({ data: null, error: Error("temporary db error") });
  await expect(dispatchFlexInspectionMail(period)).rejects.toThrow("Unable to save");
  await dispatchFlexInspectionMail(period);
  const claim = mocks.claim.mock.calls[1][1];
  expect(mocks.claim).toHaveBeenCalledWith("claim_flex_inspection_mail", {
    p_period: period, p_claim_token: expect.any(String), p_recipient: pinnedRecipient,
  });
  expect(claim.p_claim_token).not.toBe(mocks.claim.mock.calls[0][1].p_claim_token);
  const [first, second] = mocks.gateway.mock.calls.map(([request]) => request)
    .filter(request => request.action === "flex-inspection-send");
  expect(second).toEqual(first);
  expect(mocks.upload).toHaveBeenCalledTimes(1);
  expect(mocks.render).toHaveBeenCalledTimes(1);
  expect(second).toMatchObject({
    action: "flex-inspection-send", from: sender, to: pinnedRecipient, cc,
    key: "flex-inspection_2026-11",
    fileName: "Flex-Fire-Safety-Inspection-2026-11.pdf",
    pdfBase64: Buffer.from(pdf).toString("base64"), sha256, contract: 2,
  });
  expect(mocks.update).toHaveBeenLastCalledWith({
    status: "sent", sent_at: sentAt, error: null, claim_token: null, locked_until: null,
  });
  expect(mocks.filter).toHaveBeenLastCalledWith("claim_token", claim.p_claim_token);
});

it("records an uncertain outcome when the gateway may have accepted the email", async () => {
  mocks.gateway.mockResolvedValueOnce(cap).mockResolvedValueOnce(missing()).mockRejectedValueOnce(Error("timeout"));
  await dispatchFlexInspectionMail(period);
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: "uncertain", sent_at: null }));
});

it("stops before sending if the configured gateway does not support CC", async () => {
  mocks.gateway.mockResolvedValueOnce({
    ok: true, sender, capabilities: ["combinedPdf", "idempotency"],
  });
  await dispatchFlexInspectionMail(period);
  expect(mocks.gateway).toHaveBeenCalledTimes(1);
  expect(mocks.render).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", sent_at: null }));
});

it("requires delivery confirmation for both CC addresses", async () => {
  mocks.gateway.mockResolvedValueOnce(cap).mockResolvedValueOnce(missing()).mockResolvedValueOnce({
    ok: true, status: "sent", key: "flex-inspection_2026-11", sender, to: pinnedRecipient, cc: [], sentAt, sha256,
  });
  await dispatchFlexInspectionMail(period);
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: "uncertain", sent_at: null }));
});


it("never claims the manually delivered December report even if it appears in the queue", async () => {
  await dispatchFlexInspectionMail("2026-12", new Date("2026-12-31T04:00:00Z"));
  mocks.queue.mockResolvedValueOnce({ data: [{ period: "2026-12" }], error: null });
  await retryQueuedFlexInspectionMail(new Date("2026-12-31T04:00:00Z"));
  expect(mocks.claim).not.toHaveBeenCalled();
  expect(mocks.gateway).not.toHaveBeenCalled();
});

it("requires the actual captured inspector signature; an unsigned report is never generated or sent", async () => {
  mocks.inspection.mockResolvedValueOnce({ inspection, inspectorId: "genuine-fixture-id", inspectorSignature: undefined });
  await dispatchFlexInspectionMail(period);
  expect(mocks.render).not.toHaveBeenCalled();
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", error: expect.stringContaining("genuine captured signature") }));
});

it("blocks an omitted supplemental external fault instead of silently marking it good", async () => {
  mocks.defects.mockResolvedValueOnce({ data: [{ unit_id: group.units[0].id, report: group.report }], error: null });
  await dispatchFlexInspectionMail(period);
  expect(mocks.render).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", error: expect.stringContaining("verified revision") }));
});

it("allows linked faults already present in the genuine signed snapshot", async () => {
  mocks.inspection.mockResolvedValue({ inspection: { ...inspection, exceptions: { [group.units[0].id]: "Fault recorded" } }, inspectorId: "genuine-fixture-id", inspectorSignature });
  mocks.defects.mockResolvedValue({ data: [{ unit_id: group.units[0].id, report: group.report }], error: null });
  await dispatchFlexInspectionMail(period);
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: "sent", sent_at: sentAt }));
});

it("checks for supplemental faults again before sending the archived file", async () => {
  mocks.defects.mockResolvedValueOnce({ data: [], error: null })
    .mockResolvedValueOnce({ data: [{ unit_id: group.units[0].id, report: group.report }], error: null });
  await dispatchFlexInspectionMail(period);
  expect(mocks.upload).toHaveBeenCalledOnce();
  expect(mocks.gateway).toHaveBeenCalledTimes(2);
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", error: expect.stringContaining("verified revision") }));
});

it("rejects malformed and incomplete PDFs before archive or email", async () => {
  const one = await PDFDocument.create();
  one.addPage().drawText("Only one report");
  for (const invalid of [new Uint8Array([37, 80, 68, 70, 45]), await one.save()]) {
    mocks.render.mockResolvedValueOnce(invalid);
    await dispatchFlexInspectionMail(period);
  }
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(mocks.gateway.mock.calls.every(([r]) => r.action !== "flex-inspection-send")).toBe(true);
  expect(mocks.update).toHaveBeenLastCalledWith(expect.objectContaining({ status: "failed" }));
});

it("does not send if the immutable PDF cannot be archived", async () => {
  mocks.upload.mockResolvedValueOnce({ error: Error("storage unavailable") });
  await dispatchFlexInspectionMail(period);
  expect(mocks.gateway).toHaveBeenCalledTimes(2);
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
});

it("checks a prior sent receipt and exact archived hash without generating or sending another PDF", async () => {
  archived = pdf;
  mocks.gateway.mockResolvedValueOnce(cap).mockResolvedValueOnce({ ...missing(), status: "sent", sentAt, sha256 });
  await dispatchFlexInspectionMail(period);
  expect(mocks.inspection).not.toHaveBeenCalled();
  expect(mocks.gateway).toHaveBeenCalledTimes(2);
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: "sent", sent_at: sentAt }));
});

it("does not resend an uncertain prior send, missing archive or mismatched hash", async () => {
  archived = pdf;
  for (const prior of [
    { ...missing(), ok: false, status: "uncertain" },
    { ...missing(), status: "sent", sentAt, sha256: "0".repeat(64) },
  ]) {
    mocks.gateway.mockResolvedValueOnce(cap).mockResolvedValueOnce(prior);
    await dispatchFlexInspectionMail(period);
    expect(mocks.update).toHaveBeenLastCalledWith(expect.objectContaining({ status: "uncertain" }));
  }
  expect(mocks.render).not.toHaveBeenCalled();
  expect(mocks.gateway.mock.calls.every(([r]) => r.action !== "flex-inspection-send")).toBe(true);
});


it("performs a read-only readiness check with exact CC, archive and next-month key, never sending", async () => {
  vi.setSystemTime(new Date("2026-12-31T04:00:00Z"));
  expect(await flexInspectionMailConnection()).toEqual({ ready: true, code: "connected", contract: 2, ccCount: 2, privateArchiveRead: true, deliveryStatusCheck: true });
  expect(mocks.gateway.mock.calls.map(([r]) => r.action)).toEqual(["flex-inspection-capabilities", "flex-inspection-status"]);
  expect(mocks.gateway.mock.calls[1][0]).toMatchObject({ key: "flex-inspection_2027-01", to: pinnedRecipient, cc });
  expect(mocks.claim).not.toHaveBeenCalled();
  expect(mocks.upload).not.toHaveBeenCalled();
});
it("does not access the live gateway or archive from preview readiness checks", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  expect(await flexInspectionMailConnection()).toEqual({ ready: false, code: "production_only" });
  expect(mocks.gateway).not.toHaveBeenCalled();
  expect(mocks.admin).not.toHaveBeenCalled();
});
