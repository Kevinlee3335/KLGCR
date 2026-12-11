"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const checkInterval = 15_000;
const fallbackInterval = 60_000;

export function MembershipPaymentListRefresh({ month, today, actorId, initialVersion }: {
  month: string; today: string; actorId: string; initialVersion: string | null;
}) {
  const router = useRouter();
  useEffect(() => {
    let pending: AbortController | undefined;
    let disposed = false;
    let lastCheck = -Infinity;
    let lastRefresh = -Infinity;
    let lastSuccess = Date.now();

    function refreshWhenSafe(minInterval: number) {
      if (disposed || document.visibilityState !== "visible" || !navigator.onLine || Date.now() - lastRefresh < minInterval) return;
      if (document.querySelector("[data-unsaved-receipt], .payment-list-compact dialog[open]")) return;
      const monthInput = document.querySelector<HTMLInputElement>(".payment-list-month-form input");
      if (monthInput && monthInput.value !== monthInput.defaultValue) return;
      lastRefresh = Date.now();
      router.refresh();
    }

    async function check() {
      if (document.visibilityState !== "visible" || !navigator.onLine || pending || Date.now() - lastCheck < 1000) return;
      lastCheck = Date.now();
      const controller = new AbortController();
      pending = controller;
      const timeout = window.setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch(`/api/membership/payment-list/${month}/version`, { cache: "no-store", signal: controller.signal });
        if (disposed) return;
        if (response.status === 403 || response.status === 404) {
          router.refresh();
          return;
        }
        if (!response.ok) throw new Error("Version unavailable");
        const result = await response.json();
        if (typeof result.version !== "string" || typeof result.today !== "string" || typeof result.actorId !== "string") throw new Error("Invalid version");
        if (disposed) return;
        if (result.actorId !== actorId) {
          router.refresh();
          return;
        }
        lastSuccess = Date.now();
        if (result.version !== initialVersion || result.today !== today || document.querySelector("[data-payment-list-retry]")) {
          refreshWhenSafe(checkInterval);
        }
      } catch {
        // Keep the list live if the version check alone stays unavailable.
        if (Date.now() - lastSuccess >= fallbackInterval) refreshWhenSafe(fallbackInterval);
      } finally {
        window.clearTimeout(timeout);
        pending = undefined;
      }
    }

    const timer = window.setInterval(check, checkInterval);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    return () => {
      disposed = true;
      pending?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
    };
  }, [router, month, today, actorId, initialVersion]);
  return null;
}
