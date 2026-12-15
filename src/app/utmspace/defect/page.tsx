import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { DirectPageLink } from "@/components/direct-page-link";
import { PriorityBadge, StatusBadge } from "@/components/phase2-ui";
import { requireRole } from "@/lib/auth";
import { formatDate, titleCase } from "@/lib/phase2";
import { UtmspaceStatusTimeline } from "@/components/utmspace-status-timeline";
import { loadUtmspaceDefectTimeline } from "@/lib/utmspace-defect-timeline";
import { createClient } from "@/lib/supabase/server";
import { loadUtmspaceDefect, utmspaceDefectBackHref, utmspaceDefectSelection, type UtmspaceComplaintDetail, type UtmspaceDefectRecord, type UtmspaceJobDetail } from "@/lib/utmspace-defect";
import "./defect.css";

export const dynamic="force-dynamic";
export const preferredRegion="sin1";
export const metadata={title:"Defect Form · UTMSPACE"};

const location=(record:UtmspaceDefectRecord)=>`Block ${record.block} · ${record.location}`;
const dateTime=(timestamp:string|null)=>timestamp ? formatDate(timestamp) : "—";
const dateOnly=(date:string|null)=>date ? new Intl.DateTimeFormat("en-MY",{timeZone:"Asia/Kuala_Lumpur",dateStyle:"medium"}).format(new Date(`${date}T00:00:00+08:00`)) : "—";
function Field({label,children,wide=false}:{label:string;children:ReactNode;wide?:boolean}) {
  return <div className={wide ? "utm-defect-field utm-defect-wide" : "utm-defect-field"}><dt>{label}</dt><dd>{children}</dd></div>;
}
function SafeDescription({summary}:{summary:string|null}) {
  return summary || <span className="subtle">Detailed description is not available in this read-only view.</span>;
}
function RecordFields({data,kind}:{data:UtmspaceDefectRecord;kind:"complaint"|"job"}) {
  return <>
    <Field label={kind==="complaint" ? "Complaint No." : "Job No."}>{data.reference}</Field>
    <Field label="Room / location">{location(data)}</Field>
    <Field label="Assigned staff">{data.staff || "—"}</Field>
    <Field label="Category">{data.category}</Field>
    <Field label="Description" wide><SafeDescription summary={data.defect_summary}/></Field>
  </>;
}
function RelatedComplaint({data}:{data:UtmspaceComplaintDetail}) {
  return <section className="panel utm-defect-panel" aria-labelledby="utm-related-complaint">
    <div className="utm-defect-section-head"><h3 id="utm-related-complaint">Related complaint</h3><div className="utm-defect-badges">{data.priority && <PriorityBadge value={data.priority}/>}<StatusBadge value={data.status}/></div></div>
    <dl className="utm-defect-grid"><RecordFields data={data} kind="complaint"/>
      <Field label="Submitted">{dateTime(data.submitted_at)}</Field><Field label="Assigned">{dateTime(data.assigned_at)}</Field>
    </dl>
  </section>;
}
function RelatedJobs({rows}:{rows:UtmspaceJobDetail[]}) {
  return <section className="panel utm-defect-panel" aria-labelledby="utm-related-jobs">
    <h3 id="utm-related-jobs">Related maintenance jobs</h3>
    <div className="utm-defect-related">{rows.map(row=><article className="utm-defect-related-job" key={row.reference}>
      <div className="utm-defect-section-head"><strong>{row.reference}</strong><div className="utm-defect-badges">{row.priority && <PriorityBadge value={row.priority}/>}<StatusBadge value={row.status}/></div></div>
      <dl className="utm-defect-grid">
        <Field label="Room / location">{location(row)}</Field><Field label="Assigned staff">{row.staff || "—"}</Field><Field label="Category">{row.category}</Field>
        <Field label="Assigned">{dateTime(row.assigned_at)}</Field><Field label="In Progress">{dateTime(row.started_at)}</Field><Field label="Completed">{dateTime(row.completed_at)}</Field>
        <Field label="Description" wide><SafeDescription summary={row.defect_summary}/></Field>
      </dl>
    </article>)}</div>
  </section>;
}

export default async function UtmspaceDefectPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  // Do not resolve a record or accept a reference until the dedicated role has been verified.
  await requireRole(["utmspace_viewer"]);
  const selection=utmspaceDefectSelection(await searchParams);
  const db=selection ? await createClient() : null;
  const data=selection && db ? await loadUtmspaceDefect(db,selection) : null;
  const timeline=selection && db && data ? await loadUtmspaceDefectTimeline(db,selection,data) : null;
  const backHref=selection ? utmspaceDefectBackHref(selection.origin) : "/utmspace";
  const backLabel=selection?.origin.kind==="activity" ? "Back to list" : selection?.origin.kind==="jobs" ? "Back to maintenance jobs" : selection?.origin.kind==="dashboard" ? "Back to dashboard jobs" : "Back to dashboard";
  return <div className="utm-defect-page">
    <div className="section-head utm-defect-heading">
      <div><h2>Defect Form</h2>{data && <p className="subtle">{location(data)}</p>}</div>
      <DirectPageLink href={backHref} className="button secondary button-link utm-defect-back"><ArrowLeft size={16} aria-hidden="true"/>{backLabel}</DirectPageLink>
    </div>
    {!selection ? <p className="error" role="alert">Invalid defect selection. Return to the dashboard and select a record.</p>
    : !data ? <p className="error" role="alert">This defect is not available in the selected list. Return to the list and select a current record.</p>
    : <>
      <section className="panel utm-defect-panel" aria-labelledby="utm-record-title">
        <div className="utm-defect-section-head"><h3 id="utm-record-title">{data.kind==="complaint" ? "Complaint details" : "Maintenance job details"}</h3><div className="utm-defect-badges">{data.priority && <PriorityBadge value={data.priority}/>}<StatusBadge value={data.status}/></div></div>
        <dl className="utm-defect-grid"><RecordFields data={data} kind={data.kind}/></dl>
      </section>
      <UtmspaceStatusTimeline currentStatus={titleCase(data.status)} events={timeline ?? []} unavailable={timeline===null}/>
      <section className="panel utm-defect-panel" aria-labelledby="utm-progress-title">
        <h3 id="utm-progress-title">Progress</h3>
        <dl className="utm-defect-grid">
          {data.kind==="complaint" ? <Field label="Submitted">{dateTime(data.submitted_at)}</Field> : <Field label="Scheduled date">{dateOnly(data.scheduled_for)}</Field>}
          <Field label="Assigned">{dateTime(data.assigned_at)}</Field>
          {data.kind==="job" && <><Field label="In Progress">{dateTime(data.started_at)}</Field><Field label="Completed">{dateTime(data.completed_at)}</Field></>}
        </dl>
      </section>
      {data.appointments.length>0 && <section className="panel utm-defect-panel" aria-labelledby="utm-appointment-title">
        <h3 id="utm-appointment-title">{selection.context==="tenant_not_available" ? "Last missed appointment" : "Today's appointments"}</h3>
        <div className="utm-defect-related">{data.appointments.map((visit,index)=><div className="utm-defect-appointment" key={`${visit.appointment_at}:${index}`}>
          <dl className="utm-defect-grid"><Field label="Appointment">{dateTime(visit.appointment_at)}</Field><Field label="Assigned staff">{visit.staff || "—"}</Field><Field label="Status"><StatusBadge value={visit.status}/></Field></dl>
        </div>)}</div>
      </section>}
      {data.linked_complaint && <RelatedComplaint data={data.linked_complaint}/>}
      {data.linked_jobs.length>0 && <RelatedJobs rows={data.linked_jobs}/>}
    </>}
  </div>;
}
