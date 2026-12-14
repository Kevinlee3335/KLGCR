import Link from "next/link";
import styles from "./fire-safety-checking-status.module.css";

export type FireSafetyCheckingStatus = {
  record_id: string;
  title: string;
  period: string;
  ab_checked_on: string | null;
  cd_checked_on: string | null;
  checked_on: string | null;
  next_due_date: string | null;
  link_enabled: boolean;
  review_note: string | null;
  completed_cycle_id: string | null;
};

const dateFormat = new Intl.DateTimeFormat("en-MY", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const day = (value: string) => dateFormat.format(new Date(value));

export function FireSafetyCheckingStatuses({ records }: { records: FireSafetyCheckingStatus[] }) {
  if (!records.length) return null;
  return <section className={styles.checking} aria-label="Linked fire safety checking">
    <h3>Fire safety checking</h3>
    <ul>{records.map(record => <li key={record.record_id}>
      <div className={styles.record}>
        <strong>{record.title}</strong>
        <span>Inspection month: {record.period}</span>
        {record.checked_on
          ? <span>Checking completed <time dateTime={record.checked_on}>{day(record.checked_on)}</time></span>
          : <span>{record.ab_checked_on && record.cd_checked_on ? "Checking recorded · Follow-up link pending" : "Checking in progress"}</span>}
        {record.checked_on && record.next_due_date && <span>Next due <time dateTime={record.next_due_date}>{day(record.next_due_date)}</time></span>}
      </div>
      <div className={styles.scopes}>{(["ab", "cd"] as const).map(scope => {
        const checked = scope === "ab" ? record.ab_checked_on : record.cd_checked_on;
        return <Link prefetch={false} key={scope} href={`/flex-inspections?scope=${scope}&period=${record.period}`}>
          <b>{scope === "ab" ? "Block A & B" : "Block C & D"}</b>
          <span>{checked ? <>{scope.toUpperCase()} Completed · <time dateTime={checked}>{day(checked)}</time></> : "Checking pending"}</span>
        </Link>;
      })}</div>
      <Link prefetch={false} className={styles.history} href={`/admin/cert-servicing/records/${record.record_id}${record.completed_cycle_id ? `?focusCycle=${record.completed_cycle_id}#cycle-${record.completed_cycle_id}` : ""}`}>
        View record &amp; history
      </Link>
    </li>)}</ul>
    <p>Items marked X continue through their Defect Forms for repair or replacement.</p>
  </section>;
}
