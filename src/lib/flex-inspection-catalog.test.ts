// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { CD_HOSE_REEL_GROUPS } from "./cd-hose-reel-catalog";
import { loadFlexGroups } from "./flex-inspection-catalog";
const mocks = vi.hoisted(() => ({ single: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  from: () => ({ select: () => ({ eq: () => ({ single: mocks.single }) }) }),
}) }));
const existing = { id: "fire-c-a5", report: "fire-extinguisher", block: "C", level: 1,
  location: "Wing A", quantity: 1, sourceCell: "A5", units: [{ id: "fire-c-a5-1", label: "Unit 1" }] };
beforeEach(() => mocks.single.mockReset());

it("preserves existing CD identifiers alongside the added hose reels", async () => {
  const groups = [existing, ...CD_HOSE_REEL_GROUPS];
  mocks.single.mockResolvedValue({ data: { groups }, error: null });
  expect(await loadFlexGroups()).toEqual(groups);
});
it("continues rejecting duplicate identifiers, inconsistent quantities and unsafe identifiers", async () => {
  for (const groups of [[existing, existing], [{ ...existing, quantity: 2 }],
    [{ ...existing, units: [{ id: "bad/id", label: "Unit 1" }] }]]) {
    mocks.single.mockResolvedValue({ data: { groups }, error: null });
    await expect(loadFlexGroups()).rejects.toThrow();
  }
});
