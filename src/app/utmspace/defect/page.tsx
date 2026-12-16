import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { DirectPageLink } from "@/components/direct-page-link";
import { PriorityBadge, StatusBadge } from "@/components/phase2-ui";
import { requireRole } from "@/lib/auth";
import { formatDate } from "@/lib/phase2";
import { UtmspaceJobActivity } from "./job-activity";
import { UtmspaceDefectPhotos } from "./photos";
import { loadUtmspaceDefectPhotos } from "@/lib/utmspace-photos";
import { loadUtmspaceDefectTimeline } from "@/lib/utmspace-defect-timeline";
import { createClient } from "@/lib/supabase/server";
import { loadUtmspaceDefect, utmspaceDefectBackHref, utmspaceDefectSelection, type UtmspaceDefectRecord, type UtmspaceJobDetail } from "@/lib/utmspace-defect";
import "./defect.css";

export const dynamic="force-dynamic";
export const preferredRegion="sin1";
export const metadata={title:"Defect Form · UTMSPACE"};

const location=(record:UtmspaceDefectRecord)=>`Block ${record.block} · ${record.location}`;
const dateTime=(timestamp:string|null)=>timestamp ? formatDate(timestamp) : "—";
const dateFormatter=new Intl.DateTimeFormat("en-MY",{timeZone:"Asia/Kuala_Lumpur",dateStyle:"medium"});
const dateOnly=(date:string)=>dateFormatter.format(new Date(`${date}T00:00:00+08:00`));
function Field({label,children,wide=false}:{label:string;children:ReactNode;wide?:boolean}) {
  return <div className={wide ? "utm-defect-field utm-defect-wide" : "utm-defect-field"}><dt>{label}</dt><dd>{children}</dd></div>;
}
function SafeDescription({summary}:{summary:string|null}) {
  return summary || <span className="subtle">Detailed description is not available in this read-only view.</span>;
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
  // Only request the photo projection after both the dedicated role and exact
  // record have been verified. Fetch it alongside history to avoid a second
  // serial wait while preserving the existing read-only detail scope.
  const [timeline,photos]=selection && db && data ? await Promise.all([
    loadUtmspaceDefectTimeline(db,selection,data),
    loadUtmspaceDefectPhotos({kind:selection.kind,reference:selection.reference,context:selection.context}),
  ]) : [null,null];
  // Status dates are already presented in the authoritative timeline. Keep an
  // actual scheduled date only if it does not duplicate a current appointment
  // schedule for that Malaysia calendar day. A cancelled/rescheduled entry is
  // historical and is not evidence of the current schedule.
  const scheduledFor=data?.kind==="job" ? data.scheduled_for : null;
  const scheduledDate=scheduledFor && !timeline?.some(event=>event.label==="Appointment Scheduled For" && event.at!==null
    && dateFormatter.format(new Date(event.at))===dateOnly(scheduledFor)) ? scheduledFor : null;
  const backHref=selection ? utmspaceDefectBackHref(selection.origin) : "/utmspace";
  const backLabel=selection?.origin.kind==="activity" ? "Back to list" : selection?.origin.kind==="jobs" ? "Back to maintenance jobs" : selection?.origin.kind==="dashboard" ? "Back to dashboard jobs" : "Back to dashboard";
  return <div className="utm-defect-page">
    <div className="section-head utm-defect-heading">
      {data?<div className="utm-defect-identity"><p className="eyebrow">{data.reference}</p><h2>{location(data)}</h2>
        {data.kind==="job" && data.assigned_at && <p className="subtle">Assigned {formatDate(data.assigned_at)}</p>}
        {data.kind==="complaint" && data.submitted_at && <p className="subtle">Submitted {formatDate(data.submitted_at)}</p>}
      </div>:<h2>Defect Form</h2>}
      <div className="actions utm-defect-actions">
        {data && <div role="group" aria-label="Current status" className="utm-defect-badges">{data.priority && <PriorityBadge value={data.priority}/>}<StatusBadge value={data.status}/></div>}
        <DirectPageLink href={backHref} className="button secondary button-link utm-defect-back"><ArrowLeft size={16} aria-hidden="true"/>{backLabel}</DirectPageLink>
      </div>
    </div>
    {!selection ? <p className="error" role="alert">Invalid defect selection. Return to the dashboard and select a record.</p>
    : !data ? <p className="error" role="alert">This defect is not available in the selected list. Return to the list and select a current record.</p>
    : <>
      <section className="panel detail-grid" aria-label={data.kind==="complaint" ? "Complaint details" : "Maintenance job details"}>
        <div><span>Assigned Staff</span><strong>{data.staff || "—"}</strong></div>
        <div><span>Category</span><strong>{data.category}</strong></div>
        {scheduledDate && <div><span>Scheduled date</span><strong>{dateOnly(scheduledDate)}</strong></div>}
        <div className="field-wide"><span>Description</span><p><SafeDescription summary={data.defect_summary}/></p></div>
      </section>
      <UtmspaceJobActivity events={timeline} kind={data.kind}/>
      <UtmspaceDefectPhotos detail={data} photos={photos}/>
      {data.appointments.length>0 && <section className="panel utm-defect-panel" aria-labelledby="utm-appointment-title">
        <h3 id="utm-appointment-title">{selection.context==="tenant_not_available" ? "Last missed appointment" : "Today's appointments"}</h3>
        <div className="utm-defect-related">{data.appointments.map((visit,index)=><div className="utm-defect-appointment" key={`${visit.appointment_at}:${index}`}>
          <dl className="utm-defect-grid"><Field label="Appointment">{dateTime(visit.appointment_at)}</Field><Field label="Assigned staff">{visit.staff || "—"}</Field><Field label="Status"><StatusBadge value={visit.status}/></Field></dl>
        </div>)}</div>
      </section>}
      {data.linked_jobs.length>0 && <RelatedJobs rows={data.linked_jobs}/>}
    </>}
  </div>;
}
