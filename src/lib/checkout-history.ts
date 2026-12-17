const structuredUpdate = "Audit update recorded.";

// Only these documented corrections provide a human-readable audit reason.
// The remaining fields contain internal record snapshots, not operational notes.
const actionsWithReason = new Set([
  "pdf_wording_corrected",
  "confirmed_wording_and_cleaner_scope",
  "odour_reclassified_to_housekeeping",
  "maintenance_accepted_pending_cleaner",
  "confirmed_translation_correction",
]);

const uuidPattern = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const assigned = new RegExp("^(maintenance|cleaner) assigned to (" + uuidPattern + ")\\.?$", "i");
const painting = new RegExp("^Painting task " + uuidPattern + " \\(([^()]+)\\): (\\d+) matching defects rectified\\.$", "i");
const priorStaffLabels: Readonly<Record<string, string>> = {
  assignment_reset_requested: "Previous assignee",
  cleaning_only_reclassified: "Previous assignee",
  post_cleaning_followup_20261121: "Previous cleaner",
  premature_cleaner_handover_corrected: "Previous cleaner",
};
const titleSyncPrefix = "English titles synchronized to the saved defect wording requested by Kevin. Descriptions and source findings unchanged.";

function actionKey(action: unknown): string {
  return typeof action === "string" ? action.trim().toLowerCase().replace(/\s+/g, "_") : "";
}

const activityLabels: Readonly<Record<string, string>> = {
  record_created: "Record created",
  record_created_from_handover: "Record created from handover",
  inspection_completed: "Inspection completed",
  ab_inspection_submitted: "AB inspection submitted",
  handed_to_housekeeping: "Handed to housekeeping",
  rectification_completed: "Maintenance completed",
  rectification_progress: "Maintenance progress",
  cleaning_completed: "Cleaning completed",
  super_admin_cleaning_completed: "Cleaning completion recorded by Admin",
  bulk_assigned: "Task assigned",
  painting_completed: "Painting completed",
  painting_defects_rectified: "Painting defects rectified",
  pdf_english_title_synchronized: "English titles updated",
  pdf_wording_corrected: "PDF wording corrected",
  confirmed_wording_and_cleaner_scope: "Wording and cleaner scope confirmed",
  odour_reclassified_to_housekeeping: "Odour moved to housekeeping",
  maintenance_accepted_pending_cleaner: "Maintenance accepted; cleaning pending",
  confirmed_translation_correction: "Translation corrected",
  assignment_reset_requested: "Assignment reset requested",
  post_cleaning_followup_20261121: "Post-cleaning follow-up",
  cleaning_only_reclassified: "Cleaning-only scope confirmed",
  premature_cleaner_handover_corrected: "Cleaner handover corrected",
  utmspace_pdf_reinspection: "PDF reinspection",
  utmspace_pdf_confirmed_pending_append: "Confirmed PDF findings added",
  cleaning_not_performed_already_occupied: "Cleaning not performed (room occupied)",
  occupancy_exception_ready: "Ready — already occupied; cleaning not performed",
  material_requested: "Material requested",
  room_capacity_updated: "Room capacity updated",
  cleaner_task_transferred: "Cleaner task transferred",
  task_transferred: "Maintenance task transferred",
  cleaner_defects_reported: "Cleaner reported defects",
  maintenance_assigned: "Maintenance assigned",
  room_verified_ready: "Room verified ready",
  super_admin_duplicate_archived: "Duplicate archived by Admin",
  utmspace_furniture_reference_classified: "UTMSPACE furniture reference classified",
  pdf_test_import_retired: "PDF test import retired",
  defect_status_updated: "Defect status updated",
  room_number_corrected: "Room number corrected",
};

const own = (record: object, key: string) => Object.prototype.hasOwnProperty.call(record, key);

/** Labels summarize the actual event, not the current room status. */
export function checkoutHistoryDisplayActivity(action: unknown, notes?: unknown): string {
  const key = actionKey(action);
  if (key === "bulk_assigned" && typeof notes === "string") {
    const match = assigned.exec(notes.trim());
    if (match) return match[1].toLowerCase() === "maintenance" ? "Maintenance assigned" : "Cleaner assigned";
  }
  if (key === "record_created" && typeof notes === "string" && notes.startsWith("UTMSPACE PDF imported:")) return "PDF imported";
  if (own(activityLabels, key)) return activityLabels[key];
  if (typeof action !== "string" || !action.trim()) return "Room update";
  const label = action.trim().replaceAll("_", " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Extract only exact historical profile references from known generated
 * note grammars; never infer an old assignee from the current room. */
export function checkoutHistoryReferencedStaffIds(action: unknown, notes: unknown): string[] {
  if (typeof notes !== "string") return [];
  const key = actionKey(action);
  if (key === "bulk_assigned") {
    const match = assigned.exec(notes.trim());
    return match ? [match[2].toLowerCase()] : [];
  }
  if (!own(priorStaffLabels, key)) return [];
  const re = new RegExp("(?:^|\\s)" + priorStaffLabels[key] + ": (" + uuidPattern + ")(?=\\.|\\s|$)", "i");
  const match = re.exec(notes);
  return match ? [match[1].toLowerCase()] : [];
}

function resolvedName(staffNames: ReadonlyMap<string, string> | undefined, id: string): string | null {
  const name = staffNames?.get(id.toLowerCase())?.trim();
  return name && name.length <= 160 && !new RegExp(uuidPattern, "i").test(name) && !isCheckoutHistoryStructuredNote(name) && !/[{}]/.test(name) ? name : null;
}

// Only used for known machine-generated actions, never arbitrary staff text.
function embeddedAuditIndex(notes: string): number | null {
  for (let index = 0; index < notes.length; index++) {
    if ((notes[index] === "{" || notes[index] === "[") && isCheckoutHistoryStructuredNote(notes.slice(index))) return index;
  }
  return null;
}

function formatTitleSync(notes: string): string | null {
  const value = notes.trim();
  if (!value.startsWith(titleSyncPrefix)) return embeddedAuditIndex(value) !== null ? structuredUpdate : null;
  const base = "English titles updated to Kevin’s confirmed wording. Descriptions and original findings unchanged.";
  const tail = value.slice(titleSyncPrefix.length).trim();
  if (!tail || !tail.startsWith("[") || tail.length > 1_000_000) return base;
  try {
    const list: unknown = JSON.parse(tail);
    if (!Array.isArray(list) || list.length > 100) return base;
    const titles = list.flatMap(item => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const {title,sourceId} = item as Record<string, unknown>;
      if (typeof title !== "string" || !title.trim() || title.length > 160 || isCheckoutHistoryStructuredNote(title) || embeddedAuditIndex(title) !== null || /[{}]/.test(title)) return [];
      const titleText = title.trim().replace(new RegExp(uuidPattern, "gi"), "[record reference]");
      const reference = typeof sourceId === "string" && /^(?:DF|PM)-[0-9]{4}-[0-9]+$/i.test(sourceId) ? " (" + sourceId + ")" : "";
      return [titleText + reference];
    });
    return titles.length ? base + " Updated: " + titles.join("; ") + "." : base;
  } catch { return base; }
}

function compactReportRef(filename: string): string {
  const refs = [...new Set(filename.match(/\b(?:PM|DF)-\d{4}-\d+\b/gi) || [])];
  if (refs.length === 1) return refs[0];
  if (embeddedAuditIndex(filename) !== null) return "Original UTMSPACE PDF";
  return filename.replace(new RegExp(uuidPattern, "gi"), "[record reference]");
}

function counted(count: string, singular: string, plural: string): string {
  return count + " " + (count === "1" ? singular : plural);
}

function formatPdfHistory(key: string, notes: string): string | null {
  if (key === "record_created") {
    const match = /^UTMSPACE PDF imported: (.+)\. (\d+) defect\(s\), (\d+) original evidence photo\(s\)\. Awaiting maintenance assignment\.$/.exec(notes);
    if (match) return compactReportRef(match[1]) + ": " + counted(match[2], "defect", "defects") + ", " + counted(match[3], "original evidence photo", "original evidence photos") + ". Awaiting maintenance assignment.";
  }
  if (key === "utmspace_pdf_reinspection") {
    const match = /^UTMSPACE PM (PM-\d{4}-\d+) reinspection report: (.+)\. (\d+) new finding\(s\), (\d+) new original evidence photo\(s\)\. Previous Ready at (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})(?:\.\d+)? MYT; original findings, evidence and completed work retained\. Awaiting assignment\.$/.exec(notes);
    if (match) return match[1] + ": " + counted(match[3], "new finding", "new findings") + ", " + counted(match[4], "new original evidence photo", "new original evidence photos") + ". Previous Ready: " + match[5] + " MYT. Original findings, evidence and completed work retained. Awaiting assignment.";
  }
  if (key === "utmspace_pdf_confirmed_pending_append") {
    const match = /^Kevin confirmed housekeeping on (\d{1,2} [A-Za-z]+ \d{4}); original PM (PM-\d{4}-\d+) (.+)\. (\d+) pending source finding\(s\), (\d+) original evidence photo\(s\)\. Existing repair, assignment and status retained\.$/.exec(notes);
    if (match) return "Kevin confirmed housekeeping on " + match[1] + ". " + match[2] + ": " + counted(match[4], "pending source finding", "pending source findings") + ", " + counted(match[5], "original evidence photo", "original evidence photos") + ". Existing repair, assignment and status retained.";
  }
  return null;
}

function generatedNote(key: string, notes: string, staffNames?: ReadonlyMap<string, string>): string | null {
  const pdf = formatPdfHistory(key, notes);
  if (pdf !== null) return pdf;
  if (key === "pdf_english_title_synchronized") return formatTitleSync(notes);
  if (key === "bulk_assigned") {
    const match = assigned.exec(notes.trim());
    if (match) {
      const role = match[1].toLowerCase() === "maintenance" ? "Maintenance" : "Cleaner";
      const name = resolvedName(staffNames, match[2]);
      return name ? role + " assigned to " + name + "." : role + " assigned.";
    }
  }
  if (key === "painting_defects_rectified") {
    const match = painting.exec(notes.trim());
    if (match) {
      const worker = match[1].trim();
      // The recorded worker label may be GW, a staff name or "general worker".
      const safeWorker = worker.length <= 160 && !new RegExp(uuidPattern, "i").test(worker) && !/[{}]/.test(worker) && embeddedAuditIndex(worker) === null;
      const label = /^general worker$|^GW$/i.test(worker) ? "General Worker" : worker;
      const defects = match[2] + (match[2] === "1" ? " matching defect rectified" : " matching defects rectified");
      return safeWorker ? defects + " (Painting / " + label + ")." : defects + " during painting.";
    }
  }
  if (own(priorStaffLabels, key)) {
    const label = priorStaffLabels[key];
    const re = new RegExp("(" + label + ": )(" + uuidPattern + ")(?=\\.|\\s|$)", "i");
    if (re.test(notes)) {
      // Keep the operational decision and reason, but not any appended audit
      // snapshot or other internal identifiers in the generated note.
      const end = embeddedAuditIndex(notes);
      const prose = end === null ? notes : notes.slice(0, end).trimEnd();
      return prose.replace(new RegExp(re.source, "gi"), (_match, prefix: string, id: string) => prefix + (resolvedName(staffNames, id) || "staff name unavailable"))
        .replace(new RegExp(uuidPattern, "gi"), "[record reference]");
    }
  }
  return null;
}

function isAuditContainerText(text: string): boolean {
  const value = text.trimStart();
  if (value.startsWith("{")
    || /^\[\s*(?:[\[{"'\]]|(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)\s*(?:,|\]\s*$|$))/i.test(value)) return true;
  if (value.startsWith("[") && value.length <= 1_000_000) {
    try { return Array.isArray(JSON.parse(value)); } catch { /* ordinary bracketed text */ }
  }
  return false;
}

/** Detect audit payloads, including truncated objects/arrays. Ordinary text
 * such as "[Inspection] Window checked." or "[1] Repaired tap" is not JSON. */
export function isCheckoutHistoryStructuredNote(notes: unknown): boolean {
  if (notes == null) return false;
  if (typeof notes !== "string") return true;
  let value = notes.trimStart();

  // Decode accidentally repeated JSON serialization only to detect structured
  // content; never display the decoded snapshot. Each successful iteration
  // shortens the value. Oversized or truncated encoded objects/arrays still
  // match the opening-container heuristic without a costly full parse.
  while (true) {
    if (isAuditContainerText(value)) return true;
    if (!value.startsWith('"')) return false;
    const encodedOpening = /^"(?:\\+")*/.exec(value)?.[0];
    if (encodedOpening && isAuditContainerText(value.slice(encodedOpening.length))) return true;
    if (value.length > 1_000_000) return false;
    try {
      const decoded: unknown = JSON.parse(value);
      if (typeof decoded !== "string" || decoded.length >= value.length) return false;
      value = decoded.trimStart();
    } catch { return false; }
  }
}

/** Display projection only: do not modify or persist this value as audit data. */
export function checkoutHistoryDisplayNote(action: unknown, notes: unknown, staffNames?: ReadonlyMap<string, string>): string | null {
  if (notes == null) return null;
  const key = actionKey(action);
  if (typeof notes === "string") {
    const readable = generatedNote(key, notes, staffNames);
    if (readable !== null) return readable;
  }
  if (!isCheckoutHistoryStructuredNote(notes)) return typeof notes === "string" ? notes : null;
  if (!actionsWithReason.has(key)) return structuredUpdate;

  try {
    // Huge or malformed snapshots still need a compact readable fallback.
    const snapshot: unknown = typeof notes === "string"
      ? (notes.length <= 1_000_000 ? JSON.parse(notes) : null)
      : notes;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return structuredUpdate;
    const reason = (snapshot as Record<string, unknown>).reason;
    if (typeof reason !== "string" || !reason.trim() || reason.length > 1000 || isCheckoutHistoryStructuredNote(reason)) {
      return structuredUpdate;
    }
    // A correction reason can include the original PM/DF reference; do not
    // display internal UUIDs from the snapshot even if embedded in its reason.
    return reason.replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, "[record reference]");
  } catch {
    return structuredUpdate;
  }
}
