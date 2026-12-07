import { isRepairDefect } from "./checkouts";

export type CheckoutScopedFinding = { description: string; work_scope?: string | null };

export function checkoutNoteDescription(line: string) {
  return line.trim().replace(/^(?:[-•]\s*|\d+[.)]\s*)/, "");
}

function noteKey(line: string) {
  return checkoutNoteDescription(line).trim().replace(/\s+/g, " ").toLowerCase();
}

/** Duplicate wording stays a repair if any matching finding still needs repair. */
export function checkoutNoteNeedsRepair(description: string, defects: CheckoutScopedFinding[]) {
  const matches = defects.filter(defect => noteKey(defect.description) === noteKey(description));
  return matches.length ? matches.some(isRepairDefect) : isRepairDefect({ description });
}

/** Display/eligibility projection only: never rewrites the original source notes. */
export function checkoutOperationalNotes(notes: string | null | undefined, defects: CheckoutScopedFinding[] = []) {
  if (!notes) return null;
  const references = new Set(defects.filter(defect => defect.work_scope === "utmspace_reference").map(defect => noteKey(defect.description)));
  const operational = new Set(defects.filter(defect => defect.work_scope !== "utmspace_reference").map(defect => noteKey(defect.description)));
  return notes.split(/\r?\n/).filter(line => {
    const key = noteKey(line);
    return !references.has(key) || operational.has(key);
  }).join("\n").trim() || null;
}

/** Reference-only rooms can enter the existing No Defect cleaner path; unknown notes cannot. */
export function hasOnlyNonRepairCheckoutNotes(notes: string | null | undefined, defects: CheckoutScopedFinding[] = []) {
  if (!notes?.split(/\r?\n/).some(line => line.trim())) return false;
  const operational = checkoutOperationalNotes(notes, defects);
  return !operational || operational.split(/\r?\n/).every(line => {
    if (!line.trim()) return true;
    const description = checkoutNoteDescription(line);
    return Boolean(description) && !checkoutNoteNeedsRepair(description, defects);
  });
}
