export const checkoutStatuses = ["second_inspection", "rectification", "cleaning", "verification", "ready_for_occupancy"] as const;
export type CheckoutStatus = typeof checkoutStatuses[number];
export const checkoutStatusLabel: Record<CheckoutStatus,string> = {second_inspection:"Second inspection",rectification:"Rectification",cleaning:"Cleaning",verification:"Admin verification",ready_for_occupancy:"Ready for Occupancy"};
export type CheckoutRoom = {id:string;reference_no:string;room_no:string;utmspace_defects:string;inspection_notes:string|null;status:CheckoutStatus;assigned_to:string|null;cleaner_id:string|null;created_at:string;ready_at:string|null;reinspection_started_at?:string|null;prior_ready_at?:string|null;occupancy_exception?:string|null;occupancy_pax?:number|null;block:{code:string}|null;assignee:{full_name:string}|null;cleaner:{full_name:string}|null};
export type CheckoutDefectWorkScope = "maintenance" | "housekeeping" | "utmspace_reference" | "none";

/** Derived by the database; source findings and evidence are retained for Admin. */
export function isUtmspaceReferenceDefect(defect: {work_scope?:unknown}) {
 return defect.work_scope==="utmspace_reference";
}

/** Confirmed cleaning-only items plus ceiling cobweb aliases (3 December 2026). Extra faults stay repairs. */
export function isHousekeepingDefect(defect: {description:string;work_scope?:unknown}) {
 // Persisted scope is assigned by the database; retain explicit Admin handovers.
 if (defect.work_scope === "housekeeping") return true;
 const wording = defect.description.trim().replace(/\s+/g," ");
 return /^(?:fan|toilet|floor|wc|sink|curtain|floor trap|table|door|wardrobe|bed) dirty[.!]?$/i.test(wording)
  || /^(?:ceiling spider net|cobwebs on ceiling|ceiling cobwebs(?: present)?|siling bersawang)[.!]?$/i.test(wording);
}
// Original No Defect and cleaning-only entries remain in the register for audit.
export function isRepairDefect(defect: {description:string;work_scope?:unknown}) {
 return !isUtmspaceReferenceDefect(defect)&&!/^no defects?[.!]?$/i.test(defect.description.trim())&&!isHousekeepingDefect(defect);
}
/** Source room notes contain one description per line. Unknown/blank notes fail closed. */
export function hasOnlyHousekeepingNotes(notes:string) {
 const lines=notes.split(/\r?\n/).map(description=>description.trim()).filter(Boolean);
 return lines.length>0&&lines.every(description=>!isRepairDefect({description}));
}
export function checkoutProgress(defects: {description:string;status:string;work_scope?:unknown}[]) {
 const repairs=defects.filter(isRepairDefect);
 const completed=repairs.filter(d=>d.status==="rectified").length;
 return {total:repairs.length,completed,remaining:repairs.length-completed,percent:repairs.length?Math.round(completed/repairs.length*100):100};
}

/** Current repair/work projections exclude earlier completed rounds, but never hide an unresolved repair. */
export function checkoutCurrentRoundDefects<T extends {description:string;status:string;work_scope?:unknown;created_at?:string|null}>(defects:T[], reinspectionStartedAt?:string|null):T[] {
 if (!reinspectionStartedAt) return defects;
 const start=Date.parse(reinspectionStartedAt);
 if (!Number.isFinite(start)) return defects;
 return defects.filter(d=>{
  const created=d.created_at?Date.parse(d.created_at):NaN;
  return !Number.isFinite(created) || created>=start || (isRepairDefect(d) && d.status!=="rectified");
 });
}

export function checkoutCurrentRoundProgress<T extends {description:string;status:string;work_scope?:unknown;created_at?:string|null}>(defects:T[], reinspectionStartedAt?:string|null) {
 return checkoutProgress(checkoutCurrentRoundDefects(defects,reinspectionStartedAt));
}

/** An approved occupancy exception closes the room, not the skipped cleaning. */
export function isCheckoutOccupancyExceptionFinding(defect: {description:string;work_scope?:unknown;utmspace_pdf_source?:unknown}) {
 const source=defect.utmspace_pdf_source;
 return !isUtmspaceReferenceDefect(defect) && isHousekeepingDefect(defect)
  && !!source && typeof source==="object" && !Array.isArray(source)
  && (source as Record<string,unknown>).occupancyException===true;
}

/** Current-room exception is separate from durable history on individual findings. */
export function checkoutOccupancyExceptionNote(room: {status?:string;occupancy_exception?:unknown}) {
 return room.status==="ready_for_occupancy" && typeof room.occupancy_exception==="string"
  ? (room.occupancy_exception.trim() || null) : null;
}

/** The historical Ready timestamp proves room-level cleaning completion, except for explicitly skipped findings. */
export function hasPriorCheckoutCleaningCompletion(defect: {description:string;work_scope?:unknown;created_at?:string|null;utmspace_pdf_source?:unknown}, priorReadyAt?:string|null) {
 if (isUtmspaceReferenceDefect(defect) || !isHousekeepingDefect(defect) || isCheckoutOccupancyExceptionFinding(defect) || !defect.created_at || !priorReadyAt) return false;
 const created = Date.parse(defect.created_at), ready = Date.parse(priorReadyAt);
 return Number.isFinite(created) && Number.isFinite(ready) && created <= ready;
}

/** Presentation only: keep stored status, work scope and completion evidence unchanged. */
export function checkoutDefectStatusLabel(defect: {status:string;description:string;work_scope?:unknown;created_at?:string|null;utmspace_pdf_source?:unknown}, roomStatus?:string, priorReadyAt?:string|null, occupancyException?:string|null) {
 if (isCheckoutOccupancyExceptionFinding(defect)) return "Not performed — already occupied";
 if (defect.status === "rectified" || (roomStatus === "ready_for_occupancy" && !checkoutOccupancyExceptionNote({status:roomStatus,occupancy_exception:occupancyException}) && isHousekeepingDefect(defect)) || hasPriorCheckoutCleaningCompletion(defect,priorReadyAt)) return "Done";
 if (defect.status === "open") return isHousekeepingDefect(defect) ? "Pending Cleaning" : "Pending Repair";
 return defect.status;
}
