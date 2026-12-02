/** Public links must stay usable on members' devices, even with an old local configuration. */
export const PRODUCTION_APP_ORIGIN = "https://klgcr-maintenance-system.vercel.app";

export function publicLinkOrigin(value: string | undefined) {
  if (!value?.trim()) return PRODUCTION_APP_ORIGIN;
  const url = new URL(value.trim());
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host === "0.0.0.0"
    || /^127\./.test(host) || host === "[::1]" || host === "[::]") return PRODUCTION_APP_ORIGIN;
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Public application links must use HTTPS.");
  return url.origin;
}

export function publicAppOrigin() {
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL?.trim()) {
    return publicLinkOrigin(`https://${process.env.VERCEL_URL.trim()}`);
  }
  return publicLinkOrigin(process.env.NEXT_PUBLIC_APP_URL);
}
