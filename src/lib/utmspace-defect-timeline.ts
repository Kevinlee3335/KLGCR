import type { createClient } from "@/lib/supabase/server";
import { jobStatuses,titleCase } from "@/lib/phase2";
import type { UtmspaceDefectDetail,UtmspaceDefectSelection } from "./utmspace-defect";
import type { UtmspaceStatusTimelineEvent } from "@/components/utmspace-status-timeline";
import { checkedUtmspaceTimelineAttribution } from "./utmspace-timeline-actors";

type Client=Awaited<ReturnType<typeof createClient>>;
const record=(value:unknown):value is Record<string,unknown>=>!!value && typeof value==="object" && !Array.isArray(value);
const actualTimestamp=(value:unknown):value is string=>typeof value==="string"
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));

function safeEventLabel(event:unknown,status:unknown,kind:"job"|"complaint",currentStatus:string):string|null {
  // Event types and status codes are deliberately fixed. Never pass through
  // raw history descriptions, action strings, notes or photo metadata. Actor
  // and assignment names follow the separately validated projection fields.
  if (event==="complaint_submitted" && status===null) return "Complaint Submitted";
  if (event==="complaint_reviewed" && status===null) return "Complaint Reviewed";
  if (kind==="complaint") {
    if (event==="complaint_assigned" && status==="assigned") return "Complaint Assigned";
    if (event==="complaint_status_changed" && typeof status==="string" && ["new","under_review","kiv","rejected"].includes(status)) return titleCase(status);
    if (event==="complaint_status_updated" && (status==="under_review" || status==="kiv")) return `${titleCase(status)} Updated`;
    if (event==="fire_safety_defect_recorded" && status===null) return "Fire Safety Defect Recorded";
    if (event==="all_linked_jobs_completed" && status===null && currentStatus==="closed") return "All linked jobs completed";
    return null;
  }
  if (event==="job_assigned" && status==="assigned") return "Job Assigned";
  if (event==="job_started" && status==="in_progress") return "In Progress";
  if (event==="job_monitoring" && status==="under_monitoring") return "Under Monitoring";
  if (event==="job_completed" && status==="completed") return "Completed";
  if (event==="job_transferred" && status===null) return "Job Transferred";
  if ((event==="job_status_changed" || event==="job_status_updated") && typeof status==="string" && jobStatuses.some(value=>value===status))
    return event==="job_status_updated" ? `${titleCase(status)} Updated` : titleCase(status);
  if (event==="appointment_created" && status===null) return "Appointment Created";
  if (event==="appointment_scheduled" && status===null) return "Appointment Scheduled For";
  if (event==="appointment_cancelled_schedule" && status===null) return "Cancelled appointment (scheduled for)";
  if (event==="appointment_rescheduled_schedule" && status===null) return "Rescheduled appointment (scheduled for)";
  if (event==="appointment_no_show" && status==="no_show") return "Tenant Not Available / No Show";
  if (event==="appointment_attendance_recorded" && status===null) return "Appointment Attendance Recorded";
  return null;
}

/** Read-only exact-record chronology. The server's timeline projection enforces
 * the same A/B scope and metric as the detail; a mismatched snapshot must not
 * be presented as this record or combined with a different current status.
 */
export async function loadUtmspaceDefectTimeline(db:Client,selection:UtmspaceDefectSelection,detail:UtmspaceDefectDetail):Promise<UtmspaceStatusTimelineEvent[]|null> {
  if (detail.kind!==selection.kind || detail.reference!==selection.reference) return null;
  const {data,error}=await db.rpc("utmspace_defect_timeline",{p_kind:selection.kind,p_reference:selection.reference,p_context:selection.context});
  if (error || !record(data) || data.kind!==selection.kind || data.reference!==selection.reference || data.block!==detail.block
    || data.current_status!==detail.status || !Array.isArray(data.events)) return null;
  const events:UtmspaceStatusTimelineEvent[]=[];
  for (const row of data.events) {
    if (!record(row) || !actualTimestamp(row.timestamp)) return null;
    const label=safeEventLabel(row.event,row.status,selection.kind,detail.status);
    if (!label) return null;
    events.push({label,at:row.timestamp,...checkedUtmspaceTimelineAttribution(row)});
  }
  return events;
}
