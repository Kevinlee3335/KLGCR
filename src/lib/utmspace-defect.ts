import type { createClient } from "@/lib/supabase/server";
import { appointmentStatuses } from "@/lib/appointments";
import { defectOptions } from "@/lib/maintenance-defect-options";
import { complaintStatuses, jobStatuses, priorities } from "@/lib/phase2";
import { UTMSPACE_ACTIVITY_METRICS, utmspaceActivityFilters, utmspaceActivityHref, type UtmspaceActivityMetric } from "./utmspace-activity";
import { utmspaceJobFilters, utmspaceJobsHref, type UtmspaceJobFilters } from "./utmspace-operations";

export type UtmspaceDefectKind="complaint"|"job";
export type UtmspaceDefectContext="maintenance_jobs"|UtmspaceActivityMetric;
export type UtmspaceDefectIdentity={kind:UtmspaceDefectKind;reference:string};
export type UtmspaceDefectOrigin=
  | {kind:"activity";metric:UtmspaceActivityMetric;page:number}
  | {kind:"jobs"|"dashboard";filters:UtmspaceJobFilters};
export type UtmspaceDefectSelection=UtmspaceDefectIdentity & {context:UtmspaceDefectContext;origin:UtmspaceDefectOrigin};

type Params=Record<string,string|string[]|undefined>;
const selectionKeys=new Set(["kind","reference","context"]);
const jobFilterKeys=new Set(["block","status","priority","date","sort","staff","search","page"]);
export function isUtmspaceDefectReference(kind:UtmspaceDefectKind,value:unknown):value is string {
  return typeof value === "string" && (kind === "complaint" ? /^(KLGCR-)?CMP-\d{4}-\d{4,8}$/ : /^(KLGCR-)?JOB-\d{4}-\d{4,8}$/).test(value);
}
function contextKind(context:UtmspaceDefectContext):UtmspaceDefectKind {
  return context === "maintenance_jobs" || UTMSPACE_ACTIVITY_METRICS[context].kind !== "complaint" ? "job" : "complaint";
}
export function utmspaceDefectHref(identity:UtmspaceDefectIdentity,origin:UtmspaceDefectOrigin):string|null {
  const context=origin.kind === "activity" ? origin.metric : "maintenance_jobs";
  // Never select by room number or text: each form is addressed by its unique source reference.
  if (contextKind(context) !== identity.kind || !isUtmspaceDefectReference(identity.kind,identity.reference)) return null;
  const params=new URLSearchParams({kind:identity.kind,reference:identity.reference,context});
  if (origin.kind === "activity") {
    if (origin.page > 1) params.set("page",String(origin.page));
  } else {
    params.set("from",origin.kind);
    for (const [key,value] of Object.entries(origin.filters)) if (value && key !== "page") params.set(key,String(value));
    if (origin.filters.page > 1) params.set("page",String(origin.filters.page));
  }
  return `/utmspace/defect?${params}`;
}
export function utmspaceDefectSelection(params:Params):UtmspaceDefectSelection|null {
  const {kind,reference,context}=params;
  if ((kind !== "complaint" && kind !== "job") || !isUtmspaceDefectReference(kind,reference)
    || (context !== "maintenance_jobs" && (typeof context !== "string" || !Object.prototype.hasOwnProperty.call(UTMSPACE_ACTIVITY_METRICS,context)))) return null;
  const scopedContext=context as UtmspaceDefectContext;
  if (contextKind(scopedContext) !== kind) return null;
  if (scopedContext === "maintenance_jobs") {
    if (Object.keys(params).some(key=>!selectionKeys.has(key) && key !== "from" && !jobFilterKeys.has(key))) return null;
    const from=params.from ?? "jobs";
    if (from !== "jobs" && from !== "dashboard") return null;
    const filters=utmspaceJobFilters(Object.fromEntries(Object.entries(params).filter(([key])=>jobFilterKeys.has(key))));
    if (!filters) return null;
    return {kind,reference,context:scopedContext,origin:{kind:from,filters}};
  }
  if (Object.keys(params).some(key=>!selectionKeys.has(key) && key !== "page")) return null;
  const filters=utmspaceActivityFilters({metric:scopedContext,page:params.page});
  if (!filters) return null;
  return {kind,reference,context:scopedContext,origin:{kind:"activity",...filters}};
}
export function utmspaceDefectBackHref(origin:UtmspaceDefectOrigin) {
  return origin.kind === "activity" ? utmspaceActivityHref(origin.metric,origin.page)
    : utmspaceJobsHref(origin.filters,origin.filters.page,origin.kind === "dashboard" ? "/utmspace" : "/utmspace/jobs");
}

// Result shape and defensive validation are kept separate from URL navigation.
export type UtmspaceDefectRecord={
  reference:string; block:"A"|"B"; location:string; category:string; status:string;
  priority:string|null; staff:string|null; defect_summary:string|null;
};
export type UtmspaceComplaintDetail=UtmspaceDefectRecord & {
  submitted_at:string|null;assigned_at:string|null;
};
export type UtmspaceJobDetail=UtmspaceDefectRecord & {
  assigned_at:string|null;scheduled_for:string|null;started_at:string|null;completed_at:string|null;
};
export type UtmspaceDefectAppointment={appointment_at:string;status:string;staff:string|null};
export type UtmspaceDefectDetail=UtmspaceComplaintDetail & UtmspaceJobDetail & {
  kind:UtmspaceDefectKind;
  linked_complaint:UtmspaceComplaintDetail|null;
  linked_jobs:UtmspaceJobDetail[];
  appointments:UtmspaceDefectAppointment[];
};

const record=(value:unknown):value is Record<string,unknown>=>!!value && typeof value==="object" && !Array.isArray(value);
const textOrNull=(value:unknown):value is string|null=>value===null || typeof value==="string";
const timestampOrNull=(value:unknown):value is string|null=>value===null || (typeof value==="string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value)));
const dateOrNull=(value:unknown):value is string|null=>value===null || (typeof value==="string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value);
const categories=new Set(["Room Maintenance","Bathroom","Air Conditioning","Plumbing","Electrical","Door","Furniture","Common Area","Floor","Wall","Ceiling","Lighting","Cleaning","Water Leakage","Water Supply","Window","Fire Safety","Other"]);
const knownSummaries=new Set<string>(["Hose Reel","Fire Extinguisher","Exit Sign","Emergency Light"].map(item=>`${item} — Inspection defect reported`));
for (const [area,items] of Object.entries(defectOptions)) {
  for (const [item,issues] of Object.entries(items)) {
    if(item==="Other") continue;
    knownSummaries.add(`${area} — ${item}`);
    for(const issue of issues) {
      if(issue==="Other") continue;
      knownSummaries.add(`${area} — ${item} — ${issue}`);
      knownSummaries.add(`${item} — ${issue}`);
    }
  }
}
function knownSummary(value:unknown):string|null {
  // Do not render unrecognized free text even if an RPC response is malformed.
  return typeof value==="string" && knownSummaries.has(value) ? value : null;
}
export function isUtmspaceRoomLocation(block:"A"|"B",location:string) {
  return new RegExp(`^${block}\\d{3,4}(?:-[A-Z0-9]{1,3})?$`).test(location);
}
function baseRecord(value:unknown,kind:UtmspaceDefectKind):UtmspaceDefectRecord|null {
  if(!record(value)) return null;
  const {reference,block,location,category,status,priority,staff,defect_summary}=value;
  const statuses:readonly string[]=kind==="complaint" ? complaintStatuses : jobStatuses;
  if(!isUtmspaceDefectReference(kind,reference) || (block!=="A" && block!=="B") || typeof location!=="string"
    || !(isUtmspaceRoomLocation(block,location) || location==="Common area" || location==="Location withheld" || /^Level [1-8] · Wing [AB]$/.test(location))
    || typeof category!=="string" || !categories.has(category) || typeof status!=="string" || !statuses.includes(status)
    || !textOrNull(priority) || (priority!==null && !priorities.some(item=>item===priority)) || !textOrNull(staff)) return null;
  return {reference,block,location,category,status,priority,staff,defect_summary:knownSummary(defect_summary)};
}
function complaintRecord(value:unknown):UtmspaceComplaintDetail|null {
  if(!record(value)) return null;
  const base=baseRecord(value,"complaint"),{submitted_at,assigned_at}=value;
  return base && timestampOrNull(submitted_at) && timestampOrNull(assigned_at) ? {...base,submitted_at,assigned_at} : null;
}
function jobRecord(value:unknown):UtmspaceJobDetail|null {
  if(!record(value)) return null;
  const base=baseRecord(value,"job"),{assigned_at,scheduled_for,started_at,completed_at}=value;
  return base && timestampOrNull(assigned_at) && dateOrNull(scheduled_for) && timestampOrNull(started_at) && timestampOrNull(completed_at)
    ? {...base,assigned_at,scheduled_for,started_at,completed_at} : null;
}
type Client=Awaited<ReturnType<typeof createClient>>;
export async function loadUtmspaceDefect(db:Client,selection:UtmspaceDefectSelection):Promise<UtmspaceDefectDetail|null> {
  const {data,error}=await db.rpc("utmspace_defect_detail",{p_kind:selection.kind,p_reference:selection.reference,p_context:selection.context});
  if(error || !record(data) || data.kind!==selection.kind || data.reference!==selection.reference
    || !Array.isArray(data.linked_jobs) || !Array.isArray(data.appointments)) return null;
  const base=selection.kind==="complaint" ? complaintRecord(data) : jobRecord(data);
  if(!base || (selection.context==="maintenance_jobs" && (!isUtmspaceRoomLocation(base.block,base.location) || base.category==="Common Area"))) return null;
  const {submitted_at,assigned_at,scheduled_for,started_at,completed_at}=data;
  if(!timestampOrNull(submitted_at) || !timestampOrNull(assigned_at) || !dateOrNull(scheduled_for) || !timestampOrNull(started_at) || !timestampOrNull(completed_at)) return null;
  if(selection.kind==="complaint" && (data.linked_complaint!==null || scheduled_for!==null || started_at!==null || completed_at!==null)
    || selection.kind==="job" && (data.linked_jobs.length!==0 || submitted_at!==null)) return null;
  let linked_complaint:UtmspaceComplaintDetail|null=null;
  if(data.linked_complaint!==null) {
    linked_complaint=complaintRecord(data.linked_complaint);
    if(!linked_complaint || linked_complaint.block!==base.block) return null;
  }
  const linked_jobs:UtmspaceJobDetail[]=[];
  for(const value of data.linked_jobs) {
    const job=jobRecord(value);
    if(!job || job.block!==base.block || linked_jobs.some(item=>item.reference===job.reference)) return null;
    linked_jobs.push(job);
  }
  const appointments:UtmspaceDefectAppointment[]=[];
  const appointmentContext=selection.context==="tenant_not_available" || selection.context==="today_appointments";
  if(appointmentContext ? !data.appointments.length : data.appointments.length!==0) return null;
  if(selection.context==="tenant_not_available" && data.appointments.length!==1) return null;
  for(const value of data.appointments) {
    if(!record(value) || !timestampOrNull(value.appointment_at) || value.appointment_at===null || typeof value.status!=="string"
      || !appointmentStatuses.some(status=>status===value.status) || !textOrNull(value.staff)
      || (selection.context==="tenant_not_available" ? value.status!=="no_show" : ["cancelled","no_show"].includes(value.status))) return null;
    appointments.push({appointment_at:value.appointment_at,status:value.status,staff:value.staff});
  }
  return {...base,kind:selection.kind,submitted_at,assigned_at,scheduled_for,started_at,completed_at,linked_complaint,linked_jobs,appointments};
}
