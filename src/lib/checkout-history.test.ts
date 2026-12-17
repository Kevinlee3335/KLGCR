import { describe, expect, it } from "vitest";
import { checkoutHistoryDisplayActivity, checkoutHistoryDisplayNote, checkoutHistoryReferencedStaffIds, isCheckoutHistoryStructuredNote } from "./checkout-history";
import { A706_OCCUPANCY_EXCEPTION_REMARK, CHECKOUT_OCCUPANCY_EXCEPTION_EVENT } from "./checkout-occupancy-exception";

const reason = "A706: Musty smell reassigned to housekeeping as confirmed. Original PM-2026-109 and DF-2026-1255 retained.";
const recordId = "53c17bf5-6dc4-4324-a549-9336050300ed";
const snapshot = JSON.stringify({
  reason,
  beforeRoom: { id: recordId, utmspace_defects: "previous work ".repeat(1000) },
  afterRoom: { id: recordId, utmspace_defects: "updated work ".repeat(1000) },
  beforeDefect: { id: recordId, work_scope: "maintenance" },
  afterDefect: { id: recordId, work_scope: "housekeeping" },
});

describe("check-out audit history display projection", () => {
  it.each([
    "pdf_wording_corrected",
    "confirmed_wording_and_cleaner_scope",
    "odour_reclassified_to_housekeeping",
    "maintenance_accepted_pending_cleaner",
    "confirmed_translation_correction",
    "odour reclassified to housekeeping",
  ])("displays the complete reason, not the snapshot, for %s", action => {
    expect(snapshot.length).toBeGreaterThan(10_000);
    const original = snapshot;
    expect(checkoutHistoryDisplayNote(action, snapshot)).toBe(reason);
    expect(snapshot).toBe(original);
  });

  it("retains normal notes, multiline explanations, prefixes, brackets and literal IDs", () => {
    for (const normal of [
      "",
      "Replaced leaking tap.",
      "  Repaired ceiling.\nPhoto retained.   ",
      "[Inspection] Window checked.",
      "[1] Repaired tap",
      "[12] Repaired tap",
      '"[Inspection] Window checked."',
      'The resident wrote "{please check the door}".',
      "UTMSPACE report imported: A706.pdf",
      "Reference number: " + recordId,
    ]) {
      expect(isCheckoutHistoryStructuredNote(normal)).toBe(false);
      expect(checkoutHistoryDisplayNote("note_updated", normal)).toBe(normal);
    }
    expect(checkoutHistoryDisplayNote("record_created", null)).toBeNull();
    expect(checkoutHistoryDisplayNote("confirmed_translation_correction", JSON.stringify({ reason: "Confirmed change.\nOriginal DF retained." }))).toBe("Confirmed change.\nOriginal DF retained.");
  });

  it("uses a compact safe fallback for unknown, malformed, array, double-encoded and oversized snapshots", () => {
    for (const payload of [
      snapshot,
      '{"beforeRoom":{"id":"' + recordId + '"}',
      { beforeRoom: { id: recordId } },
      [{ beforeRoom: { id: recordId } }],
      '[{"beforeRoom":{"id":"' + recordId + '"}}]',
      "[1e3, {\"private\": \"" + recordId + "\"}]",
      "[1e3]",
      "['private', {'private':'" + recordId + "'}",
      JSON.stringify(snapshot),
      JSON.stringify(JSON.stringify(snapshot)),
      Array.from({length:5}).reduce<string>(value => JSON.stringify(value), snapshot),
      '{"private":"' + "z".repeat(1_000_001),
    ]) {
      expect(isCheckoutHistoryStructuredNote(payload)).toBe(true);
      expect(checkoutHistoryDisplayNote("unknown_action", payload)).toBe("Audit update recorded.");
    }
    for (const payload of [
      "{broken",
      JSON.stringify({ beforeRoom: { id: recordId } }),
      JSON.stringify({ reason: { secret: recordId } }),
      JSON.stringify({ reason: JSON.stringify({ beforeRoom: { id: recordId } }) }),
      JSON.stringify({ reason: "[1e3, {\"private\": \"" + recordId + "\"}]" }),
      JSON.stringify({ reason: "z".repeat(1001) }),
      JSON.stringify({ reason: "" }),
      JSON.stringify(snapshot),
    ]) expect(checkoutHistoryDisplayNote("pdf_wording_corrected", payload)).toBe("Audit update recorded.");
  });

  it("removes internal UUIDs in structured reasons while retaining original PM/DF reference", () => {
    expect(checkoutHistoryDisplayNote("odour_reclassified_to_housekeeping", { reason: reason + " Internal " + recordId })).toBe(reason + " Internal [record reference]");
  });
});

describe("all-room check-out timeline generated notes", () => {
  const otherId = "00000000-0000-0000-0000-000000000002";
  const staffNames = new Map([[recordId, "Abdullah"], [otherId, "Ariffin"]]);
  const prefix = "English titles synchronized to the saved defect wording requested by Kevin. Descriptions and source findings unchanged.";
  it("shows canonical saved titles and DF references, never the raw audit array or internal IDs", () => {
    const entries = [
      {title:"Door handle loose",reason:"Saved wording",defectId:recordId,sourceId:"DF-2026-1434",previousTitle:"Previous title"},
      {title:"Table lamp not working",reason:"Saved wording",defectId:otherId,sourceId:"DF-2026-1435",previousTitle:"Previous title"},
    ];
    const notes = prefix + " " + JSON.stringify(entries);
    expect(checkoutHistoryDisplayActivity("pdf english title synchronized", notes)).toBe("English titles updated");
    expect(checkoutHistoryDisplayNote("pdf english title synchronized", notes)).toBe("English titles updated to Kevin’s confirmed wording. Descriptions and original findings unchanged. Updated: Door handle loose (DF-2026-1434); Table lamp not working (DF-2026-1435).");
    for (const malformed of [prefix + ' [{"defectId":"' + recordId, "Earlier English synchronization " + JSON.stringify(entries)]) {
      const result = checkoutHistoryDisplayNote("pdf_english_title_synchronized", malformed);
      expect(result).not.toContain(recordId);
      expect(result).not.toContain("defectId");
    }
  });
  it("uses only exact recorded historical staff IDs and names; doesn't invent a current or former assignee", () => {
    const maintenance = "maintenance assigned to " + recordId;
    const cleaner = "cleaner assigned to " + otherId;
    expect(checkoutHistoryDisplayActivity("bulk_assigned", maintenance)).toBe("Maintenance assigned");
    expect(checkoutHistoryDisplayActivity("bulk_assigned", cleaner)).toBe("Cleaner assigned");
    expect(checkoutHistoryReferencedStaffIds("bulk_assigned", maintenance)).toEqual([recordId]);
    expect(checkoutHistoryReferencedStaffIds("bulk_assigned", cleaner)).toEqual([otherId]);
    expect(checkoutHistoryDisplayNote("bulk_assigned", maintenance, staffNames)).toBe("Maintenance assigned to Abdullah.");
    expect(checkoutHistoryDisplayNote("bulk_assigned", cleaner, staffNames)).toBe("Cleaner assigned to Ariffin.");
    expect(checkoutHistoryDisplayNote("bulk_assigned", maintenance, new Map([[otherId, "Wrong person"]]))).toBe("Maintenance assigned.");
    expect(checkoutHistoryDisplayNote("bulk_assigned", cleaner)).toBe("Cleaner assigned.");
    expect(checkoutHistoryDisplayNote("bulk_assigned", maintenance, new Map([[recordId, "Staff " + otherId]]))).toBe("Maintenance assigned.");
    const manual = "Returned from cleaning (Ariffin) and assigned to Abdullah for repairs. Admin added omitted check-out defects.";
    expect(checkoutHistoryDisplayNote("bulk_assigned", manual, staffNames)).toBe(manual);
    expect(checkoutHistoryReferencedStaffIds("bulk_assigned", manual)).toEqual([]);
  });
  it.each([
    ["assignment_reset_requested","Prior assignment history retained. Previous assignee: ", "Abdullah", recordId],
    ["cleaning_only_reclassified","Cleaning-only; prior work retained. Previous assignee: ", "Abdullah", recordId],
    ["post_cleaning_followup_20261121","Follow-up inspection. Previous cleaner: ", "Ariffin", otherId],
    ["premature_cleaner_handover_corrected","Handover corrected; no painting completion recorded. Previous cleaner: ", "Ariffin", otherId],
  ])("keeps the operational decision for %s and resolves the historical staff reference only", (action,before,name,id) => {
    const after = ". Original assignment and work history retained.";
    const original = before + id + after;
    expect(checkoutHistoryReferencedStaffIds(action, original)).toEqual([id]);
    expect(checkoutHistoryDisplayNote(action, original, staffNames)).toBe(before + name + after);
    expect(checkoutHistoryDisplayNote(action, original)).toBe(before + "staff name unavailable" + after);
    expect(checkoutHistoryDisplayNote(action, original + " " + JSON.stringify({defectId:otherId}), staffNames)).toBe(before + name + after);
    expect(checkoutHistoryDisplayNote("rectification_completed", original, staffNames)).toBe(original);
  });
  it("shows the number of matching painting defects and a safe worker label, not the task UUID", () => {
    const n = "Painting task " + recordId + " (general worker): 4 matching defects rectified.";
    expect(checkoutHistoryDisplayActivity("painting_defects_rectified",n)).toBe("Painting defects rectified");
    expect(checkoutHistoryDisplayNote("painting_defects_rectified", n)).toBe("4 matching defects rectified (Painting / General Worker).");
    expect(checkoutHistoryReferencedStaffIds("painting_defects_rectified", n)).toEqual([]);
    expect(checkoutHistoryDisplayNote("painting_defects_rectified", "Painting task " + recordId + " (MEIMEI): 1 matching defects rectified.")).toBe("1 matching defect rectified (Painting / MEIMEI).");
    expect(checkoutHistoryDisplayNote("painting_defects_rectified", "Painting task " + recordId + " (" + otherId + "): 1 matching defects rectified.")).toBe("1 matching defect rectified during painting.");
    const manual = "Admin confirmed standalone Stain is included in the completed painting work.";
    expect(checkoutHistoryDisplayNote("painting_defects_rectified", manual)).toBe(manual);
  });
  it("keeps the occupied-room exception and original staff notes exactly; never calls exception cleaning completed", () => {
    expect(checkoutHistoryDisplayNote("occupancy_exception_ready", A706_OCCUPANCY_EXCEPTION_REMARK)).toBe(A706_OCCUPANCY_EXCEPTION_REMARK);
    expect(checkoutHistoryDisplayActivity("occupancy_exception_ready", A706_OCCUPANCY_EXCEPTION_REMARK)).toBe(CHECKOUT_OCCUPANCY_EXCEPTION_EVENT);
    expect(checkoutHistoryDisplayActivity("cleaning_not_performed_already_occupied")).toBe("Cleaning not performed (room occupied)");
    expect(checkoutHistoryDisplayActivity("assignment_reset_requested")).toBe("Assignment reset requested");
    expect(checkoutHistoryDisplayNote("cleaning_completed", "A509 sudah kemas")).toBe("A509 sudah kemas");
    expect(checkoutHistoryDisplayNote("rectification_progress", "2 defect(s) rectified. 1 remaining. Tukar")).toBe("2 defect(s) rectified. 1 remaining. Tukar");
    expect(checkoutHistoryDisplayNote("task_transferred", "Abdullah → Faiz. Reason: Reassign room repair")).toBe("Abdullah → Faiz. Reason: Reassign room repair");
    expect(checkoutHistoryDisplayActivity("future_custom_action")).toBe("Future custom action");
  });
  it("compacts exact PDF-generated entries but retains original refs, counts, prior Ready and retained work", () => {
    expect(checkoutHistoryDisplayNote("record_created", "UTMSPACE PDF imported: PM-2026-000109 complete original report file.pdf. 3 defect(s), 4 original evidence photo(s). Awaiting maintenance assignment.")).toBe("PM-2026-000109: 3 defects, 4 original evidence photos. Awaiting maintenance assignment.");
    expect(checkoutHistoryDisplayNote("utmspace_pdf_reinspection", "UTMSPACE PM PM-2026-109 reinspection report: complete original report file.pdf. 1 new finding(s), 2 new original evidence photo(s). Previous Ready at 2026-12-15 09:31:02.321321 MYT; original findings, evidence and completed work retained. Awaiting assignment.")).toBe("PM-2026-109: 1 new finding, 2 new original evidence photos. Previous Ready: 2026-12-15 09:31:02 MYT. Original findings, evidence and completed work retained. Awaiting assignment.");
    expect(checkoutHistoryDisplayNote("utmspace_pdf_confirmed_pending_append", "Kevin confirmed housekeeping on 17 December 2026; original PM PM-2026-109 complete original report file.pdf. 1 pending source finding(s), 2 original evidence photo(s). Existing repair, assignment and status retained.")).toBe("Kevin confirmed housekeeping on 17 December 2026. PM-2026-109: 1 pending source finding, 2 original evidence photos. Existing repair, assignment and status retained.");
    const manual = "UTMSPACE PDF imported: Note from Admin; maintenance not requested.";
    expect(checkoutHistoryDisplayNote("record_created", manual)).toBe(manual);
  });
});
