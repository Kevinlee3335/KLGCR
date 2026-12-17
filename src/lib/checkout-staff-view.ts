import { isHousekeepingDefect, isRepairDefect, isUtmspaceReferenceDefect } from "./checkouts";
import { checkoutOperationalNotes, checkoutNoteDescription, checkoutNoteNeedsRepair } from "./checkout-work-scope";
import { checkoutHistoryDisplayNote, isCheckoutHistoryStructuredNote } from "./checkout-history";

type StaffRole = "maintenance_staff" | "cleaner";
type Defect = { id?: string; description: string; utmspace_pdf_source?: unknown; work_scope?: string | null };
type Photo = { defect_id?: string | null; kind: string; utmspace_pdf_source?: unknown };

function sourceId(source: unknown) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const id = (source as Record<string, unknown>).sourceId;
  return typeof id === "string" ? id : null;
}

export function checkoutStaffDefects<T extends Defect>(defects: T[], role: StaffRole): T[] {
  return defects.filter(defect => !isUtmspaceReferenceDefect(defect) && (role !== "maintenance_staff" || isRepairDefect(defect)));
}

/** Project the display only; original room notes remain available to Admin. */
export function checkoutStaffNotes(notes: string | null | undefined, role: StaffRole, defects: Defect[] = []) {
  if (!notes) return null;
  const operationalNotes = checkoutOperationalNotes(notes, defects);
  return (operationalNotes || "").split(/\r?\n/).filter(line => {
    const description = checkoutNoteDescription(line);
    return role !== "maintenance_staff" || !description || checkoutNoteNeedsRepair(description, defects);
  }).join("\n").trim() || null;
}

/** Audit snapshots contain whole-room source data. Keep the event, actor and date. */
export function checkoutStaffHistoryNotes(action: string, notes: string | null, role: StaffRole, defects: Defect[] = []) {
  if (!notes) return notes;
  if (isCheckoutHistoryStructuredNote(notes)) return null;
  if (["pdf_english_title_synchronized", "pdf_wording_corrected", "confirmed_wording_and_cleaner_scope"].includes(action)) return null;
  const snapshotAction = /translation|reclassif|responsibility|work_scope/i.test(action);
  if (snapshotAction && (role === "maintenance_staff" || /^[\s]*[\[{]/.test(notes))) return null;
  if (action === "record_created" && /UTMSPACE.*(?:PDF|import)/i.test(notes)) return "UTMSPACE report imported.";
  return checkoutHistoryDisplayNote(action, checkoutStaffNotes(notes, role, defects));
}

/** Apply this before storage signing so hidden evidence never receives a staff URL. */
export function checkoutStaffPhotos<T extends Photo>(photos: T[], defects: Defect[], role: StaffRole, roomNotes?: string | null, defectsAvailable = true): T[] {
  const visibleDefects = new Set(checkoutStaffDefects(defects, role));
  const mixedRoom = defects.some(defect => !visibleDefects.has(defect))
    || (role === "maintenance_staff" && Boolean(roomNotes?.split(/\r?\n/).some(description => isHousekeepingDefect({ description: checkoutNoteDescription(description) }))));
  return photos.filter(photo => {
    if (role === "maintenance_staff" && photo.kind === "cleaning") return false;
    const importedId = sourceId(photo.utmspace_pdf_source);
    // Split findings deliberately share a source DF. A consistent explicit
    // defect link identifies the correct part; source-only legacy photos still
    // require every possible matching finding to be visible.
    const direct = defects.filter(defect => Boolean(photo.defect_id && defect.id === photo.defect_id));
    if (direct.length && (!importedId || direct.every(defect => sourceId(defect.utmspace_pdf_source) === importedId))) {
      return direct.every(defect => visibleDefects.has(defect));
    }
    const linked = defects.filter(defect =>
      Boolean(photo.defect_id && defect.id === photo.defect_id)
      || Boolean(importedId && importedId === sourceId(defect.utmspace_pdf_source)));
    if (linked.length) return linked.every(defect => visibleDefects.has(defect));
    // Generic repair completion evidence remains useful. An unattributed inspection
    // image in a mixed room could show a cleaner-only finding, so do not expose it.
    return photo.kind !== "inspection" || (defectsAvailable && !mixedRoom);
  });
}

export function hasCheckoutMaintenanceFindings(defects: Defect[], notes?: string | null) {
  return defects.some(isRepairDefect) || Boolean(checkoutStaffNotes(notes, "maintenance_staff", defects));
}
