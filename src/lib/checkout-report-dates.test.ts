import {describe, expect, it} from "vitest";
import {checkedCheckoutReinspectionReports, checkoutReportOrdinal} from "./checkout-report-dates";
import {checkedUTMCheckoutSnapshot} from "./utmspace-checkout";

describe("checkout reinspection date allowlist", () => {
  const report = {report_at: "2026-12-16T08:00:00+00:00", previous_ready_at: "2026-12-12T02:00:00+00:00"};
  it("keeps only the approved fields and strips extraneous nested data", () => {
    expect(checkedCheckoutReinspectionReports([{...report, private_note: "private"}])).toEqual([report]);
  });
  it("retains report dates without an unsupported completion date", () => {
    expect(checkedCheckoutReinspectionReports([{...report, previous_ready_at: "unknown"}])).toEqual([
      {...report, previous_ready_at: null},
    ]);
    expect(checkedCheckoutReinspectionReports([{...report, previous_ready_at: "2026-12-17T08:00:00Z"}])).toEqual([
      {...report, previous_ready_at: null},
    ]);
  });
  it("does not silently shift report numbers when their ordered evidence is invalid", () => {
    expect(checkedCheckoutReinspectionReports([report, {report_at: "wrong"}])).toBeNull();
    expect(checkedCheckoutReinspectionReports([report, {...report, report_at: "2026-12-15T08:00:00Z"}])).toBeNull();
    const sameMillisecond = {...report, report_at: "2026-12-16T08:00:00.000001+00:00"};
    expect(checkedCheckoutReinspectionReports([report, sameMillisecond])).toEqual([report, sameMillisecond]);
    expect(checkedCheckoutReinspectionReports(undefined)).toBeNull();
  });
  it("keeps all future ordinal labels", () => {
    expect([2, 3, 4, 11, 12, 13, 21, 22, 23].map(checkoutReportOrdinal)).toEqual([
      "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd",
    ]);
  });
  it("preserves the approved AB snapshot history while stripping nested extra fields", () => {
    const row = {
      reference_no: "ROOM", room_no: "A526", block_code: "A", status: "rectification", progress_status: "rectification",
      created_at: "2026-12-03T01:00:00Z", reinspection_reports: [{...report, private_note: "private"}],
    };
    const snapshot = checkedUTMCheckoutSnapshot({report: {rooms: []}, progress: [row]});
    expect(snapshot?.progress[0].reinspection_reports).toEqual([report]);
    expect(checkedUTMCheckoutSnapshot({report: {rooms: []}, progress: [{...row, block_code: "C"}]})).toBeNull();
    expect(checkedUTMCheckoutSnapshot({report: {rooms: []}, progress: [{...row, reinspection_reports: undefined}]})?.progress[0].reinspection_reports).toBeUndefined();
  });
});
