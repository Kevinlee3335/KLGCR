import { Clock3 } from "lucide-react";
import { FireSafetyCheckingStatuses, type FireSafetyCheckingStatus } from "./fire-safety-checking-status";
import { createClient } from "@/lib/supabase/server";
import { ComplianceExpiryRows, type ExpiryFollowUp } from "./compliance-expiry-rows";
import styles from "./monitoring-follow-up.module.css";

export async function ComplianceExpiryFollowUp() {
  const db = await createClient();
  const [reminders, checking] = await Promise.all([
    db.rpc("compliance_expiry_follow_ups"),
    db.rpc("compliance_fire_safety_checking_status"),
  ]);
  const { data, error } = reminders;
  const records = (data ?? []) as ExpiryFollowUp[];
  const checkingRecords = ((checking.data ?? []) as FireSafetyCheckingStatus[]).filter(
    record => !record.checked_on || !record.ab_checked_on || !record.cd_checked_on,
  );
  const checkingError = checking.error && checking.error.code !== "PGRST202";
  if ((!error || error.code === "PGRST202") && !records.length && !checkingRecords.length && !checkingError) return null;

  const overdue = records.filter(record => record.days_remaining < 0 || record.stage === "scheduled_overdue").length;
  const dueToday = records.filter(record => record.days_remaining === 0 && record.stage !== "scheduled_overdue").length;
  const upcoming = records.length - overdue - dueToday;

  return <section id="compliance-expiry-reminders" className={styles.panel} aria-labelledby="compliance-expiry-title">
    <header className={styles.header}>
      <div className={styles.heading}>
        <span className={styles.icon}><Clock3 size={20} aria-hidden="true"/></span>
        <h2 id="compliance-expiry-title">Cert &amp; Servicing Follow-up</h2>
      </div>
      {!error && <div className={styles.counts}>
        {overdue > 0 && <span className={styles.overdueCount}><b>{overdue}</b> Overdue</span>}
        {dueToday > 0 && <span><b>{dueToday}</b> Due today</span>}
        {upcoming > 0 && <span><b>{upcoming}</b> Upcoming</span>}
      </div>}
    </header>
    {checkingError ? <p role="alert" className={styles.empty}>Unable to load linked checking dates. Please refresh.</p>
      : <FireSafetyCheckingStatuses records={checkingRecords} />}
    {error && error.code !== "PGRST202"
      ? <p role="alert" className={styles.empty}>Unable to load expiry reminders. Please refresh.</p>
      : records.length ? <ComplianceExpiryRows records={records} /> : null}
  </section>;
}
