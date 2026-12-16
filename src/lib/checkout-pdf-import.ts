import { z } from "zod";
import { getCheckoutDefectResponsibility } from "./checkout-defect-responsibility";

export const checkoutPdfPhotoSchema = z.object({
  label: z.enum(["before", "after", "recheck"]),
  sourcePage: z.number().int().min(1).max(250),
  type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  size: z.number().int().positive().max(10 * 1024 * 1024),
});

const sourceText = z.string().trim().max(2000);
export const checkoutPdfRoomSchema = z.object({
  blockId: z.number().int().positive(),
  blockCode: z.enum(["A", "B"]),
  roomNo: z.string().trim().regex(/^[AB][0-9]{3,4}$/, "A room number such as A103 is required."),
  filename: z.string().trim().min(1).max(255),
  fileHash: z.string().regex(/^[a-f0-9]{64}$/),
  defects: z.array(z.object({
    // PM source references preserve the actual inspection number and its printed item / note ordinal.
    sourceId: z.string().regex(/^(?:DF-\d{4}-\d{4,8}|PM-\d{4}-\d{4,8}-(?:ITEM|NOTE)-[1-9]\d{0,2})$/),
    inspectionId: z.string().regex(/^PM-\d{4}-\d{4,8}$/).optional(),
    originalItem: sourceText.min(1),
    originalFinding: sourceText.min(1),
    originalAction: sourceText.optional(),
    sourceStatus: sourceText.min(1),
    description: sourceText.min(1),
    title: z.string().trim().min(1).max(240),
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
  });
  const ids = room.defects.map(defect => defect.sourceId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", path: ["defects"], message: "Duplicate UTMSPACE defect reference in this room." });
  }
  if (room.defects.reduce((count, defect) => count + defect.photos.length, 0) > 20) {
    context.addIssue({ code: "custom", path: ["defects"], message: "Import a maximum of 20 photos for one room." });
  }
}).transform(room => ({
  ...room,
  // Also cover old browser tabs and direct JSON submissions at the server boundary.
  defects: room.defects.map(defect => {
    const roomNo = canonicalCheckoutPdfRoom(room.roomNo, room.blockCode);
    const description = canonicalCheckoutPdfDescription(defect.description);
    const originalAutoTitle = checkoutPdfGeneratedTitle(defect.description, roomNo);
    const sameTitle = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
    const regenerateTitle = isCheckoutPdfPlaceholderTitle(defect.title)
      || (description !== defect.description && sameTitle(defect.title) === sameTitle(originalAutoTitle));
    const responsibility = getCheckoutDefectResponsibility(room.blockCode, roomNo, { ...defect, description });
    return { ...defect, description,
      title: regenerateTitle ? checkoutPdfGeneratedTitle(description, roomNo) : defect.title,
      work_scope: responsibility.scope,
      ownership_snapshot: responsibility.ownership,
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
