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
export function checkoutHistoryDisplayNote(action: unknown, notes: unknown): string | null {
  if (notes == null) return null;
  if (!isCheckoutHistoryStructuredNote(notes)) return typeof notes === "string" ? notes : null;
  const actionKey = typeof action === "string" ? action.trim().toLowerCase().replace(/\s+/g, "_") : "";
  if (!actionsWithReason.has(actionKey)) return structuredUpdate;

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
