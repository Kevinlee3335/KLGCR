import { ArrowLeft } from "lucide-react";
import { Fragment } from "react";
import { DirectPageLink } from "@/components/direct-page-link";
import { PriorityBadge, StatusBadge } from "@/components/phase2-ui";
import { requireRole } from "@/lib/auth";
import { formatDate } from "@/lib/phase2";
import { createClient } from "@/lib/supabase/server";
import { isUtmspaceRoomLocation, utmspaceDefectHref } from "@/lib/utmspace-defect";
import {
  UTMSPACE_ACTIVITY_METRICS, UTMSPACE_ACTIVITY_PAGE_SIZE, loadUtmspaceActivity,
  utmspaceActivityFilters, utmspaceActivityHref, type UtmspaceActivityMetric,
  type UtmspaceActivityRow,
} from "@/lib/utmspace-activity";

export const dynamic="force-dynamic";
export const preferredRegion="sin1";
export const metadata={ title:"UTMSPACE Dashboard details" };

const displayTimestamp=(value:string | null)=>value ? formatDate(value) : "—";
const displayDate=(value:string | null)=>value ? new Intl.DateTimeFormat("en-MY",{timeZone:"Asia/Kuala_Lumpur",dateStyle:"medium"}).format(new Date(`${value}T00:00:00+08:00`)) : "—";

type TimelineColumn={label:string;field:"submitted_at"|"scheduled_for"|"appointment_at"|"assigned_at"|"started_at"|"completed_at"};
function timelineColumns(metric:UtmspaceActivityMetric):TimelineColumn[] {
  if (UTMSPACE_ACTIVITY_METRICS[metric].kind === "complaint") return [{label:"Submitted",field:"submitted_at"},{label:"Assigned",field:"assigned_at"}];
  if (metric === "tenant_not_available") return [{label:"Last missed appointment",field:"appointment_at"}];
  if (metric === "today_appointments") return [{label:"Appointment",field:"appointment_at"}];
  if (metric === "today_jobs") return [{label:"Scheduled date",field:"scheduled_for"},{label:"Assigned",field:"assigned_at"}];
  return [{label:"Assigned",field:"assigned_at"},{label:"In Progress",field:"started_at"},...(metric === "completed_today" ? [{label:"Completed",field:"completed_at"} as const] : [])];
}
const displayTime=(column:TimelineColumn,row:UtmspaceActivityRow)=>column.field === "scheduled_for" ? displayDate(row[column.field]) : displayTimestamp(row[column.field]);
function ActivityTable({metric,rows,page}:{metric:UtmspaceActivityMetric;rows:UtmspaceActivityRow[];page:number}) {
  const config=UTMSPACE_ACTIVITY_METRICS[metric], columns=timelineColumns(metric);
  const referenceLabel=config.kind === "complaint" ? "Complaint No." : "Job No.";
  const hrefFor=(row:UtmspaceActivityRow)=>utmspaceDefectHref({kind:config.kind === "complaint" ? "complaint" : "job",reference:row.reference},{kind:"activity",metric,page});
  const recordLink=(row:UtmspaceActivityRow,value:string,location=false)=>{
    const href=location && !isUtmspaceRoomLocation(row.block,row.location) ? null : hrefFor(row);
    return href ? <DirectPageLink href={href} className="text-link" aria-label={`${value} — view defect form for ${row.reference}`}>{value}</DirectPageLink> : value;
  };
  return <>
    <div className="desktop-table utm-activity-table" role="region" aria-label={`${config.title} details`} tabIndex={0}>
      <table className="table">
        <thead><tr><th scope="col">{referenceLabel}</th><th scope="col">Location</th><th scope="col">Defect category</th><th scope="col">Priority</th><th scope="col">Status</th><th scope="col">Staff</th>{columns.map(column=><th scope="col" key={column.field}>{column.label}</th>)}</tr></thead>
        <tbody>{rows.map((row,index)=><tr key={`${row.reference}:${index}`}>
          <td><strong className="utm-activity-reference">{recordLink(row,row.reference)}</strong></td>
          <td>{recordLink(row,`Block ${row.block} · ${row.location}`,true)}</td><td>{row.category}</td>
          <td>{row.priority ? <PriorityBadge value={row.priority}/> : "—"}</td><td><StatusBadge value={row.status}/></td>
          <td>{row.staff || "—"}</td>{columns.map(column=><td key={column.field}>{displayTime(column,row)}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="mobile-cards utm-activity-mobile">{rows.map((row,index)=><article className="panel record-card" key={`${row.reference}:${index}`}>
      <div className="record-head"><strong className="utm-activity-reference">{recordLink(row,row.reference)}</strong><StatusBadge value={row.status}/></div>
      <h3>{recordLink(row,`Block ${row.block} · ${row.location}`,true)}</h3><p>{row.category}</p>
      <dl><dt>Priority</dt><dd>{row.priority ? <PriorityBadge value={row.priority}/> : "—"}</dd><dt>Staff</dt><dd>{row.staff || "—"}</dd>
        {columns.map(column=><Fragment key={column.field}><dt>{column.label}</dt><dd>{displayTime(column,row)}</dd></Fragment>)}
      </dl>
    </article>)}</div>
  </>;
}

export default async function UtmspaceActivityPage({searchParams}:{searchParams:Promise<Record<string,string | string[] | undefined>>}) {
  await requireRole(["utmspace_viewer"]);
  const filters=utmspaceActivityFilters(await searchParams);
  const result=filters ? await loadUtmspaceActivity(await createClient(),filters) : null;
  const config=filters ? UTMSPACE_ACTIVITY_METRICS[filters.metric] : null;
  const countLabel=result && `${result.total} ${config?.kind === "complaint" ? result.total === 1 ? "complaint" : "complaints" : config?.kind === "appointment" && filters?.metric === "today_appointments" ? result.total === 1 ? "appointment" : "appointments" : result.total === 1 ? "job" : "jobs"}`;
  return <>
    <div className="section-head utm-activity-head">
      <div><h2>{config?.title ?? "Dashboard details"}</h2><p className="subtle">Block A &amp; B only · Read only{config ? ` · ${config.subtitle}` : ""}</p></div>
      <DirectPageLink href="/utmspace" className="button secondary button-link utm-activity-back"><ArrowLeft size={16} aria-hidden="true"/>Back to dashboard</DirectPageLink>
    </div>
    {!filters ? <p className="error" role="alert">Invalid dashboard selection. Return to the dashboard to choose a card.</p>
      : !result ? <p className="error" role="alert">Could not load current dashboard details. Please refresh.</p>
      : <>
        <section className="panel list-panel">
          {!result.rows.length ? <div className="empty"><div><strong>{result.total === 0 ? "No matching records." : "No records on this page."}</strong>{result.total > 0 && <DirectPageLink href={utmspaceActivityHref(filters.metric)}>Go to the first page</DirectPageLink>}</div></div>
            : <ActivityTable rows={result.rows} metric={filters.metric} page={filters.page}/>}
        </section>
        <nav className="pagination" aria-label="Dashboard detail pages">
          {filters.page > 1 && <DirectPageLink className="button secondary button-link" href={utmspaceActivityHref(filters.metric,filters.page - 1)}>Previous</DirectPageLink>}
          <span>{countLabel} · Page {filters.page}</span>
          {filters.page * UTMSPACE_ACTIVITY_PAGE_SIZE < result.total && <DirectPageLink className="button secondary button-link" href={utmspaceActivityHref(filters.metric,filters.page + 1)}>Next</DirectPageLink>}
        </nav>
      </>}
  </>;
}
