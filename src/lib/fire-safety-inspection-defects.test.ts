import { expect, it } from "vitest";
import { fireSafetyInspectionSource } from "./fire-safety-inspection-defects";

it("links each exact fire safety source back to its inspection month and scope", () => {
  expect(fireSafetyInspectionSource("fire-inspection:ab:2026-11:ab-hose-reel-a-b6-1"))
    .toEqual({ scope: "ab", period: "2026-11", unitId: "ab-hose-reel-a-b6-1", label: "Block A & B · 2026-11",
      href: "/flex-inspections?scope=ab&period=2026-11" });
  expect(fireSafetyInspectionSource("fire-inspection:cd:2026-12:cd-hose-reel-c-b1-1")?.href)
    .toBe("/flex-inspections?scope=cd&period=2026-12");
  expect(fireSafetyInspectionSource("fire-inspection:cd:2026-11:fire-c-A5-1"))
    .toMatchObject({ scope: "cd", period: "2026-11", unitId: "fire-c-A5-1", href: "/flex-inspections?scope=cd&period=2026-11" });
});

it("does not turn other intake references, malformed sources or external URLs into links", () => {
  for (const value of [null, undefined, "", "google-form:123", "https://example.test", "fire-inspection:ef:2026-11:unit",
    "fire-inspection:ab:2026-13:unit", "fire-inspection:ab:2026-11:", "fire-inspection:ab:2026-11:unit/../../admin",
    "fire-inspection:cd:2026-11:unit?next=https://example.test"]) {
    expect(fireSafetyInspectionSource(value)).toBeNull();
  }
});
