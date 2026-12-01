import { describe, expect, it } from "vitest";
import { checkoutOperationalNotes, hasOnlyNonRepairCheckoutNotes } from "./checkout-work-scope";

const external = { description: "Wardrobe moldy", work_scope: "utmspace_reference" };

describe("operational checkout source notes", () => {
  it("hides only exact known external lines while preserving source and unknown detail", () => {
    const notes = "1. WARDROBE   MOLDY\r\nFan dirty\nWardrobe moldy near leaking pipe\nWindow broken";
    const before = notes;
    expect(checkoutOperationalNotes(notes, [external])).toBe("Fan dirty\nWardrobe moldy near leaking pipe\nWindow broken");
    expect(notes).toBe(before);
    expect(hasOnlyNonRepairCheckoutNotes(notes, [external])).toBe(false);
  });

  it("keeps the line when matching wording is also our own or unclassified repair", () => {
    for (const work_scope of ["maintenance", undefined]) {
      const findings = [external, { description: "Wardrobe moldy", work_scope }];
      expect(checkoutOperationalNotes("Wardrobe moldy\nFan dirty", findings)).toBe("Wardrobe moldy\nFan dirty");
      expect(hasOnlyNonRepairCheckoutNotes("Wardrobe moldy\nFan dirty", findings)).toBe(false);
    }
  });

  it("allows proven reference-only and reference-plus-cleaning rooms into the existing cleaner path", () => {
    expect(checkoutOperationalNotes("• Wardrobe moldy", [external])).toBeNull();
    expect(hasOnlyNonRepairCheckoutNotes("• Wardrobe moldy", [external])).toBe(true);
    expect(hasOnlyNonRepairCheckoutNotes("Wardrobe moldy\nWardrobe dirty\nBed dirty", [external,
      { description: "Wardrobe dirty", work_scope: "housekeeping" },
      { description: "Bed dirty", work_scope: "housekeeping" }])).toBe(true);
    expect(hasOnlyNonRepairCheckoutNotes("No Defect", [])).toBe(true);
  });

  it("retains legacy, mixed, unknown and missing source safeguards", () => {
    expect(hasOnlyNonRepairCheckoutNotes("Wardrobe moldy", [])).toBe(false);
    expect(hasOnlyNonRepairCheckoutNotes("Wardrobe moldy\nTable moldy", [external])).toBe(false);
    expect(hasOnlyNonRepairCheckoutNotes("Wardrobe moldy\nUnknown", [external])).toBe(false);
    for (const notes of [null, undefined, "", " \r\n "]) expect(hasOnlyNonRepairCheckoutNotes(notes, [external])).toBe(false);
    for (const notes of ["1.", "•", "Wardrobe moldy\n1.", "Fan dirty\n-"]) {
      expect(hasOnlyNonRepairCheckoutNotes(notes, [external])).toBe(false);
    }
    expect(hasOnlyNonRepairCheckoutNotes("Fan dirty\n \n", [external])).toBe(true);
  });
});
