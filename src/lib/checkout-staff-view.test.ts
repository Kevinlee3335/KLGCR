import { describe, expect, it } from "vitest";
import { checkoutStaffDefects, checkoutStaffHistoryNotes, checkoutStaffNotes, checkoutStaffPhotos, hasCheckoutMaintenanceFindings } from "./checkout-staff-view";

const cleanerDescriptions = ["Fan dirty", "Toilet dirty", "Floor dirty", "WC dirty", "Sink dirty", "Curtain dirty", "Floor trap dirty", "Table dirty", "Door dirty", "Wardrobe dirty", "Bed dirty"];
const defects = [
  ...cleanerDescriptions.map((description, i) => ({ id: `clean-${i}`, description, utmspace_pdf_source: { sourceId: `DF-${i}` } })),
  { id: "repair", description: "Sink leaking", utmspace_pdf_source: { sourceId: "DF-repair" } },
  { id: "ceiling", description: "Ceiling moldy" },
  { id: "wall", description: "Wall stain" },
  { id: "window", description: "Window dirty" },
];

describe("check-out staff visibility", () => {
  it("projects the exact eleven cleaner findings without changing source records", () => {
    const original = JSON.stringify(defects);
    expect(checkoutStaffDefects(defects, "maintenance_staff").map(d => d.id)).toEqual(["repair", "ceiling", "wall", "window"]);
    expect(checkoutStaffDefects(defects, "cleaner")).toEqual(defects);
    expect(JSON.stringify(defects)).toBe(original);
  });
  it("removes cleaner lines from room notes but preserves unknown maintenance notes and compound faults", () => {
    const notes = [...cleanerDescriptions, "- FAN DIRTY!", "2. Floor trap dirty", "Ceiling dirty", "Wall dirty", "Curtain dirty and torn", "Access with master key"].join("\n");
    expect(checkoutStaffNotes(notes, "maintenance_staff")).toBe("Ceiling dirty\nWall dirty\nCurtain dirty and torn\nAccess with master key");
    expect(checkoutStaffNotes(notes, "cleaner")).toBe(notes);
    expect(checkoutStaffNotes("Fan dirty\nNo Defect", "maintenance_staff")).toBeNull();
  });
  it("keeps audit event labels while suppressing whole-room snapshots for both staff roles", () => {
    for (const role of ["maintenance_staff", "cleaner"] as const) {
      for (const action of ["pdf_english_title_synchronized", "pdf_wording_corrected", "cleaning_only_reclassified", "confirmed_wording_and_cleaner_scope"]) {
        expect(checkoutStaffHistoryNotes(action, '{"oldRoomNotes":"Fan dirty","newRoomNotes":"Ceiling moldy"}', role)).toBeNull();
      }
    }
    expect(checkoutStaffHistoryNotes("record_created", "UTMSPACE PDF imported: Fan dirty report.pdf. 11 defects", "maintenance_staff")).toBe("UTMSPACE report imported.");
    expect(checkoutStaffHistoryNotes("rectification_completed", "Fan dirty\nReplaced leaking tap", "maintenance_staff")).toBe("Replaced leaking tap");
    expect(checkoutStaffHistoryNotes("rectification_completed", "Replaced leaking tap", "maintenance_staff")).toBe("Replaced leaking tap");
  });
  it("hides structured audit data for all staff actions without widening access or dropping operational notes", () => {
    const audit = JSON.stringify({ reason: "Maintenance accepted; pending cleaning.", beforeRoom: { id: "private" }, afterRoom: { id: "private" } });
    for (const role of ["maintenance_staff", "cleaner"] as const) {
      expect(checkoutStaffHistoryNotes("maintenance_accepted_pending_cleaner", audit, role)).toBeNull();
      expect(checkoutStaffHistoryNotes("unknown_action", '{"beforeRoom": {', role)).toBeNull();
      expect(checkoutStaffHistoryNotes("unknown_action", '[1e3,{"private":"old room"}]', role)).toBeNull();
      expect(checkoutStaffHistoryNotes("rectification_completed", "[Inspection] Replaced leaking tap", role)).toBe("[Inspection] Replaced leaking tap");
    }
  });
  it("removes generated task/profile identifiers only after existing role filtering", () => {
    const id = "53c17bf5-6dc4-4324-a549-9336050300ed";
    for (const role of ["maintenance_staff", "cleaner"] as const) {
      expect(checkoutStaffHistoryNotes("bulk_assigned", "maintenance assigned to " + id, role)).toBe("Maintenance assigned.");
      expect(checkoutStaffHistoryNotes("painting_defects_rectified", "Painting task " + id + " (GW): 4 matching defects rectified.", role)).toBe("4 matching defects rectified (Painting / General Worker).");
      expect(checkoutStaffHistoryNotes("cleaning_completed", "A509 sudah kemas", role)).toBe("A509 sudah kemas");
    }
  });
  it("keeps assigned Cleaner evidence whole but signs only attributable repair or generic completion evidence for Maintenance", () => {
    const photos = [
      ...cleanerDescriptions.map((_, i) => ({ id: `hidden-${i}`, kind: "inspection", defect_id: `clean-${i}` })),
      { id: "legacy-clean", kind: "inspection", utmspace_pdf_source: { sourceId: "DF-0" } },
      { id: "repair", kind: "inspection", defect_id: "repair" },
      { id: "legacy-repair", kind: "inspection", utmspace_pdf_source: { sourceId: "DF-repair" } },
      { id: "generic-inspection", kind: "inspection" },
      { id: "generic-completion", kind: "completion" },
      { id: "cleaner-completion", kind: "cleaning" },
      { id: "conflicting-link", kind: "completion", defect_id: "repair", utmspace_pdf_source: { sourceId: "DF-0" } },
    ];
    expect(checkoutStaffPhotos(photos, defects, "maintenance_staff").map(p => p.id)).toEqual(["repair", "legacy-repair", "generic-completion"]);
    expect(checkoutStaffPhotos(photos, defects, "cleaner")).toEqual(photos);
    expect(checkoutStaffPhotos([{ kind: "inspection" }], [{ description: "Tap leaking" }], "maintenance_staff")).toHaveLength(1);
    expect(checkoutStaffPhotos([{ kind: "inspection" }], [], "maintenance_staff", "- Fan dirty")).toHaveLength(0);
    expect(checkoutStaffPhotos([{ kind: "inspection" }], [], "maintenance_staff", null, false)).toHaveLength(0);
  });
  it("retains compound faults and excludes cleaning-only rooms from maintenance counts", () => {
    expect(hasCheckoutMaintenanceFindings(defects, "Fan dirty")).toBe(true);
    expect(hasCheckoutMaintenanceFindings(defects.slice(0, cleanerDescriptions.length), "Fan dirty")).toBe(false);
    expect(hasCheckoutMaintenanceFindings([], "Sink dirty")).toBe(false);
    expect(hasCheckoutMaintenanceFindings([], "Sink dirty and leaking")).toBe(true);
    for (const description of ["Door dirty and broken", "Wardrobe dirty and broken", "Bed dirty and torn"]) {
      expect(checkoutStaffDefects([{ description }], "maintenance_staff")).toEqual([{ description }]);
      expect(checkoutStaffPhotos([{ kind: "inspection", defect_id: "compound" }], [{ id: "compound", description }], "maintenance_staff")).toHaveLength(1);
    }
    expect(hasCheckoutMaintenanceFindings([{ description: "Fan dirty" }], "Fan dirty\nWindow broken")).toBe(true);
  });
});


describe("UTM SPACE reference work remains outside staff forms", () => {
  const findings = [
    { id: "external", description: "Wardrobe moldy", work_scope: "utmspace_reference", utmspace_pdf_source: {sourceId:"DF-external"} },
    { id: "local", description: "Chair missing", work_scope: "maintenance" },
    { id: "unknown", description: "Table moldy" },
    { id: "mixed", description: "Bookshelf broken", work_scope: "maintenance" },
    { id: "cleaning", description: "Wardrobe dirty", work_scope: "housekeeping" },
  ];
  it("retains local, unknown and mixed repairs and all eleven dirty cleaner work", () => {
    expect(checkoutStaffDefects(findings, "maintenance_staff").map(d=>d.id)).toEqual(["local","unknown","mixed"]);
    expect(checkoutStaffDefects(findings, "cleaner").map(d=>d.id)).toEqual(["local","unknown","mixed","cleaning"]);
    expect(hasCheckoutMaintenanceFindings([findings[0]], "Wardrobe moldy")).toBe(false);
    expect(hasCheckoutMaintenanceFindings([findings[0]], "Wardrobe moldy\nTable moldy")).toBe(true);
  });
  it("removes only exact source-note references and keeps operational duplicates", () => {
    const notes = "Wardrobe moldy\nChair missing\nTable moldy\nWardrobe dirty";
    expect(checkoutStaffNotes(notes, "maintenance_staff", findings)).toBe("Chair missing\nTable moldy");
    expect(checkoutStaffNotes(notes, "cleaner", findings)).toBe("Chair missing\nTable moldy\nWardrobe dirty");
    expect(checkoutStaffNotes("Wardrobe moldy", "maintenance_staff", [...findings,{description:"Wardrobe moldy",work_scope:"maintenance"}])).toBe("Wardrobe moldy");
  });
  it("hides direct and legacy-source reference photos before signing for either staff role", () => {
    const photos = [{id:"direct",kind:"inspection",defect_id:"external"},{id:"legacy",kind:"inspection",utmspace_pdf_source:{sourceId:"DF-external"}},{id:"local",kind:"inspection",defect_id:"local"},{id:"unknown-photo",kind:"inspection"},{id:"done",kind:"completion"}];
    for (const role of ["maintenance_staff","cleaner"] as const) expect(checkoutStaffPhotos(photos,findings,role).map(p=>p.id)).toEqual(["local","done"]);
  });
});


describe("split ceiling cobweb report", () => {
  const split = [
    {id:"hole",description:"Ceiling hole",work_scope:"maintenance",utmspace_pdf_source:{sourceId:"DF-2026-1255"}},
    {id:"web",description:"Cobwebs on ceiling",work_scope:"housekeeping",utmspace_pdf_source:{sourceId:"DF-2026-1255",splitFromDefectId:"hole"}},
  ];
  it("retains the repair photo and excludes its linked cleaner reference from Maintenance", () => {
    const photos = [
      {id:"hole-photo",defect_id:"hole",kind:"inspection",utmspace_pdf_source:{sourceId:"DF-2026-1255"}},
      {id:"web-photo",defect_id:"web",kind:"inspection",utmspace_pdf_source:{sourceId:"DF-2026-1255"}},
      {id:"ambiguous-photo",kind:"inspection",utmspace_pdf_source:{sourceId:"DF-2026-1255"}},
    ];
    expect(checkoutStaffDefects(split,"maintenance_staff").map(d=>d.id)).toEqual(["hole"]);
    expect(checkoutStaffNotes("Cobwebs on ceiling\nCeiling hole","maintenance_staff",split)).toBe("Ceiling hole");
    expect(checkoutStaffPhotos(photos,split,"maintenance_staff").map(p=>p.id)).toEqual(["hole-photo"]);
    expect(checkoutStaffPhotos(photos,split,"cleaner")).toEqual(photos);
    expect(checkoutStaffDefects(split,"cleaner")).toEqual(split);
  });
  it("hides raw correction snapshots while retaining actual repair notes", () => {
    for(const role of ["maintenance_staff","cleaner"] as const){
      expect(checkoutStaffHistoryNotes("confirmed_wording_and_cleaner_scope",JSON.stringify({beforeRoom:{utmspace_defects:"ceiling spider net"},afterRoom:{utmspace_defects:"Cobwebs on ceiling"}}),role,split)).toBeNull();
      expect(checkoutStaffHistoryNotes("rectification_completed","Patched ceiling hole",role,split)).toBe("Patched ceiling hole");
    }
  });
});
