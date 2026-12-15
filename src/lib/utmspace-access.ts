/** Exact paths only. No wildcard prefixes, write actions or other module APIs. */
const readPaths = new Set([
  "/utmspace",
  "/utmspace/jobs",
  "/utmspace/activity",
  "/utmspace/defect",
  "/utmspace/checkouts",
  "/utmspace/summary",
  "/account",
  "/login",
  "/checkout-imported-reports.js",
  "/checkout-imported-reports.css",
]);

/** Password changes use Supabase Auth directly; the only POSTs on this origin
 * are the session handshake and dedicated sign-out (no arbitrary server action).
 */
export function utmspaceRouteAllowed(path: string, method: string, summaryMode = false) {
  if (method === "POST") return path === "/api/auth/sync-session" || path === "/utmspace/logout";
  if (method !== "GET" && method !== "HEAD") return false;
  if (path === "/checkout-ab-inspection.html") return summaryMode;
  return readPaths.has(path);
}
