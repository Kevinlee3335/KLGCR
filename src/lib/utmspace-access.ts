/** Exact paths and one canonical checkout reference segment. No wildcard
 * business paths, write actions or other module APIs.
 */
const readPaths = new Set([
  "/utmspace",
  "/utmspace/jobs",
  "/utmspace/activity",
  "/utmspace/defect",
  "/utmspace/checkouts",
  "/utmspace/summary",
  "/api/utmspace/photo",
  "/account",
  "/login",
  "/checkout-imported-reports.js",
  "/checkout-imported-reports.css",
]);

const checkoutDetailPrefix = "/utmspace/checkouts/";
export function isUtmspaceCheckoutReference(value: unknown): value is string {
  // Prefix normalization migrated legacy references in Sep 2026. Match the
  // entire canonical generated reference, with no encoded or extra segment.
  return typeof value === "string" && value.length === 18 && /^KLGCR-COR-[0-9A-F]{8}$/.test(value);
}

/** Password changes use Supabase Auth directly; the only POSTs on this origin
 * are the session handshake and dedicated sign-out (no arbitrary server action).
 */
export function utmspaceRouteAllowed(path: string, method: string, summaryMode = false) {
  if (method === "POST") return path === "/api/auth/sync-session" || path === "/utmspace/logout";
  if (method !== "GET" && method !== "HEAD") return false;
  if (path === "/checkout-ab-inspection.html") return summaryMode;
  return readPaths.has(path) || (path.startsWith(checkoutDetailPrefix)
    && isUtmspaceCheckoutReference(path.slice(checkoutDetailPrefix.length)));
}
