import { AlertTriangle, ArrowRight, BrainCircuit, Clock3, ShieldCheck, Wrench } from "lucide-react";
import type { ManagementFinding } from "@/lib/ai-management-findings";
import type { loadManagementDashboard } from "@/lib/ai-management-store";
import { managementRoles, businessRoles, roleLabels, roleDescriptions, type ManagementRole } from "@/lib/ai-management-roles";
import styles from "./ai-management.module.css";

export type AIManagementData = Awaited<ReturnType<typeof loadManagementDashboard>>;
type Latest = NonNullable<AIManagementData["latest"]>;
type SnapshotState = "fresh" | "stale" | "unavailable";
const STALE_AFTER_MS = 30 * 60 * 1000;
const ANALYSIS_AGE_MS = 24 * 60 * 60 * 1000;
const severityMeta = {
  critical: { label: "Critical", order: 0 },
  warning: { label: "Warning", order: 1 },
  unknown: { label: "Unverified", order: 2 },
  info: { label: "Information", order: 3 },
} as const;
const dateFormat = new Intl.DateTimeFormat("en-MY", {
  timeZone: "Asia/Kuala_Lumpur", day: "2-digit", month: "short", year: "numeric",
  hour: "numeric", minute: "2-digit", hour12: true,
});

export function managementSnapshotState(latest: Latest | null, now: Date): SnapshotState {
  if (!latest) return "unavailable";
  const checkedAt = Date.parse(latest.checkedAt);
  const elapsed = now.getTime() - checkedAt;
  if (!Number.isFinite(elapsed) || elapsed < 0) return "unavailable";
  return elapsed > STALE_AFTER_MS ? "stale" : "fresh";
}

function timestamp(value: string | null | undefined): string | null {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return dateFormat.format(new Date(value)) + " MYT";
}

/**
 * Findings only point to existing approved internal pages, never provider-supplied
 * external addresses or executable links. An agent's text is displayed as text.
 */
export function managementEvidenceHref(value: string | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || [...value].some(char => char === "\\" || char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127)) return null;
  try {
    const origin = "https://klgcr-maintenance-system.vercel.app";
    const url = new URL(value, origin);
    if (url.origin !== origin) return null;
    if (!/^\/(?:admin|documents)(?:\/|$)/.test(url.pathname)) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

function severityLabel(severity: ManagementFinding["severity"]) {
  return severityMeta[severity]?.label ?? "Unverified";
}

function findingSort(a: ManagementFinding, b: ManagementFinding) {
  return (severityMeta[a.severity]?.order ?? 2) - (severityMeta[b.severity]?.order ?? 2) ||
    a.title.localeCompare(b.title) || a.key.localeCompare(b.key);
}

function findingCounts(findings: ManagementFinding[]) {
  return findings.reduce((counts, item) => {
    if (item.severity === "critical") counts.critical++;
    else if (item.severity === "warning") counts.warning++;
    else if (item.severity !== "info") counts.unknown++;
    return counts;
  }, { critical: 0, warning: 0, unknown: 0 });
}

function FindingsPanel({ findings, agent, available }: {
  findings: ManagementFinding[]; agent: ManagementRole; available: boolean;
}) {
  const it = agent === "it", Icon = it ? Wrench : BrainCircuit;
  const rows = findings.filter(item => item.agent === agent).sort(findingSort);
  const title = roleLabels[agent];
  return <section className={styles.agent} aria-labelledby={agent + "-agent-heading"}>
    <header className={styles.agentHeader}>
      <span className={styles.agentIcon}><Icon size={22} aria-hidden="true"/></span>
      <div><h3 id={agent + "-agent-heading"}>{title}</h3>
        <p>{roleDescriptions[agent]}</p>
      </div>
    </header>
    {rows.length ? <ul className={styles.findings}>{rows.map(item => {
      const href = managementEvidenceHref(item.href);
      return <li className={styles.finding} key={item.key}>
        <div className={styles.findingHeading}><strong>{item.title}</strong><span className={`${styles.badge} ${styles[item.severity] || styles.unknown}`}>{severityLabel(item.severity)}</span></div>
        <p>{item.detail}</p>
        {href && <a className={styles.evidence} href={href}>Open source record <ArrowRight size={14} aria-hidden="true"/></a>}
      </li>;
    })}</ul> : <p className={styles.empty}>{available ? "No findings recorded for this agent in the latest check." : "Awaiting a recorded monitoring check."}</p>}
  </section>;
}

function AnalysisPanel({ latest, now }: { latest: Latest | null; now: Date }) {
  const ready = latest?.analysisStatus === "ready" && typeof latest.analysis === "string" && !!latest.analysis.trim();
  const analysisAt = timestamp(latest?.analysisAt);
  const elapsed = latest?.analysisAt ? now.getTime() - Date.parse(latest.analysisAt) : Number.NaN;
  const analysisOld = !Number.isFinite(elapsed) || elapsed < 0 || elapsed > ANALYSIS_AGE_MS;
  let message = "AI analysis has not been recorded. Evidence-based monitoring findings are shown above.";
  switch (latest?.analysisStatus) {
    case "not-configured":
      message = "AI analysis is not configured. Monitoring findings do not depend on a model call."; break;
    case "budget-blocked":
      message = "AI analysis was paused by the spending limit. No additional model call was made."; break;
    case "failed":
      message = "AI analysis was unavailable for the last attempt. Review the recorded monitoring evidence instead."; break;
    case "ready":
      if (!ready) message = "No valid analysis text is available for the recorded analysis status."; break;
  }
  return <section className={styles.analysis} aria-labelledby="ai-analysis-heading">
    <div className={styles.analysisHeader}>
      <div><h3 id="ai-analysis-heading">AI Management Report</h3>
        <p>Stored recommendations for Admin review. Not an approval or confirmed root-cause diagnosis.</p></div>
      <span className={`${styles.badge} ${ready ? styles.info : styles.unknown}`}>{ready ? "Analysis available" : "Analysis unavailable"}</span>
    </div>
    {ready ? <>
      <p className={styles.analysisDate}>{analysisAt ? "Analysis as of " + analysisAt : "Analysis timestamp unavailable"}{analysisOld ? " · May not reflect newer findings." : ""}</p>
      <div className={styles.analysisText}>{latest.analysis}</div>
    </> : <p className={styles.empty}>{message}</p>}
  </section>;
}

function rm(value: number) {
  return Number.isFinite(value) && value >= 0 ? "RM " + value.toFixed(2) : "Unavailable";
}

function BudgetPanel({ budget }: { budget?: AIManagementData["budget"] }) {
  return <section className={styles.budget} aria-labelledby="ai-budget-heading">
    <h3 id="ai-budget-heading"><ShieldCheck size={20} aria-hidden="true"/> AI spending control</h3>
    <p>Kevin only · Malaysia calendar month</p>
    {budget ? <>
      <p className={styles.budgetMonth}>Period: {budget.month}</p>
      <dl className={styles.budgetValues}>
        <div><dt>Monthly limit</dt><dd>{rm(budget.capMyr)}</dd></div>
        <div><dt>Recorded usage</dt><dd>{rm(budget.usedMyr)}</dd></div>
        <div><dt>Outstanding reservations</dt><dd>{rm(budget.reservedMyr)}</dd></div>
      </dl>
      <p className={styles.budgetMonth}>{budget.enabled ? "Internal accounting enabled" : "Internal accounting not enabled"}</p>
      {budget.reviewRequired && <p className={styles.alert} role="alert">New AI requests are blocked pending billing review.</p>}
      <dl className={styles.budgetValues}>
        {managementRoles.map(role=><div key={role}><dt>{roleLabels[role]} estimate</dt><dd>{rm(budget.byFeature[role]?.estimatedMyr ?? NaN)}</dd></div>)}
      </dl>
      <p className={styles.budgetNote}>Internal estimated API usage accounting for these nine agents only, not a separate provider invoice. The system does not automatically purchase credits when the limit is reached.</p>
    </> : <p className={styles.empty}>Budget details unavailable. Do not assume the allowance is active or that usage is zero.</p>}
  </section>;
}

function PeriodReports({data,privateAccess}:{data:AIManagementData|null;privateAccess:boolean}){
  const reports=data?.reports??[],page=data?.reportsPage??1;
  const value=(n:number|null,unit:string)=>n===null?'Unverified':unit==='MYR'?rm(n):String(n);
  return <section className={styles.analysis} aria-labelledby="period-reports-heading">
    <h3 id="period-reports-heading">Daily, Weekly &amp; Monthly Reports</h3>
    <p>Saved reports · Daily 9:30 AM · Monday 9:30 AM · First day of month 9:30 AM (MYT)</p>
    {!reports.length&&<p className={styles.empty}>No archived report available on this page.</p>}
    {reports.map(r=><details key={r.id} className={styles.report}>
      <summary><strong>{r.kind[0].toUpperCase()+r.kind.slice(1)} Report</strong> · {r.period_start} to {r.period_end} (exclusive)</summary>
      <p>Generated: {timestamp(r.generated_at) ?? 'Unverified'}</p>
      <div className={styles.reportLinks}>
        <a className={styles.evidence} href={'/api/ai-management/reports/'+r.id}>Download PDF</a>
        {privateAccess&&<a className={styles.evidence} href={'/api/ai-management/reports/'+r.id+'?private=1'}>Kevin only: technical appendix PDF</a>}
      </div>
      <p>Previous comparison: {r.data.priorStart} to {r.period_start} (exclusive)</p>
      <div className={styles.reportTable}><table><thead><tr><th>Metric</th><th>Current</th><th>Previous</th></tr></thead><tbody>
      {r.data.metrics.map(m=><tr key={m.label}><td>{m.label}</td><td>{value(m.value,m.unit)}</td><td>{value(m.previous,m.unit)}</td></tr>)}
      </tbody></table></div>
      <h4>Current observations</h4>
      {r.data.observations.filter(o=>businessRoles.some(role=>roleLabels[role]===o.department)).map((o,i)=><p key={i}><strong>{o.department}: {o.title} ({o.severity})</strong><br/>{o.detail}</p>)}
      {r.data.notes.map(n=><p key={n} className={styles.budgetNote}>{n}</p>)}
    </details>)}
    <div className={styles.reportLinks}>
      {page>1&&<a className={styles.evidence} href={'?reportsPage='+(page-1)}>Previous page</a>}
      {data?.hasMoreReports&&<a className={styles.evidence} href={'?reportsPage='+(page+1)}>Older reports</a>}
    </div>
  </section>;
}

export function AIManagementDashboard({ data, isSuperAdmin, now = new Date() }: {
  data: AIManagementData | null; isSuperAdmin: boolean; now?: Date;
}) {
  const latest = data?.latest ?? null;
  const state = managementSnapshotState(latest, now);
  const checkedAt = timestamp(latest?.checkedAt);
  const findings = (latest?.findings ?? []).filter(f=>isSuperAdmin||f.agent!=="it");
  const counts = findingCounts(findings);
  const valid = state !== "unavailable";
  const hasEvidence = valid && findings.length > 0;
  return <div className={styles.page}>
    <section className={styles.heading} aria-label="Monitoring report status">
      <div><h2>AI Management &amp; System Monitoring</h2>
        <p>Shared Admin reports based on recorded system evidence. Monitoring does not change business records or approve actions.</p>
      </div>
      <div className={styles.check}><Clock3 size={18} aria-hidden="true"/>
        <div><span>Last monitoring check</span><strong>{checkedAt ?? "Not available"}</strong></div>
      </div>
    </section>
    {!data && <p className={styles.alert} role="alert"><AlertTriangle size={18} aria-hidden="true"/> Unable to load the monitoring report. System status has not been verified.</p>}
    {data && state === "unavailable" && <p className={styles.alert} role="status"><AlertTriangle size={18} aria-hidden="true"/> No valid monitoring snapshot is available. Checks may not have started or may be unavailable.</p>}
    {state === "stale" && <p className={styles.alert} role="alert"><AlertTriangle size={18} aria-hidden="true"/> The last check is over 30 minutes old. This report may not reflect current system status.</p>}
    {valid && !hasEvidence && <p className={styles.alert} role="status"><AlertTriangle size={18} aria-hidden="true"/> No check evidence was recorded in this snapshot. Monitoring coverage is unverified.</p>}
    {hasEvidence && <dl className={styles.summary} aria-label="Findings in last monitoring check">
      <div className={styles.criticalCount}><dt>Critical</dt><dd>{counts.critical}</dd></div>
      <div className={styles.warningCount}><dt>Warning</dt><dd>{counts.warning}</dd></div>
      <div className={styles.unknownCount}><dt>Unverified</dt><dd>{counts.unknown}</dd></div>
    </dl>}
    <div className={styles.agents}>
      {(isSuperAdmin?managementRoles:businessRoles).map(agent=><FindingsPanel key={agent} agent={agent} findings={valid ? findings : []} available={valid}/>)}
    </div>
    <AnalysisPanel latest={valid && latest ? {...latest,analysisStatus:!isSuperAdmin&&latest.analysisStatus!=="ready"?"not-run":latest.analysisStatus} : null} now={now}/>
    <PeriodReports data={data} privateAccess={isSuperAdmin}/>
    {isSuperAdmin && <>
      <section className={styles.analysis}><h3>Private model execution status</h3>{data?.privateModelStatuses?.length ? data.privateModelStatuses.map(x=><p key={x.role}>{roleLabels[x.role]} · {x.status} · {timestamp(x.at)??'Unverified'}</p>):<p>No model execution records available.</p>}</section>
      <BudgetPanel budget={data?.budget}/>
    </>}
  </div>;
}

/** Small, shared, read-only indicator for the existing Admin dashboard. */
export function AIManagementIndicator({ data, loading = false, now = new Date() }: {
  data: AIManagementData | null; loading?: boolean; now?: Date;
}) {
  const state = managementSnapshotState(data?.latest ?? null, now);
  const findings = (data?.latest?.findings ?? []).filter(f=>f.agent!=="it");
  const counts = findingCounts(findings);
  const countsLabel = `${counts.critical} critical · ${counts.warning} ${counts.warning === 1 ? "warning" : "warnings"} · ${counts.unknown} unverified`;
  let label = "Monitoring report unavailable";
  if (loading) label = "Loading monitoring status…";
  else if (data && state === "unavailable") label = "Monitoring check pending or unavailable";
  else if (state === "stale") label = findings.length ? `Latest check is stale · Last check: ${countsLabel}` : "Latest check is stale · No check evidence recorded";
  else if (state === "fresh") {
    label = !findings.length ? "No check evidence recorded · Coverage unverified"
      : counts.critical || counts.warning || counts.unknown ? countsLabel
      : "No critical, warning or unverified findings recorded";
  }
  const attention = !loading && (state !== "fresh" || !findings.length || counts.critical > 0 || counts.warning > 0 || counts.unknown > 0);
  return <a href="/admin/ai-management" className={`${styles.indicator} ${attention ? styles.indicatorAttention : ""}`}>
    <BrainCircuit size={21} aria-hidden="true"/>
    <span className={styles.indicatorCopy}><strong>AI Management</strong><small>{label}</small></span>
    <span className={styles.indicatorLink}>Open report <ArrowRight size={16} aria-hidden="true"/></span>
  </a>;
}
