/** Exact paths: external accounts cannot enter business pages or APIs. */
export function checkoutSummaryRouteAllowed(path: string, summaryMode = false) {
  if (["/checkout-ab-inspection.html", "/checkout-cd-inspection.html"].includes(path)) return summaryMode;
  return ["/api/daily-briefing", "/checkout-summary", "/account", "/login", "/auth/logout", "/checkout-cd-inspection.js", "/checkout-imported-reports.js", "/checkout-imported-reports.css"].includes(path);
}
