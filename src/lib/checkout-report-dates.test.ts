import {describe, expect, it} from "vitest";
import {checkedCheckoutCurrentRoundCompletedAt, checkedCheckoutReinspectionReports, checkoutReportOrdinal} from "./checkout-report-dates";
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
    expect(checkedCheckoutReinspectionReports([report, sameMillisecond])).toEqual([report, {...sameMillisecond, previous_ready_at: null}]);
    expect(checkedCheckoutReinspectionReports(undefined)).toBeNull();
  });
  it("omits previous-round evidence predating its actual round", () => {
    const next = {report_at: "2026-12-17T08:00:00Z", previous_ready_at: report.previous_ready_at};
    expect(checkedCheckoutReinspectionReports([report,next],"2026-12-03T01:00:00Z")).toEqual([report,{...next,previous_ready_at:null}]);
    expect(checkedCheckoutReinspectionReports([report],"2026-12-13T01:00:00Z")).toEqual([{...report,previous_ready_at:null}]);
  });
  it("validates latest actual completion against Created or the most recent report", () => {
    const createdAt = "2026-12-03T01:00:00Z";
    const completedAt = "2026-12-18T01:00:00Z";
    expect(checkedCheckoutCurrentRoundCompletedAt(completedAt,createdAt,[report])).toBe(completedAt);
    expect(checkedCheckoutCurrentRoundCompletedAt(completedAt,createdAt,[])).toBe(completedAt);
    expect(checkedCheckoutCurrentRoundCompletedAt(report.previous_ready_at,createdAt,[report])).toBeNull();
    expect(checkedCheckoutCurrentRoundCompletedAt("2026-12-02T01:00:00Z",createdAt,[])).toBeNull();
    expect(checkedCheckoutCurrentRoundCompletedAt(completedAt,createdAt,null)).toBeNull();
    expect(checkedCheckoutCurrentRoundCompletedAt({date: completedAt,private_note:"private"},createdAt,[])).toBeNull();
  });
  it("keeps all future ordinal labels", () => {
    expect([2, 3, 4, 11, 12, 13, 21, 22, 23].map(checkoutReportOrdinal)).toEqual([
      "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd",
    ]);
  });
  it("preserves the approved AB snapshot history while stripping nested extra fields", () => {
    const row = {
      reference_no: "ROOM", room_no: "A526", block_code: "A", status: "ready_for_occupancy", progress_status: "ready_for_occupancy",
      created_at: "2026-12-03T01:00:00Z", reinspection_reports: [{...report, private_note: "private"}],
      current_round_completed_at: "2026-12-18T01:00:00Z",
    };
    const snapshot = checkedUTMCheckoutSnapshot({report: {rooms: []}, progress: [row]});
    expect(snapshot?.progress[0].reinspection_reports).toEqual([report]);
    expect(snapshot?.progress[0].current_round_completed_at).toBe(row.current_round_completed_at);
    const pending = checkedUTMCheckoutSnapshot({report:{rooms:[]},progress:[{...row,status:"rectification",progress_status:"rectification"}]});
    expect(pending?.progress[0].current_round_completed_at).toBeNull();
    expect(pending?.progress[0].reinspection_reports).toEqual([report]);
    expect(checkedUTMCheckoutSnapshot({report:{rooms:[]},progress:[{...row,current_round_completed_at: {private_note: "private"}}]})?.progress[0].current_round_completed_at).toBeNull();
    expect(checkedUTMCheckoutSnapshot({report:{rooms:[]},progress:[{...row,current_round_completed_at:report.previous_ready_at}]})?.progress[0].current_round_completed_at).toBeNull();
    expect(checkedUTMCheckoutSnapshot({report:{rooms:[]},progress:[{...row,current_round_completed_at:undefined}]})?.progress[0].current_round_completed_at).toBeUndefined();
    expect(checkedUTMCheckoutSnapshot({report: {rooms: []}, progress: [{...row, block_code: "C"}]})).toBeNull();
    expect(checkedUTMCheckoutSnapshot({report: {rooms: []}, progress: [{...row, reinspection_reports: undefined}]})?.progress[0].reinspection_reports).toBeUndefined();
  });
});
