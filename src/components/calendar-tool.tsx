"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

type CalendarToolResult = { content: ReactNode; count?: number };

export function CalendarTool({ title, loadingLabel, loadAction }: {
  title: string;
  loadingLabel: string;
  loadAction: () => Promise<CalendarToolResult>;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const wasOpen = useRef(false);
  const latestRequest = useRef(0);
  const [result, setResult] = useState<CalendarToolResult | null>(null);
  const [status, setStatus] = useState<"pending" | "ready" | "error">("pending");

  const load = useCallback(() => {
    const request = ++latestRequest.current;
    setStatus("pending");
    loadAction().then(value => {
      if (latestRequest.current !== request) return;
      setResult(value);
      setStatus("ready");
    }).catch(() => {
      if (latestRequest.current === request) setStatus("error");
    });
  }, [loadAction]);

  const syncOpen = useCallback(() => {
    const open = details.current?.open === true;
    if (open && !wasOpen.current) load();
    wasOpen.current = open;
  }, [load]);

  // Native disclosure controls also work before hydration.
  useEffect(syncOpen, [syncOpen]);

  return <details ref={details} className="calendar-tools" onToggle={syncOpen}>
    <summary>{title}{result?.count !== undefined && ` (${result.count})`}</summary>
    {status === "pending" && <p className="subtle" role="status">Loading {loadingLabel}…</p>}
    {status === "error" && <div><p className="error" role="alert">Unable to load {loadingLabel}.</p><button className="button secondary" type="button" onClick={load}>Retry</button></div>}
    {/* Keep the draft when the user closes and reopens the form. */}
    {result && <div hidden={status !== "ready"}>{result.content}</div>}
  </details>;
}
