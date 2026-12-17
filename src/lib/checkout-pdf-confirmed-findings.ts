/**
 * Kevin's explicit 17 Dec 2026 decisions for the eleven outstanding findings
 * of the 15 Dec 2026 Block A inspections. This is NOT an expanded cleaning
 * dictionary or a general authority to override UTM SPACE ownership.
 * Match original evidence (not edited titles/descriptions) and retain the
 * original responsibility and inventory reference in the saved source.
 */
export type ConfirmedCheckoutPdfSource = {
  sourceId?: string;
  inspectionId?: string;
  reportedDate?: string;
  originalItem: string;
  originalFinding?: string;
  originalAction?: string;
  sourceStatus?: string;
  pmSourceResponsibility?: "K-Hotel" | "UTMSPACE";
  pmCorrectionReference?: { sourceId: string; reportedDate?: string; sourceStatus?: string; pic?: "K-Hotel" | "UTMSPACE" };
};
type Scope = "housekeeping" | "maintenance";
export type CheckoutPdfConfirmedResponsibility = {
  decision: "kevin-2026-12-17-pending-pm";
  scope: Scope;
  approvedBy: "Kevin";
  confirmedDate: "2026-12-17";
  originalResponsibility: "K-Hotel" | "UTMSPACE" | null;
};
type Decision = {
  sourceId: string;
  roomNo: string;
  item: string;
  finding: string;
  scope: Scope;
  description: string;
  originalOwner: "K-Hotel" | "UTMSPACE" | null;
  correctionId: string | null;
  expectedPhotos: number;
};
export const checkoutPdfConfirmedFindingRecords: readonly Readonly<Decision>[] = Object.freeze([
  {sourceId:"PM-2026-0492-ITEM-1", roomNo:"A108", item:"Kebersihan Lantai", finding:"Kotor", scope:"housekeeping", description:"Floor dirty", originalOwner:"K-Hotel", correctionId:null, expectedPhotos:0},
  {sourceId:"PM-2026-0492-NOTE-1", roomNo:"A108", item:"Tingkap", finding:"Holder tingkap tiada", scope:"maintenance", description:"Window handle missing", originalOwner:null, correctionId:null, expectedPhotos:0},
  {sourceId:"PM-2026-0491-ITEM-24", roomNo:"A220", item:"Rak Buku", finding:"Berhabuk", scope:"housekeeping", description:"Bookshelf dusty", originalOwner:"UTMSPACE", correctionId:"DF-2026-1667", expectedPhotos:0},
  {sourceId:"PM-2026-0471-ITEM-1", roomNo:"A430", item:"Kebersihan Lantai", finding:"Masih kotor & ada rambut", scope:"housekeeping", description:"Floor dirty with hair", originalOwner:"K-Hotel", correctionId:null, expectedPhotos:0},
  {sourceId:"PM-2026-0471-NOTE-1", roomNo:"A430", item:"Lampu belajar", finding:"Lampu belajar tak menyala", scope:"maintenance", description:"Study table light not working", originalOwner:null, correctionId:null, expectedPhotos:0},
  {sourceId:"PM-2026-0466-ITEM-7", roomNo:"A524", item:"Meja", finding:"pintu terkopak", scope:"maintenance", description:"Door broken", originalOwner:"UTMSPACE", correctionId:null, expectedPhotos:1},
  {sourceId:"PM-2026-0437-ITEM-24", roomNo:"A714", item:"Rak Buku", finding:"Kotor", scope:"housekeeping", description:"Bookshelf dirty", originalOwner:"UTMSPACE", correctionId:"DF-2026-1647", expectedPhotos:1},
  {sourceId:"PM-2026-0428-ITEM-24", roomNo:"A809", item:"Rak Buku", finding:"tingal barang", scope:"housekeeping", description:"Bookshelf belongings left behind", originalOwner:"UTMSPACE", correctionId:"DF-2026-1638", expectedPhotos:1},
  {sourceId:"PM-2026-0427-ITEM-21", roomNo:"A816", item:"Almari", finding:"Ada barang", scope:"housekeeping", description:"Wardrobe belongings left behind", originalOwner:"UTMSPACE", correctionId:"DF-2026-1630", expectedPhotos:1},
  {sourceId:"PM-2026-0427-ITEM-25", roomNo:"A816", item:"Katil", finding:"Ada bulu mata", scope:"housekeeping", description:"Bed with eyelashes", originalOwner:"UTMSPACE", correctionId:"DF-2026-1632", expectedPhotos:1},
  {sourceId:"PM-2026-0427-ITEM-26", roomNo:"A816", item:"Tilam", finding:"Ada barang", scope:"housekeeping", description:"Mattress belongings left behind", originalOwner:"UTMSPACE", correctionId:"DF-2026-1633", expectedPhotos:1},
].map(record => Object.freeze(record as Decision)));

const normalize = (value: string | undefined) => (value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
export const CHECKOUT_PDF_UNCONFIRMED_PM_NOTE = "This separate PM inspection note has no confirmed item responsibility. Clarify ownership before importing it.";
export function isCheckoutPdfConfirmedSourceId(sourceId: string | undefined) {
  return checkoutPdfConfirmedFindingRecords.some(record => record.sourceId === sourceId);
}

export type CheckoutPdfConfirmedFinding = Readonly<Decision> & {
  reportedDate: "2026-12-15";
  approvedReason: string;
  confirmedResponsibility: CheckoutPdfConfirmedResponsibility;
};

export function getCheckoutPdfConfirmedFinding(blockCode: string, roomNo: string, defect: ConfirmedCheckoutPdfSource): CheckoutPdfConfirmedFinding | undefined {
  const entry = checkoutPdfConfirmedFindingRecords.find(record => record.sourceId === defect.sourceId);
  if (!entry || blockCode !== "A" || roomNo !== entry.roomNo) return;
  const inspectionId = entry.sourceId.split(/-(?:ITEM|NOTE)-/)[0];
  if (defect.inspectionId !== inspectionId || defect.reportedDate !== "2026-12-15"
    || normalize(defect.originalItem) !== normalize(entry.item)
    || normalize(defect.originalFinding) !== normalize(entry.finding)) return;
  const note = entry.sourceId.includes("-NOTE-");
  if (defect.sourceStatus !== (note ? "Catatan [Semakan pembetulan]" : "Not OK")) return;
  if ((defect.pmSourceResponsibility ?? null) !== entry.originalOwner) return;
  const originalAction = entry.originalOwner ? `Tanggungjawab (PM): ${entry.originalOwner}` : "";
  if (normalize(defect.originalAction) !== normalize(originalAction)) return;
  const correction = defect.pmCorrectionReference;
  if (entry.correctionId) {
    // These six original action-register entries are new and have NO PIC;
    // a different correction owner/reference must not inherit the approval.
    if (!correction || correction.sourceId !== entry.correctionId
      || correction.reportedDate !== "2026-12-15" || correction.sourceStatus !== "Baru" || correction.pic !== undefined) return;
  } else if (correction !== undefined) return;
  const confirmedResponsibility: CheckoutPdfConfirmedResponsibility = {
    decision: "kevin-2026-12-17-pending-pm",
    scope: entry.scope, approvedBy: "Kevin", confirmedDate: "2026-12-17", originalResponsibility: entry.originalOwner,
  };
  return {
    ...entry, reportedDate: "2026-12-15", confirmedResponsibility,
    approvedReason: `Kevin confirmed ${entry.scope === "housekeeping" ? "Cleaner / Housekeeping" : "KLG Maintenance"} on 17 Dec 2026 for this exact original PM finding only. Original report responsibility is retained.`,
  };
}

export function checkoutPdfConfirmedDescriptionMatches(description: string, confirmed: CheckoutPdfConfirmedFinding) {
  return normalize(description) === normalize(confirmed.description);
}
