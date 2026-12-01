/** A display projection of reported defects, never a completed local checklist. */
export type ImportedCheckoutReport = {
  checkoutId: string;
  roomNo: string;
  block: "A" | "B" | "C" | "D";
  createdAt: string;
  reportedDate: string | null;
  filename: string | null;
  defects: {
    id: string;
    description: string;
    sourceId: string | null;
    originalItem: string | null;
    status: string;
    work_scope?: string | null;
  }[];
};

export type CheckoutSummarySourceRow = {
  id: string;
  room_no: string;
  created_at: string;
  inspection_checklist: unknown;
  utmspace_pdf_source: unknown;
  blocks: { code: string } | { code: string }[] | null;
  checkout_defects: {
    id: string;
    description: string;
    status: string;
    work_scope?: string | null;
    utmspace_source_id?: string | null;
    utmspace_pdf_source?: unknown;
  }[] | null;
};

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** Preserve the same genuine shapes accepted by the existing AB/CD workspaces. */
export function isSavedCheckoutChecklist(value: unknown) {
  const row = object(value);
  if (!row) return false;
  if (row.b === "A" || row.b === "B") {
    return Array.isArray(row.items) && row.items.length === 5
      && row.items.every(owners => Array.isArray(owners) && owners.length === 2);
  }
  return (row.b === "C" || row.b === "D") && object(row.it) !== null;
}

/** Only actual PDF imports receive this view; no source rows or findings change. */
export function importedCheckoutReport(row: CheckoutSummarySourceRow): ImportedCheckoutReport | null {
  const source = object(row.utmspace_pdf_source);
  if (source?.source !== "UTMSPACE PDF") return null;
  const block = (Array.isArray(row.blocks) ? row.blocks[0] : row.blocks)?.code;
  if (!block || !["A", "B", "C", "D"].includes(block)) return null;
  const number = row.room_no.toUpperCase().replace(/[\s-]/g, "");
  if (!new RegExp(`^(?:${block})?\\d{3,4}$`).test(number)) return null;
  const roomNo = number.startsWith(block) ? number : block + number;
  const reportedDates = new Set<string>();
  const defects = (row.checkout_defects ?? []).map(defect => {
    const finding = object(defect.utmspace_pdf_source);
    const date = finding?.reportedDate;
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const parsed = new Date(`${date}T00:00:00Z`);
      if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date) reportedDates.add(date);
    }
    return {
      id: defect.id,
      description: defect.description,
      sourceId: text(defect.utmspace_source_id) ?? text(finding?.sourceId),
      originalItem: text(finding?.originalItem),
      status: defect.status,
      ...(defect.work_scope ? {work_scope: defect.work_scope} : {}),
    };
  });
  return {
    checkoutId: row.id, roomNo, block: block as ImportedCheckoutReport["block"], createdAt: row.created_at,
    reportedDate: reportedDates.size === 1 ? [...reportedDates][0] : null,
    filename: text(source.filename), defects,
  };
}
