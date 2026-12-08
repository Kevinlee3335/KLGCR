"use client";

import { useEffect, useId, useState, type FormEvent } from "react";

type Counts = { pending: number; sending: number; sent: number; skipped: number; uncertain: number };
type CardReturn = { id: string; expires_on: string; returned_on: string; recorded_at: string; note: string };
type ReminderHistory = { id: string; stage: "first" | "final"; due_on: string; deadline_on: string; status: keyof Counts; sent_at: string | null; last_error: string | null };
type Status = {
  checkedOn: string;
  schedule: { timezone: string; sendTime: string; enabledFrom: string; firstDueOn: string; finalDueOn: string; deadlineOn: string };
  eligibleCount: number; counts: Counts;
  member?: { id: string; memberType: string; expiresOn: string | null; cardReturn: CardReturn | null; history: ReminderHistory[] };
};
type Connection = { ready: boolean; code: string; error?: string };
const labels: Record<keyof Counts, string> = { pending: "Pending", sending: "Sending", sent: "Sent", skipped: "Skipped", uncertain: "Delivery needs checking" };
const reasonLabels: Record<string, string> = {
  member_missing: "The member record is no longer available.",
  not_non_residence: "This member is not Non Residence.",
  membership_not_active: "This membership is not eligible for expiry reminders.",
  renewed_or_changed: "The membership was renewed or its expiry changed.",
  access_card_returned: "The access card has already been returned.",
  deposit_refunded: "The deposit has already been refunded.",
  renewal_approved: "The renewal has been approved.",
  renewal_payment_pending: "The renewal payment is awaiting Admin verification.",
  membership_request_pending: "A renewal or cancellation request is awaiting Admin review.",
  outside_delivery_window: "The reminder's sending period has ended.",
  delivery_lease_expired: "The previous delivery needs checking before any resend.",
  recipient_changed: "The member's email address changed. Delivery needs checking.",
};
const reasonLabel = (value: string) => reasonLabels[value] || (/^[a-z0-9_]+$/.test(value) ? "Reminder delivery needs Admin review." : value);
const day = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dateLabel = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
  ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`)) : value;

export function GymExpiryReminderStatus({ memberId }: { memberId?: string }) {
  const heading = useId();
  const [data, setData] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [refresh, setRefresh] = useState(0);
  const [returnedOn, setReturnedOn] = useState(day), [confirmed, setConfirmed] = useState(false), [note, setNote] = useState("");
  const [saving, setSaving] = useState(false), [notice, setNotice] = useState("");
  const [checking, setChecking] = useState(false), [connection, setConnection] = useState<Connection | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(""); setData(null); setConfirmed(false);
    const url = "/api/membership/expiry-reminders" + (memberId ? `?member=${encodeURIComponent(memberId)}` : "");
    void fetch(url, { cache: "no-store", signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load expiry email status.");
      if (!controller.signal.aborted) setData(body);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Unable to load expiry email status.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [memberId, refresh]);

  async function recordReturn(event: FormEvent) {
    event.preventDefault();
    if (!memberId || data?.member?.id !== memberId || !confirmed || saving) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/membership/expiry-reminders", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "record_card_return", member_id: memberId, confirmed: true, returned_on: returnedOn, note }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Card return could not be recorded.");
      setNotice("Access card return recorded. Expiry reminders for this membership period are stopped.");
      setConfirmed(false); setNote(""); setRefresh(value => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Card return could not be recorded."); }
    finally { setSaving(false); }
  }

  async function checkConnection() {
    if (checking) return;
    setChecking(true); setConnection(null);
    try {
      const response = await fetch("/api/membership/expiry-reminders?connection=1", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !body.connection) throw new Error(body.error || "Unable to check the email connection.");
      setConnection(body.connection);
    } catch (reason) {
      setConnection({ ready: false, code: "unavailable", error: reason instanceof Error ? reason.message : "Unable to check the email connection." });
    } finally { setChecking(false); }
  }

  return <section className="panel" aria-labelledby={heading} style={{ marginTop: 18 }}>
    <div className="section-head" style={{ gap: 12, flexWrap: "wrap" }}><h3 id={heading}>Non Residence expiry emails</h3>
      <button type="button" className="button secondary" disabled={loading || saving} onClick={() => setRefresh(value => value + 1)}>Refresh email status</button></div>
    <p>Automatic emails: <strong>1st and 15th of each month, 9:00 AM Malaysia time.</strong></p>
    <p className="subtle">The first email includes the member&apos;s renewal link and QR code. The final email states the month-end deadline for returning the access card and collecting the deposit, including the deposit forfeiture notice.</p>
    {!memberId && <p><button type="button" className="button secondary" disabled={checking} onClick={() => void checkConnection()}>{checking ? "Checking email connection…" : "Check email connection"}</button></p>}
    {connection && <p className={connection.ready ? "success" : "error"} role="status">{connection.ready ? "Expiry email connection ready." : connection.error || "The expiry email connection needs checking."}</p>}
    {loading && <p role="status">Loading expiry email status…</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="success" role="status">{notice}</p>}
    {data && <>
      <p className="subtle">Enabled from {dateLabel(data.schedule.enabledFrom)} · Current return deadline: {dateLabel(data.schedule.deadlineOn)}</p>
      {!memberId && <><p>Eligible unrenewed Non Residence members: <strong>{data.eligibleCount}</strong></p>
        <p>{Object.entries(labels).map(([status, label], index) => <span key={status}>{index > 0 ? " · " : ""}{label}: <strong>{data.counts[status as keyof Counts] ?? 0}</strong></span>)}</p>
        <p className="subtle">Renewals awaiting review, recorded card returns and completed refunds are checked before delivery.</p></>}
      {data.member && data.member.id === memberId && <>
        {data.member.cardReturn ? <div className="success"><strong>Access card returned on {dateLabel(data.member.cardReturn.returned_on)}</strong><p>Expiry reminders for the membership ending {dateLabel(data.member.cardReturn.expires_on)} are stopped.</p></div>
          : data.member.memberType === "outsider" && data.member.expiresOn && <form onSubmit={recordReturn} style={{ display: "grid", gap: 12, maxWidth: 620 }}>
            <h4>Record access card return</h4>
            <p className="subtle">Record the card received by Admin. Process any deposit refund separately through Deposits &amp; refunds.</p>
            <label>Card return date<input type="date" value={returnedOn} max={day()} required disabled={saving} onChange={event => setReturnedOn(event.target.value)} /></label>
            <label>Return note (optional)<textarea value={note} maxLength={1000} rows={2} disabled={saving} onChange={event => setNote(event.target.value)} /></label>
            <label><input type="checkbox" checked={confirmed} disabled={saving} onChange={event => setConfirmed(event.target.checked)} /> I confirm that Admin has physically received this member&apos;s access card.</label>
            <button type="submit" className="button" disabled={!confirmed || saving}>{saving ? "Recording card return…" : "Record access card return"}</button>
          </form>}
        <h4>Email history</h4>
        {!data.member.history.length ? <p className="subtle">No expiry reminder has been recorded for this member.</p> : <div className="table-wrap"><table className="table"><thead><tr><th>Reminder</th><th>Scheduled</th><th>Status</th><th>Sent</th></tr></thead><tbody>{data.member.history.map(item => <tr key={item.id}>
          <td>{item.stage === "first" ? "First reminder" : "Final reminder"}</td><td>{dateLabel(item.due_on)}</td><td>{labels[item.status]}{item.last_error && <p className="subtle">{reasonLabel(item.last_error)}</p>}</td><td>{item.sent_at ? new Date(item.sent_at).toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur" }) : "—"}</td>
        </tr>)}</tbody></table></div>}
      </>}
    </>}
  </section>;
}
