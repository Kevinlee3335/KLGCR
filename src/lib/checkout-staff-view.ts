import { isHousekeepingDefect, isRepairDefect } from "./checkouts";

type StaffRole = "maintenance_staff" | "cleaner";
type Defect = { id?: string; description: string; utmspace_pdf_source?: unknown };
type Photo = { defect_id?: string | null; kind: string; utmspace_pdf_source?: unknown };

function sourceId(source: unknown) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const id = (source as Record<string, unknown>).sourceId;
  return typeof id === "string" ? id : null;
}

function noteDescription(line: string) {
  return line.trim().replace(/^(?:[-•]\s*|\d+[.)]\s*)/, "");
}

export function checkoutStaffDefects<T extends Defect>(defects: T[], role: StaffRole): T[] {
  return role === "maintenance_staff" ? defects.filter(isRepairDefect) : defects;
}

/** Project the display only; original room notes remain available to Admin. */
export function checkoutStaffNotes(notes: string | null | undefined, role: StaffRole) {
  if (role !== "maintenance_staff" || !notes) return notes || null;
  return notes.split(/\r?\n/).filter(line => {
    const description = noteDescription(line);
    return !description || isRepairDefect({ description });
  }).join("\n").trim() || null;
}

/** Audit snapshots contain whole-room source data. Keep the event, actor and date. */
export function checkoutStaffHistoryNotes(action: string, notes: string | null, role: StaffRole) {
  if (!notes) return notes;
  if (["pdf_english_title_synchronized", "pdf_wording_corrected"].includes(action)) return null;
  const snapshotAction = /translation|reclassif/i.test(action);
  if (snapshotAction && (role === "maintenance_staff" || /^[\s]*[\[{]/.test(notes))) return null;
  if (role !== "maintenance_staff") return notes;
  if (action === "record_created" && /UTMSPACE.*(?:PDF|import)/i.test(notes)) return "UTMSPACE report imported.";
  return checkoutStaffNotes(notes, role);
}

/** Apply this before storage signing so hidden evidence never receives a staff URL. */
export function checkoutStaffPhotos<T extends Photo>(photos: T[], defects: Defect[], role: StaffRole, roomNotes?: string | null, defectsAvailable = true): T[] {
  if (role !== "maintenance_staff") return photos;
  const mixedRoom = defects.some(defect => !isRepairDefect(defect))
    || Boolean(roomNotes?.split(/\r?\n/).some(description => isHousekeepingDefect({ description: noteDescription(description) })));
  return photos.filter(photo => {
    if (photo.kind === "cleaning") return false;
    const importedId = sourceId(photo.utmspace_pdf_source);
    const linked = defects.filter(defect =>
      Boolean(photo.defect_id && defect.id === photo.defect_id)
      || Boolean(importedId && importedId === sourceId(defect.utmspace_pdf_source)));
    if (linked.length) return linked.every(isRepairDefect);
    // Generic repair completion evidence remains useful. An unattributed inspection
    // image in a mixed room could show a cleaner-only finding, so do not expose it.
    return photo.kind !== "inspection" || (defectsAvailable && !mixedRoom);
  });
}

export function hasCheckoutMaintenanceFindings(defects: Defect[], notes?: string | null) {
  return defects.some(isRepairDefect) || Boolean(checkoutStaffNotes(notes, "maintenance_staff"));
}
