import type { CheckoutPdfBrowserResult } from "./checkout-pdf-browser";
import { checkoutPdfSourceBlockReason } from "./checkout-pdf-import";

type Room = CheckoutPdfBrowserResult["rooms"][number];
type Defect = Room["defects"][number];

export type CheckoutPdfImportOutcome = { created: boolean; roomId?: string; reason?: string; reopened?: boolean; appended?: boolean; alreadySavedSourceIds?: readonly string[] };
export type CheckoutPdfPendingStatus = "created" | "reopened" | "appended" | "already_saved" | "pending" | "skipped" | "partial";
export type CheckoutPdfPendingItem = { sourceId: string; title: string; reason: string };
export type CheckoutPdfPendingRoom = {
  key: string;
  blockCode: Room["blockCode"];
  roomNo: string;
  status: CheckoutPdfPendingStatus;
  reasons: string[];
  pendingItems: CheckoutPdfPendingItem[];
  /** Whole original pages may be exported only when there is no evidence that
   * they contain already-saved references, nor an unresolved source ambiguity. */
  exportSafe: boolean;
  outcome?: CheckoutPdfImportOutcome;
  /** Current submission, including any previously-saved references, reconciled by the server. */
  saveConfirmed: boolean;
};

type SummaryInput = {
  rooms: readonly Room[];
  outcomes: Readonly<Record<string, CheckoutPdfImportOutcome>>;
  selected: ReadonlySet<string>;
  excludedDefects: ReadonlySet<string>;
  checkedEnglish: ReadonlySet<string>;
  existingSourceConflicts: Readonly<Record<string, string>>;
  reinspectionCandidates: Readonly<Record<string, unknown>>;
  reinspectionConfirmed: ReadonlySet<string>;
  blockingErrors?: readonly string[];
  reinspectionError?: string;
  sourceRoomNeedsConfirmation?: boolean;
  failedByRoom?: Readonly<Record<string, string>>;
  uncertainSaveRooms?: ReadonlySet<string>;
  /** Exact prior source IDs from the read-only server’s scoped append check. */
  alreadySavedBefore?: Readonly<Record<string, readonly string[]>>;
};

// Both currently installed protections are deliberately preserved: an exact
// source-key replay is confirmed, but a physical room match alone is not. Keep
// these exact success messages in sync with prepare and the immutable import
// RPC. An unfamiliar skip is unresolved, never silently counted as verified.
const savedSourceReasons = new Set([
  "These UTMSPACE defects were already imported; the existing record was retained.",
  "These UTMSPACE defect references were already imported. Existing records were retained.",
]);
const existingRoomReasons = new Set([
  "This room already has a record in the current batch. Its saved defects and progress were retained.",
  "This room already exists in the current batch. Existing defects and assignments were retained.",
]);
const knownOverlapReasons = [
  "An original DF action register reference already has a saved defect record.",
  "Some of these UTMSPACE references were imported before.",
  "Some UTMSPACE defect references already exist.",
  "This PM inspection already has findings recorded.",
];

const keyForRoom = (room: Pick<Room, "blockCode" | "roomNo">) => `${room.blockCode}:${room.roomNo}`;
const keyForDefect = (room: Room, defect: Defect) => `${keyForRoom(room)}:${defect.sourceId}`;
const hasConfirmedOutcome = (outcome?: CheckoutPdfImportOutcome): outcome is CheckoutPdfImportOutcome & { roomId: string } =>
  typeof outcome?.roomId === "string" && Boolean(outcome.roomId.trim());

/** A retry can clear an uncertain save only after an actual creation result
 * or the server confirms that all submitted source references already exist. */
export function isCheckoutPdfConfirmedSavedOutcome(outcome?: CheckoutPdfImportOutcome) {
  return hasConfirmedOutcome(outcome) && (outcome.created === true
    || (outcome.created === false && savedSourceReasons.has(outcome.reason || "")));
}

/** Report the reconciliation of this open upload, NOT a claim that an
 * unsubmitted item is absent from the database or that repair/cleaning is done.
 * Save outcomes are authoritative only for the included source items, so any
 * locally excluded findings remain visible even after a successful room save. */
export function getCheckoutPdfPendingSummary(input: SummaryInput) {
  const rows: CheckoutPdfPendingRoom[] = input.rooms.map(room => {
    const key = keyForRoom(room);
    const outcome = input.outcomes[key];
    const confirmed = hasConfirmedOutcome(outcome);
    const created = confirmed && outcome.created === true;
    const priorIds = new Set(input.alreadySavedBefore?.[key] || []);
    const priorSaved = room.defects.filter(defect => priorIds.has(defect.sourceId));
    const outstanding = room.defects.filter(defect => !priorIds.has(defect.sourceId));
    const included = outstanding.filter(defect => !input.excludedDefects.has(keyForDefect(room, defect)));
    const excluded = outstanding.filter(defect => input.excludedDefects.has(keyForDefect(room, defect)));
    const blocks = new Map(room.defects.map(defect => [defect.sourceId, checkoutPdfSourceBlockReason(room.blockCode, room.roomNo, defect)]));
    const sourceReviewCount = outstanding.filter(defect => blocks.get(defect.sourceId)).length;
    const wordingCount = included.filter(defect => defect.needsReview && !input.checkedEnglish.has(keyForDefect(room, defect))).length;
    const missingDescriptionCount = included.filter(defect => !defect.description.trim() || !defect.title.trim()).length;
    const priorSourceConflict = input.existingSourceConflicts[key];
    const priorFailure = input.failedByRoom?.[key];
    const needsReinspection = Boolean(input.reinspectionCandidates[key]);
    const selected = input.selected.has(key);
    const uncertainSave = input.uncertainSaveRooms?.has(key) === true;
    const reconciledPrior = priorSaved.every(defect => outcome?.alreadySavedSourceIds?.includes(defect.sourceId));
    const provenSaved = isCheckoutPdfConfirmedSavedOutcome(outcome) && included.length > 0 && reconciledPrior;
    const status: CheckoutPdfPendingStatus = provenSaved
      ? excluded.length ? "partial" : created ? outcome.reopened ? "reopened" : outcome.appended ? "appended" : "created" : "already_saved"
      : priorSaved.length ? "partial" : outcome ? "skipped" : "pending";

    const pendingItems: CheckoutPdfPendingItem[] = (provenSaved ? excluded : outstanding).map(defect => {
      const sourceReason = blocks.get(defect.sourceId);
      const removed = input.excludedDefects.has(keyForDefect(room, defect));
      let reason = "No successful source save confirmed in this upload.";
      if (removed) reason = sourceReason ? `Excluded from import. ${sourceReason}` : "Excluded from this import; pending review.";
      else if (sourceReason) reason = sourceReason;
      else if (!defect.description.trim() || !defect.title.trim()) reason = "English wording is incomplete.";
      else if (defect.needsReview && !input.checkedEnglish.has(keyForDefect(room, defect))) reason = "English wording needs confirmation.";
      else if (!selected && !outcome) reason = "Room not selected for creation.";
      return { sourceId: defect.sourceId, title: defect.title.trim() || `${defect.originalItem}: ${defect.originalFinding}`, reason };
    });

    const reasons: string[] = [];
    if (status === "partial" && provenSaved) {
      reasons.push(`${excluded.length} source item${excluded.length === 1 ? " was" : "s were"} excluded; the included findings are confirmed saved.`);
      reasons.push("Review the remaining findings separately. The complete original room may contain saved references.");
    } else if (!provenSaved) {
      if (priorSaved.length) {
        reasons.push(`${priorSaved.length} exact source item${priorSaved.length === 1 ? " is" : "s are"} previously saved; remaining findings are not yet confirmed saved.`);
        reasons.push("The complete original room contains previously saved references. Review only the outstanding findings.");
      }
      if (!selected && !outcome) reasons.push("Room not selected for creation.");
      if (excluded.length) reasons.push(`${excluded.length} source item${excluded.length === 1 ? "" : "s"} excluded from import.`);
      if (sourceReviewCount) reasons.push(`${sourceReviewCount} source item${sourceReviewCount === 1 ? " requires" : "s require"} source or responsibility review.`);
      if (priorSourceConflict) reasons.push(priorSourceConflict);
      if (needsReinspection && !input.reinspectionConfirmed.has(key)) reasons.push("Confirm reopening the existing Ready room for this inspection.");
      if (needsReinspection && excluded.length) reasons.push("A Ready room requires the complete reviewed report; partial reinspection is not allowed.");
      if (wordingCount) reasons.push(`${wordingCount} English description${wordingCount === 1 ? " needs" : "s need"} confirmation.`);
      if (missingDescriptionCount) reasons.push(`${missingDescriptionCount} source item${missingDescriptionCount === 1 ? " needs" : "s need"} an English title or description.`);
      if (included.length > 50 || included.reduce((sum, defect) => sum + defect.photos.length, 0) > 20) reasons.push("This room exceeds the 50-defect or 20-photo import limit.");
      if (input.blockingErrors?.length) reasons.push("The original PDF requires structural review before import.");
      if (input.reinspectionError) reasons.push(`Existing-room check incomplete: ${input.reinspectionError}`);
      if (input.sourceRoomNeedsConfirmation) reasons.push("Confirm the room number in the original report.");
      if (uncertainSave) reasons.push("Save outcome could not be confirmed; retry the source check before exporting this room.");
      if (outcome) {
        if (outcome.reason) reasons.push(outcome.reason);
        reasons.push("An exact save of these original source items is not confirmed. Review existing records before importing.");
      } else if (priorFailure) reasons.push(`Last save attempt failed: ${priorFailure}`);
      if (!reasons.length) reasons.push("Not yet submitted successfully in this upload.");
    }

    // A direct source overlap means some original pages may contain an item
    // already saved even though the room has no successful result this session.
    // A physical-room-only skip is known to follow the all-included-source-key
    // lookup, but if exclusions were present that lookup did not check them.
    const sourceOverlap = priorSaved.length > 0 || Boolean(priorSourceConflict) || Boolean(priorFailure && knownOverlapReasons.some(reason => priorFailure.includes(reason)));
    const safeKnownRoomSkip = confirmed && outcome.created === false && existingRoomReasons.has(outcome.reason || "") && !excluded.length;
    const exportSafe = !provenSaved && (!outcome || safeKnownRoomSkip) && !sourceOverlap && !uncertainSave
      && !input.blockingErrors?.length && !input.sourceRoomNeedsConfirmation && !input.reinspectionError;

    return { key, blockCode: room.blockCode, roomNo: room.roomNo, status, reasons: [...new Set(reasons)], pendingItems, exportSafe, outcome, saveConfirmed: provenSaved };
  });

  const successful = (row: CheckoutPdfPendingRoom) => row.status === "created" || row.status === "reopened" || row.status === "appended" || row.status === "already_saved" || row.status === "partial";
  // Created/reopened/alreadySaved are disjoint success categories, including
  // partial items saved. Partial rooms are shown separately, not counted complete.
  const createdRooms = rows.filter(row => row.saveConfirmed && row.outcome?.created === true && !row.outcome.reopened && !row.outcome.appended);
  const reopenedRooms = rows.filter(row => row.saveConfirmed && row.outcome?.created === true && row.outcome.reopened === true);
  const appendedRooms = rows.filter(row => row.saveConfirmed && row.outcome?.created === true && row.outcome.appended === true);
  const alreadySavedRooms = rows.filter(row => row.saveConfirmed && row.outcome?.created === false);
  const pendingRooms = rows.filter(row => row.status === "pending" || row.status === "skipped");
  const partialRooms = rows.filter(row => row.status === "partial");
  const completeRooms = rows.filter(row => successful(row) && row.status !== "partial");
  const downloadableRooms = pendingRooms.filter(row => row.exportSafe);
  const skippedRooms = pendingRooms.filter(row => row.status === "skipped");
  return {
    totalRooms: rows.length, rows, createdRooms, reopenedRooms, appendedRooms, alreadySavedRooms,
    pendingRooms, partialRooms, completeRooms, downloadableRooms, skippedRooms,
    pendingItemCount: pendingRooms.reduce((total, row) => total + row.pendingItems.length, 0),
    partialItemCount: partialRooms.reduce((total, row) => total + row.pendingItems.length, 0),
  };
}

