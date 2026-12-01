import { describe, expect, it } from "vitest";
import { getCheckoutDefectResponsibility } from "./checkout-defect-responsibility";
import { checkoutProgress, isRepairDefect, isUtmspaceReferenceDefect } from "./checkouts";

describe("checkout furniture work responsibility", () => {
  it.each([
    ["A", "A103", "Almari", "Wardrobe moldy"],
    ["B", "B101", "Inventori: Kerusi", "Chair missing"],
    ["B", "B317", "Katil", "Bed broken"],
    ["A", "A-103", "Almari pakaian", "Wardrobe moldy"],
  ])("retains known UTM SPACE repair findings as references for %s %s %s", (block, room, originalItem, description) => {
    const result = getCheckoutDefectResponsibility(block, room, { originalItem, description });
    expect(result).toMatchObject({ scope: "utmspace_reference", ownership: { status: "utmspace" }, needsOwnershipReview: false });
    expect(isUtmspaceReferenceDefect({ work_scope: result.scope })).toBe(true);
    expect(isRepairDefect({ description, work_scope: result.scope })).toBe(false);
  });
  it.each(["Bed dirty", "Wardrobe dirty", "Chair dirty"])("keeps the approved cleaning decision before ownership for %s", description => {
    const originalItem = description.startsWith("Bed") ? "Katil" : description.startsWith("Wardrobe") ? "Almari" : "Kerusi";
    const result = getCheckoutDefectResponsibility("B", "B101", { originalItem, description });
    // Chair dirty is outside the eleven approved categories and remains UTM repair/reference.
    expect(result.scope).toBe(description === "Chair dirty" ? "utmspace_reference" : "housekeeping");
  });
  it("keeps KLG, mixed and unknown furniture findings available for review", () => {
    expect(getCheckoutDefectResponsibility("A", "A104", { originalItem: "Almari", description: "Wardrobe moldy" })).toMatchObject({ scope: "maintenance", ownership: { status: "klg" }, needsOwnershipReview: false });
    expect(getCheckoutDefectResponsibility("A", "A103", { originalItem: "Rak buku", description: "Bookshelf broken" })).toMatchObject({ scope: "maintenance", ownership: { status: "mixed" }, needsOwnershipReview: true });
    expect(getCheckoutDefectResponsibility("A", "A103", { originalItem: "Meja", description: "Table moldy" })).toMatchObject({ scope: "maintenance", ownership: { status: "unknown" }, needsOwnershipReview: true });
    expect(getCheckoutDefectResponsibility("B", "B999", { originalItem: "Almari", description: "Wardrobe moldy" })).toMatchObject({ scope: "maintenance", needsOwnershipReview: true });
  });
  it("does not infer furniture ownership from an edited description or a forged scope", () => {
    const source = { originalItem: "Kebersihan Dinding", description: "Wardrobe moldy", work_scope: "utmspace_reference" };
    expect(getCheckoutDefectResponsibility("A", "A103", source)).toMatchObject({ scope: "maintenance", ownership: null });
    expect(getCheckoutDefectResponsibility("A", "A103", { originalItem: "Wardrobe broken", description: "Wardrobe moldy" })).toMatchObject({ scope: "maintenance", ownership: null });
  });
  it("keeps conflicting furniture items for review but accepts synonymous source item names", () => {
    const source = { originalItem: "Almari", description: "Wardrobe moldy", conflictingDetails: [{ originalItem: "Rak buku" }] };
    expect(getCheckoutDefectResponsibility("A", "A103", source)).toMatchObject({ scope: "maintenance", needsOwnershipReview: true });
    expect(getCheckoutDefectResponsibility("A", "A103", { ...source, conflictingDetails: [{ originalItem: "Almari pakaian" }] })).toMatchObject({ scope: "utmspace_reference", needsOwnershipReview: false });
  });
  it("keeps no-defect markers and the underlying source records unchanged", () => {
    const source = Object.freeze({ originalItem: "Almari", description: "No Defect" });
    expect(getCheckoutDefectResponsibility("A", "A103", source).scope).toBe("none");
    expect(source.description).toBe("No Defect");
    const defects = [{ description: "Wardrobe moldy", status: "open", work_scope: "utmspace_reference" }, { description: "Sink leaking", status: "open", work_scope: "maintenance" }];
    expect(checkoutProgress(defects)).toEqual({ total: 1, completed: 0, remaining: 1, percent: 0 });
    expect(defects[0].status).toBe("open");
  });
});
