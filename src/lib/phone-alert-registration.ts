// Main-menu links open a new document. Share only a short-lived fingerprint of
// the last server-confirmed registration, never the push address or its keys.
const registrationKey = "klgcr:phone-alerts:registered";
const registrationLifetime = 60_000;

export function forgetPhoneRegistration() {
  try {
    localStorage.removeItem(registrationKey);
  } catch {
    // Without storage, rely on the server on every visit.
  }
}

async function fingerprint(userId: string, body: string) {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify([userId, body]));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

export async function savePhoneSubscription(
  userId: string,
  subscription: PushSubscription,
  { force = false, isCurrent }: { force?: boolean; isCurrent?: () => boolean } = {},
) {
  const body = JSON.stringify(subscription);
  const signature = await fingerprint(userId, body);
  if (isCurrent && !isCurrent()) return;
  let pending: string | undefined;
  try {
    const [saved, timestamp] = (localStorage.getItem(registrationKey) ?? "").split(":");
    const age = Date.now() - Number(timestamp);
    if (!force && saved === signature && age >= 0 && age < registrationLifetime) return;

    // A failed attempt or a late response after an account switch must never
    // confirm a different tab's registration.
    pending = crypto.randomUUID();
    localStorage.setItem(registrationKey, pending);
  } catch {
    pending = undefined;
    forgetPhoneRegistration();
  }

  const response = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json", "x-klgcr-push-owner": userId },
    body,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.ok !== true) {
    throw new Error(data?.error || "Unable to save phone alerts.");
  }
  try {
    if (signature && pending && localStorage.getItem(registrationKey) === pending) {
      localStorage.setItem(registrationKey, signature + ":" + Date.now());
    }
  } catch {
    // Registration succeeded even if the browser disallows local storage.
  }
}
