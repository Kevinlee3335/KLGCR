import { describe, expect, it } from "vitest";
import { checkoutHistoryDisplayNote, isCheckoutHistoryStructuredNote } from "./checkout-history";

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
