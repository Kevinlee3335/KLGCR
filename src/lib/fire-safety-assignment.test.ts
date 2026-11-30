// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { loadFireSafetyAssignmentDefect } from "./fire-safety-assignment";
const mocks = vi.hoisted(() => ({ admin: vi.fn(), single: vi.fn(), eq: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.eq.mockReturnValue({ single: mocks.single });
  mocks.admin.mockReturnValue({ from: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ eq: mocks.eq }) }) });
});
const complaint = { id: "complaint-id", source: "flex", source_reference: "fire-inspection:cd:2026-11:fire-c-A5-1", room_no: "Level 1 · Wing A · Unit 1" };
it("loads the immutable equipment and full remark for source findings only", async () => {
  const note = "X".repeat(500);
  mocks.single.mockResolvedValue({ data: { report: "hose-reel", remark: note }, error: null });
  expect(await loadFireSafetyAssignmentDefect(complaint)).toEqual({ item: "Hose Reel", note, location: complaint.room_no });
  expect(mocks.eq).toHaveBeenCalledWith("complaint_id", complaint.id);
  mocks.admin.mockClear();
  expect(await loadFireSafetyAssignmentDefect({ ...complaint, source: "manual" })).toBeUndefined();
  expect(await loadFireSafetyAssignmentDefect({ ...complaint, source_reference: null })).toBeUndefined();
  expect(mocks.admin).not.toHaveBeenCalled();
});
it("fails closed if original inspection metadata cannot be read", async () => {
  mocks.single.mockResolvedValue({ data: null, error: { message: "unavailable" } });
  await expect(loadFireSafetyAssignmentDefect(complaint)).rejects.toThrow("original inspection finding");
  mocks.single.mockResolvedValue({ data: { report: "constructor", remark: "Original finding" }, error: null });
  await expect(loadFireSafetyAssignmentDefect(complaint)).rejects.toThrow("original inspection finding");
});
