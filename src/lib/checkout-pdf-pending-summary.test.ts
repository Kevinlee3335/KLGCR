import { describe, expect, it } from "vitest";
import type { CheckoutPdfBrowserResult } from "./checkout-pdf-browser";
import { getCheckoutPdfPendingSummary, type CheckoutPdfImportOutcome } from "./checkout-pdf-pending-summary";

type Room = CheckoutPdfBrowserResult["rooms"][number];
const key = (room: Room) => `${room.blockCode}:${room.roomNo}`;
function sampleRoom(index: number, items = 2): Room {
  const roomNo = `A${100 + index}`;
  return { blockCode: "A", roomNo, defects: Array.from({ length: items }, (_, item) => ({
    sourceId: `PM-2026-${String(2000 + index)}-ITEM-${item + 1}`,
    inspectionId: `PM-2026-${String(2000 + index)}`,
    sourceStatus: "Not OK", reportedDate: "2026-12-15", originalItem: "Kebersihan Dinding", originalFinding: "Cat terkopek",
    pmSourceResponsibility: "K-Hotel", description: "Wall paint peeling", title: `Wall paint peeling ${roomNo}`,
    pageNumber: index + 1, y: 100 - item, needsReview: false, photos: [],
  })) };
}
function dfKey(room: Room, index: number) { return `${key(room)}:${room.defects[index].sourceId}`; }
function base(rooms: Room[]) {
  return { rooms, outcomes: {} as Record<string, CheckoutPdfImportOutcome>, selected: new Set(rooms.map(key)),
    excludedDefects: new Set<string>(), checkedEnglish: new Set<string>(), existingSourceConflicts: {} as Record<string,string>,
    reinspectionCandidates: {} as Record<string,unknown>, reinspectionConfirmed: new Set<string>() };
}
const exactPrepareReason = "These UTMSPACE defects were already imported; the existing record was retained.";
const exactRpcReason = "These UTMSPACE defect references were already imported. Existing records were retained.";
const existingPrepareReason = "This room already has a record in the current batch. Its saved defects and progress were retained.";
const existingRpcReason = "This room already exists in the current batch. Existing defects and assignments were retained.";

describe("post-import reconciliation of the current original PDF", () => {
  it("separates fully deferred rooms and remaining items from successful subset imports", () => {
    const rooms = Array.from({ length: 21 }, (_, index) => sampleRoom(index, 3));
    const input = base(rooms);
    const saved = rooms.slice(0, 18);
    for (let index = 0; index < saved.length; index++) input.outcomes[key(saved[index])] = { created: true, reopened: index >= 7, roomId: `saved-${index}` };
    // Four partially imported new rooms, with six excluded original findings.
    [0, 1, 2, 3, 4, 5].forEach((_, index) => input.excludedDefects.add(dfKey(saved[index < 4 ? index : index - 4], index < 4 ? 0 : 1)));
    for (const room of rooms.slice(18)) input.selected.delete(key(room));
    const summary = getCheckoutPdfPendingSummary(input);
    expect(summary.totalRooms).toBe(21);
    expect(summary.createdRooms).toHaveLength(7);
    expect(summary.reopenedRooms).toHaveLength(11);
    expect(summary.alreadySavedRooms).toEqual([]);
    expect(summary.completeRooms).toHaveLength(14);
    expect(summary.pendingRooms.map(row => row.roomNo)).toEqual(rooms.slice(18).map(room => room.roomNo));
    expect(summary.pendingItemCount).toBe(9);
    expect(summary.partialRooms).toHaveLength(4);
    expect(summary.partialItemCount).toBe(6);
    expect(summary.downloadableRooms.map(row => row.key)).toEqual(summary.pendingRooms.map(row => row.key));
    expect(summary.partialRooms.every(row => !row.exportSafe && row.reasons.some(reason => reason.includes("excluded")))).toBe(true);
    expect(summary.partialRooms[0].pendingItems.map(item => item.sourceId)).toEqual(saved[0].defects.slice(0, 2).map(item => item.sourceId));
  });

  it.each([exactPrepareReason, exactRpcReason])("only recognizes the precise confirmed source-reference skip (%s)", reason => {
    const room = sampleRoom(1);
    const input = base([room]);
    input.outcomes[key(room)] = { created: false, reason, roomId: "retained-existing-id" };
    const summary = getCheckoutPdfPendingSummary(input);
    expect(summary.alreadySavedRooms).toHaveLength(1);
    expect(summary.completeRooms).toHaveLength(1);
    expect(summary.pendingRooms).toEqual([]);
    expect(summary.downloadableRooms).toEqual([]);
    const partial = getCheckoutPdfPendingSummary({ ...input, excludedDefects: new Set([dfKey(room, 0)]) });
    expect(partial.alreadySavedRooms).toHaveLength(1);
    expect(partial.completeRooms).toEqual([]);
    expect(partial.partialRooms[0].pendingItems).toEqual([expect.objectContaining({ sourceId: room.defects[0].sourceId })]);
    expect(partial.downloadableRooms).toEqual([]);
  });

  it.each([existingPrepareReason, existingRpcReason])("keeps a current-room-only skip unresolved (%s)", reason => {
    const room = sampleRoom(1);
    const input = base([room]);
    input.outcomes[key(room)] = { created: false, roomId: "prior-room", reason };
    const summary = getCheckoutPdfPendingSummary(input);
    expect(summary.alreadySavedRooms).toEqual([]);
    expect(summary.pendingRooms).toHaveLength(1);
    expect(summary.skippedRooms).toHaveLength(1);
    expect(summary.pendingRooms[0].reasons.join(" ")).toContain("not confirmed");
    expect(summary.downloadableRooms).toHaveLength(1);
    // The original excluded item was not part of the server's exact-source lookup.
    input.excludedDefects.add(dfKey(room, 0));
    expect(getCheckoutPdfPendingSummary(input).downloadableRooms).toEqual([]);
  });

  it("does not count an unknown reply, missing record id or inconsistent save as success", () => {
    const rooms = [sampleRoom(1), sampleRoom(2), sampleRoom(3)];
    const input = base(rooms);
    input.outcomes[key(rooms[0])] = { created: false, reason: "Already imported", roomId: "ambiguous" };
    input.outcomes[key(rooms[1])] = { created: false, reason: exactPrepareReason };
    input.outcomes[key(rooms[2])] = { created: true, roomId: "" };
    const summary = getCheckoutPdfPendingSummary(input);
    expect(summary.skippedRooms).toHaveLength(3);
    expect(summary.completeRooms).toEqual([]);
    expect(summary.pendingRooms).toHaveLength(3);
    expect(summary.downloadableRooms).toEqual([]);
  });

  it("distinguishes all-removed rooms, wording review, readiness confirmation and real save failures", () => {
    const rooms = [sampleRoom(1), sampleRoom(2), sampleRoom(3), sampleRoom(4)];
    const input = base(rooms);
    input.excludedDefects.add(dfKey(rooms[0],0)); input.excludedDefects.add(dfKey(rooms[0],1));
    rooms[1].defects[0].needsReview = true; rooms[1].defects[0].description = "";
    rooms[1].defects[1].importBlockReason = "Review original item responsibility.";
    input.reinspectionCandidates[key(rooms[2])] = { roomId: "old-ready" };
    input.excludedDefects.add(dfKey(rooms[2],0));
    const summary = getCheckoutPdfPendingSummary({ ...input, failedByRoom: { [key(rooms[3])]: "Storage unavailable." } });
    expect(summary.pendingRooms).toHaveLength(4);
    expect(summary.pendingRooms[0].reasons.join(" ")).toContain("2 source items excluded");
    expect(summary.pendingRooms[1].reasons.join(" ")).toMatch(/source or responsibility review.*English description needs confirmation.*English title or description/);
    expect(summary.pendingRooms[1].pendingItems[1].reason).toBe("Review original item responsibility.");
    expect(summary.pendingRooms[2].reasons.join(" ")).toMatch(/Confirm reopening.*partial reinspection/);
    expect(summary.pendingRooms[3].reasons).toContain("Last save attempt failed: Storage unavailable.");
    expect(summary.pendingItemCount).toBe(8);
  });

  it("keeps prior source overlap and structural/candidate/room-mismatch uncertainty out of the whole-room PDF", () => {
    const rooms = [sampleRoom(1), sampleRoom(2), sampleRoom(3)];
    const input = base(rooms);
    input.existingSourceConflicts[key(rooms[0])] = "An original DF source overlaps a saved record.";
    const failedByRoom = { [key(rooms[1])]: `${rooms[1].roomNo}: Some of these UTMSPACE references were imported before. Review the existing records before adding this room.` };
    let summary = getCheckoutPdfPendingSummary({ ...input, failedByRoom });
    expect(summary.pendingRooms).toHaveLength(3);
    expect(summary.downloadableRooms.map(row => row.key)).toEqual([key(rooms[2])]);
    for (const guard of [{ blockingErrors: ["Missing PDF detail"] }, { reinspectionError: "Database unavailable" }, { sourceRoomNeedsConfirmation: true }]) {
      summary = getCheckoutPdfPendingSummary({ ...input, failedByRoom, ...guard });
      expect(summary.pendingRooms).toHaveLength(3);
      expect(summary.downloadableRooms).toEqual([]);
    }
  });

  it("marks ambiguous finish response unresolved until retry confirms exact sources or creation", () => {
    const room = sampleRoom(1);
    const input = { ...base([room]), uncertainSaveRooms: new Set([key(room)]), failedByRoom: { [key(room)]: "Connection lost" } };
    const summary = getCheckoutPdfPendingSummary(input);
    expect(summary.pendingRooms).toHaveLength(1);
    expect(summary.pendingRooms[0].reasons.join(" ")).toContain("Save outcome could not be confirmed");
    expect(summary.downloadableRooms).toEqual([]);
    input.outcomes[key(room)] = { created: false, roomId: "confirmed", reason: exactPrepareReason };
    const retry = getCheckoutPdfPendingSummary(input);
    expect(retry.pendingRooms).toEqual([]);
    expect(retry.alreadySavedRooms).toHaveLength(1);
    expect(retry.completeRooms[0].reasons).toEqual([]);
  });

  it("uses the review state and confirmed save outcomes without mutating other rooms or retaining stale errors", () => {
    const rooms = [sampleRoom(1), sampleRoom(2)];
    const input = base(rooms);
    input.outcomes[key(rooms[0])] = { created: true, roomId: "saved" };
    const original = JSON.stringify(rooms);
    const summary = getCheckoutPdfPendingSummary({ ...input, failedByRoom: { [key(rooms[0])]: "Previous failure" } });
    expect(summary.createdRooms[0].reasons).toEqual([]);
    expect(summary.pendingRooms[0].reasons).toEqual(["Not yet submitted successfully in this upload."]);
    expect(JSON.stringify(rooms)).toBe(original);
    expect(input.selected.size).toBe(2);
  });
});


describe("exact-source append reconciliation", () => {
  it("counts appended rooms separately and only fully verifies the upload after authoritative reconciliation of prior saved sources", () => {
    const room=sampleRoom(1,3), input=base([room]);
    const prior=room.defects.slice(0,2).map(item=>item.sourceId);
    const alreadySavedBefore={ [key(room)]:prior };
    const outcome={created:true,appended:true,roomId:"existing"};
    input.outcomes[key(room)]=outcome;
    const unresolved=getCheckoutPdfPendingSummary({...input,alreadySavedBefore});
    expect(unresolved.createdRooms).toEqual([]);
    expect(unresolved.appendedRooms).toEqual([]);
    expect(unresolved.completeRooms).toEqual([]);
    expect(unresolved.partialItemCount).toBe(1);
    expect(unresolved.partialRooms[0].pendingItems.map(item=>item.sourceId)).toEqual([room.defects[2].sourceId]);
    expect(unresolved.downloadableRooms).toEqual([]);
    input.outcomes[key(room)]={...outcome,alreadySavedSourceIds:prior};
    const confirmed=getCheckoutPdfPendingSummary({...input,alreadySavedBefore});
    expect(confirmed.createdRooms).toEqual([]);
    expect(confirmed.appendedRooms).toHaveLength(1);
    expect(confirmed.completeRooms).toHaveLength(1);
    expect(confirmed.partialRooms).toEqual([]);
  });

  it("does not export a whole-room report or display saved findings as outstanding if exact prior sources are known but missing items are not imported", () => {
    const room=sampleRoom(1,3), input=base([room]);
    input.selected.delete(key(room));
    const alreadySavedBefore={ [key(room)]:[room.defects[0].sourceId] };
    const summary=getCheckoutPdfPendingSummary({...input,alreadySavedBefore});
    expect(summary.pendingRooms).toEqual([]);
    expect(summary.partialRooms).toHaveLength(1);
    expect(summary.partialItemCount).toBe(2);
    expect(summary.partialRooms[0].pendingItems.map(item=>item.sourceId)).toEqual(room.defects.slice(1).map(item=>item.sourceId));
    expect(summary.downloadableRooms).toEqual([]);
  });
});
