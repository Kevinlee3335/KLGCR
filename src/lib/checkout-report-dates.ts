/** Genuine subsequent room reports from the checkout history projection. */
export type CheckoutReinspectionReport = {
  report_at: string;
  previous_ready_at: string | null;
};

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

/**
 * Retain only the two allowed date fields. An invalid chronology must not be
 * silently renumbered as a different report; omit that chronology instead.
 */
export function checkedCheckoutReinspectionReports(value: unknown, createdAt?: unknown): CheckoutReinspectionReport[] | null {
  if (!Array.isArray(value)) return null;
  const reports: CheckoutReinspectionReport[] = [];
  let lastReport = isTimestamp(createdAt) ? Date.parse(createdAt) : -Infinity;
  for (const item of value) {
    if (!item || typeof item !== "object" || !isTimestamp(item.report_at)) return null;
    const reportTime = Date.parse(item.report_at);
    if (reportTime < lastReport) return null;
    const ready = item.previous_ready_at;
    reports.push({
      report_at: item.report_at,
      previous_ready_at: isTimestamp(ready) && Date.parse(ready) >= lastReport && Date.parse(ready) <= reportTime ? ready : null,
    });
    lastReport = reportTime;
  }
  return reports;
}

/** Validate a completion against the actual current round, not a stale prior Ready date. */
export function checkedCheckoutCurrentRoundCompletedAt(value: unknown, createdAt: unknown, reports: CheckoutReinspectionReport[] | null): string | null {
  // The latest projection always provides the report array, even for single reports.
  if (!reports || !isTimestamp(value) || !isTimestamp(createdAt)) return null;
  const roundStart = reports[reports.length - 1]?.report_at ?? createdAt;
  return Date.parse(value) >= Date.parse(roundStart) ? value : null;
}

export function checkoutReportOrdinal(round: number) {
  const tail = round % 100;
  const suffix = tail >= 11 && tail <= 13 ? "th" : (["th", "st", "nd", "rd"][round % 10] ?? "th");
  return `${round}${suffix}`;
}
