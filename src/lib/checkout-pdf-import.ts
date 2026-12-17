import { z } from "zod";
import { getCheckoutDefectResponsibility } from "./checkout-defect-responsibility";
import { translateCheckoutPdfFinding } from "./checkout-pdf-parser";
import { isHousekeepingDefect } from "./checkouts";
import {
  getCheckoutPdfConfirmedFinding, isCheckoutPdfConfirmedSourceId, checkoutPdfConfirmedDescriptionMatches,
  CHECKOUT_PDF_UNCONFIRMED_PM_NOTE, type ConfirmedCheckoutPdfSource,
} from "./checkout-pdf-confirmed-findings";

export const checkoutPdfPhotoSchema = z.object({
  label: z.enum(["before", "after", "recheck"]),
  sourcePage: z.number().int().min(1).max(250),
  type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  size: z.number().int().positive().max(10 * 1024 * 1024),
});

const sourceText = z.string().trim().max(2000);
/** Reinspection is restricted to one actual PM reference and one valid source report date. */
export function checkoutPdfReinspectionReport(defects: {
  sourceId: string; inspectionId?: string; reportedDate?: string;
}[]) {
  const first = defects[0];
  if (!first?.inspectionId || !first.reportedDate || !/^\d{4}-\d{2}-\d{2}$/.test(first.reportedDate)) return null;
  const date = new Date(first.reportedDate + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== first.reportedDate) return null;
  if (!defects.every(defect => defect.sourceId.startsWith(first.inspectionId + "-")
      && defect.inspectionId === first.inspectionId && defect.reportedDate === first.reportedDate)) return null;
  return { inspectionId: first.inspectionId, reportedDate: first.reportedDate };
}

/** Used by the preview and both write actions. An English edit cannot prove
 * an item's previously unknown ownership or turn an unsupported note into work. */
export function checkoutPdfSourceBlockReason(blockCode: string, roomNo: string, defect: ConfirmedCheckoutPdfSource & {
  sourceId: string; originalItem: string; originalFinding: string; originalAction?: string;
  description: string; pmSourceResponsibility?: "K-Hotel" | "UTMSPACE"; importBlockReason?: string;
  conflictingDetails?: { originalItem: string }[];
}): string | undefined {
  const confirmed = getCheckoutPdfConfirmedFinding(blockCode, roomNo, defect);
  // The old parser left this one specific diagnostic reason on the two notes;
  // no unrelated parser diagnostic or malformed evidence is overridden.
  if (confirmed && (!defect.importBlockReason ||
      (defect.sourceId.includes("-NOTE-") && defect.importBlockReason === CHECKOUT_PDF_UNCONFIRMED_PM_NOTE))) return;
  if (defect.importBlockReason) return defect.importBlockReason;
  if (isCheckoutPdfConfirmedSourceId(defect.sourceId)) {
    return "This confirmed PM source does not match the reviewed original room, finding, date or responsibility. Review the original report before importing it.";
  }
  if (!defect.sourceId.startsWith("PM-")) return;
  if (/-NOTE-/.test(defect.sourceId) && !/^almari berkulat$/i.test(defect.originalFinding.trim().replace(/\s+/g, " "))) {
    return "This separate PM inspection note has no confirmed item responsibility. Clarify ownership before importing it.";
  }
  const printedOwner = defect.originalAction?.match(/(?:^| · )Tanggungjawab \(PM\): (K-Hotel|UTMSPACE)(?:$| · )/)?.[1];
  if (printedOwner && defect.pmSourceResponsibility && printedOwner !== defect.pmSourceResponsibility) {
    return "The PM source responsibility is inconsistent. Check the original report before importing it.";
  }
  if ((defect.pmSourceResponsibility ?? printedOwner) !== "UTMSPACE") return;
  const description = canonicalCheckoutPdfDescription(defect.description);
  const responsibility = getCheckoutDefectResponsibility(blockCode, roomNo, { ...defect, description });
  if (responsibility.scope === "utmspace_reference") return;
  // The eleven ordinary cleaning items (and approved cobweb wording) still
  // take priority, but do not turn a source repair into cleaning by editing it.
  if (responsibility.scope === "housekeeping") {
    const translated = translateCheckoutPdfFinding(defect.originalItem, defect.originalFinding, roomNo);
    if (!translated.needsReview && isHousekeepingDefect({ description: translated.description })) return;
  }
  return "PM lists UTMSPACE responsibility, but the approved room/item reference does not establish this as a UTM SPACE reference or ordinary cleaning. Review the original responsibility or exclude this item before import.";
}

/** Read-only preview can contain blocked source findings and English still
 * under review. The write schema below separately rejects all such items. */
export const checkoutPdfRoomPreviewSchema = z.object({
  blockId: z.number().int().positive(),
  blockCode: z.enum(["A", "B"]),
  roomNo: z.string().trim().regex(/^[AB][0-9]{3,4}$/, "A room number such as A103 is required."),
  filename: z.string().trim().min(1).max(255),
  fileHash: z.string().regex(/^[a-f0-9]{64}$/),
  // Explicit opt-in only, retaining the exact reviewed ready state for concurrency checks.
  reinspectRoomId: z.string().uuid().optional(),
  reinspectReadyAt: z.string().datetime({ offset: true }).optional(),
  defects: z.array(z.object({
    // PM source references preserve the actual inspection number and its printed item / note ordinal.
    sourceId: z.string().regex(/^(?:DF-\d{4}-\d{4,8}|PM-\d{4}-\d{4,8}-(?:ITEM|NOTE)-[1-9]\d{0,2})$/),
    inspectionId: z.string().regex(/^PM-\d{4}-\d{4,8}$/).optional(),
    originalItem: sourceText.min(1),
    originalFinding: sourceText.min(1),
    originalAction: sourceText.optional(),
    pmSourceResponsibility: z.enum(["K-Hotel", "UTMSPACE"]).optional(),
    importBlockReason: sourceText.min(1).optional(),
    pmCorrectionReference: z.object({
      sourceId: z.string().regex(/^DF-\d{4}-\d{4,8}$/),
      reportedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      sourceStatus: z.literal("Baru"),
      pageNumber: z.number().int().min(1).max(250),
      y: z.number().finite(),
      pic: z.enum(["K-Hotel", "UTMSPACE"]).optional(),
    }).optional(),
    sourceStatus: sourceText.min(1),
    description: sourceText,
    title: z.string().trim().max(240),
    reportedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    pageNumber: z.number().int().min(1).max(250),
    conflictingDetails: z.array(z.object({
      originalItem: sourceText, originalFinding: sourceText,
      originalAction: sourceText.optional(), sourceStatus: sourceText,
      pageNumber: z.number().int().min(1).max(250), y: z.number().finite().optional(),
    })).max(20).optional(),
    photos: z.array(checkoutPdfPhotoSchema).max(20),
  })).min(1).max(50),
}).superRefine((room, context) => {
  if (!room.roomNo.startsWith(room.blockCode)) {
    context.addIssue({ code: "custom", path: ["roomNo"], message: "The room number must match its block." });
  }
  // A PM item's stable deduplication reference must belong to its real inspection.
  room.defects.forEach((defect, index) => {
    const pm = defect.sourceId.match(/^(PM-\d{4}-\d{4,8})-(?:ITEM|NOTE)-[1-9]\d{0,2}$/);
    if (pm && pm[1] !== defect.inspectionId) {
      context.addIssue({ code: "custom", path: ["defects", index, "inspectionId"],
        message: "The PM finding reference must match its inspection reference." });
    }
    const correction = defect.pmCorrectionReference;
    const printedCorrection = defect.conflictingDetails?.find(detail => /^Source DF: DF-\d{4}-\d{4,8} ·/.test(detail.originalAction || ""));
    if (pm && printedCorrection && !correction) {
      context.addIssue({ code: "custom", path: ["defects", index, "pmCorrectionReference"],
        message: "Keep the original PM action register reference with its existing source evidence." });
    }
    const sameSource = (left: string, right: string) => left.toLowerCase().replace(/\s+/g, " ").trim() === right.toLowerCase().replace(/\s+/g, " ").trim();
    if (correction && (!pm || !/-ITEM-/.test(defect.sourceId)
      || correction.reportedDate !== defect.reportedDate
      || !defect.conflictingDetails?.some(detail => sameSource(detail.originalItem, defect.originalItem)
        && sameSource(detail.originalFinding, defect.originalFinding) && detail.sourceStatus === correction.sourceStatus
        && detail.pageNumber === correction.pageNumber && detail.originalAction?.startsWith(`Source DF: ${correction.sourceId} ·`)))) {
      context.addIssue({ code: "custom", path: ["defects", index, "pmCorrectionReference"],
        message: "The PM action register reference must match the original finding, date and source record." });
    }
  });
  if (room.reinspectRoomId !== undefined || room.reinspectReadyAt !== undefined) {
    if (!room.reinspectRoomId || !room.reinspectReadyAt || !checkoutPdfReinspectionReport(room.defects)) {
      context.addIssue({ code: "custom", path: ["reinspectRoomId"],
        message: "Reopen only the exact reviewed Ready room with one new dated PM inspection." });
    }
  }
  const ids = room.defects.map(defect => defect.sourceId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", path: ["defects"], message: "Duplicate UTMSPACE defect reference in this room." });
  }
  const correctionIds = room.defects.flatMap(defect => defect.pmCorrectionReference ? [defect.pmCorrectionReference.sourceId] : []);
  if (new Set(correctionIds).size !== correctionIds.length) {
    context.addIssue({ code: "custom", path: ["defects"], message: "Duplicate source DF action register reference in this room." });
  }
  if (room.defects.reduce((count, defect) => count + defect.photos.length, 0) > 20) {
    context.addIssue({ code: "custom", path: ["defects"], message: "Import a maximum of 20 photos for one room." });
  }
});

export const checkoutPdfRoomSchema = checkoutPdfRoomPreviewSchema.superRefine((room, context) => {
  room.defects.forEach((defect, index) => {
    const reason = checkoutPdfSourceBlockReason(room.blockCode, room.roomNo, defect);
    if (reason) context.addIssue({ code: "custom", path: ["defects", index, "originalItem"], message: reason });
    if (!defect.description.trim() || !defect.title.trim()) {
      context.addIssue({ code: "custom", path: ["defects", index, "description"], message: "Every selected defect needs an English title and description." });
    }
    const confirmed = getCheckoutPdfConfirmedFinding(room.blockCode, room.roomNo, defect);
    if (confirmed) {
      if (!checkoutPdfConfirmedDescriptionMatches(defect.description, confirmed)) {
        context.addIssue({ code: "custom", path: ["defects", index, "description"], message: `Keep the confirmed wording: ${confirmed.description}.` });
      }
      if (defect.photos.length !== confirmed.expectedPhotos || defect.photos.some(photo => photo.label !== "before")) {
        context.addIssue({ code: "custom", path: ["defects", index, "photos"], message: "Keep the exact original evidence photos for this confirmed PM finding." });
      }
    }
  });
}).transform(room => ({
  ...room,
  // Also cover old browser tabs and direct JSON submissions at the server boundary.
  defects: room.defects.map(defect => {
    const roomNo = canonicalCheckoutPdfRoom(room.roomNo, room.blockCode);
    const confirmed = getCheckoutPdfConfirmedFinding(room.blockCode, roomNo, defect);
    const description = confirmed?.description ?? canonicalCheckoutPdfDescription(defect.description);
    const originalAutoTitle = checkoutPdfGeneratedTitle(defect.description, roomNo);
    const sameTitle = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
    const regenerateTitle = isCheckoutPdfPlaceholderTitle(defect.title)
      || (description !== defect.description && sameTitle(defect.title) === sameTitle(originalAutoTitle));
    const responsibility = getCheckoutDefectResponsibility(room.blockCode, roomNo, { ...defect, description });
    return { ...defect, description,
      title: confirmed || regenerateTitle ? checkoutPdfGeneratedTitle(description, roomNo) : defect.title,
      work_scope: responsibility.scope,
      ownership_snapshot: responsibility.ownership,
      ...(confirmed ? { confirmedResponsibility: confirmed.confirmedResponsibility } : {}),
    };
  }),
}));

export type CheckoutPdfRoomInput = z.input<typeof checkoutPdfRoomSchema>;
export type CheckoutPdfUploadedPhoto = { path: string; sourceId: string; photoIndex: number };

/** Compare A103, A-103 and 103 without treating A103 as a Block B room. */
export function canonicalCheckoutPdfRoom(value: string, blockCode: string) {
  const normalized = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return normalized.startsWith(blockCode) ? normalized : blockCode + normalized;
}

/** Kevin's exact confirmed wording corrections; custom/compound details stay intact. */
export function canonicalCheckoutPdfDescription(description: string) {
  const wording = description.trim().replace(/\s+/g, " ");
  if (/^ceiling dirty[.!]?$/i.test(wording)) return "Ceiling moldy";
  if (/^wall dirty[.!]?$/i.test(wording)) return "Wall stain";
  if (/^(?:ceiling spider net|cobwebs on ceiling|ceiling cobwebs(?: present)?|siling bersawang)[.!]?$/i.test(wording)) return "Cobwebs on ceiling";
  if (/^(?:air slow|low water pressure)[.!]?$/i.test(wording)) return "Low water pressure";
  return description;
}

/** Parser-generated review text is not a defect title, including in older imports. */
export function isCheckoutPdfPlaceholderTitle(value: unknown) {
  return typeof value !== "string" || !value.trim()
    || /^English\s+translation\s+required(?:\s+[AB]\s*-?\s*\d{3,4})?[.!]?$/i.test(value.trim());
}

/** Build a concise display title without changing the saved description. */
export function checkoutPdfGeneratedTitle(description: string, roomNo: string) {
  const room = roomNo.trim().toUpperCase().replace(/[\s-]/g, "");
  const suffix = room ? ` ${room}` : "";
  let wording = description.replace(/\s+/g, " ").trim();
  if (/^[AB]\d{3,4}$/.test(room)) {
    wording = wording.replace(new RegExp(`(?:^|\\s)${room[0]}\\s*-?\\s*${room.slice(1)}$`, "i"), "").trimEnd();
  }
  const title = wording.slice(0, Math.max(0, 240 - suffix.length)).trimEnd();
  return title ? title + suffix : room;
}

function savedDescription(value: unknown) {
  return typeof value === "string" && !isCheckoutPdfPlaceholderTitle(value) ? value : "";
}

export function checkoutPdfPhotoCaption(photo: { kind: string; utmspace_pdf_source?: unknown }) {
  const source = photo.utmspace_pdf_source;
  if (!source || typeof source !== "object" || Array.isArray(source)) return photo.kind;
  const value = source as Record<string, unknown>;
  const label = value.label === "after" ? "After (UTMSPACE report)"
    : value.label === "recheck" ? "Recheck (UTMSPACE report)" : "Before (UTMSPACE report)";
  const title = checkoutPdfDefectTitle({ utmspace_pdf_source: source })
    || (typeof value.sourceId === "string" ? value.sourceId : "");
  return [title, label,
    Number.isInteger(value.sourcePage) ? `PDF page ${value.sourcePage}` : null].filter(Boolean).join(" · ");
}

export function checkoutPdfDefectTitle(defect: { description?: unknown; utmspace_pdf_source?: unknown }) {
  const source = defect.utmspace_pdf_source;
  if (source && typeof source === "object" && !Array.isArray(source)) {
    const value = source as Record<string, unknown>;
    if (typeof value.title === "string" && !isCheckoutPdfPlaceholderTitle(value.title)) return value.title;
    return savedDescription(defect.description) || savedDescription(value.description);
  }
  return savedDescription(defect.description);
}
