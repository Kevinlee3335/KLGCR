import type { createClient } from "@/lib/supabase/server";
import { appointmentStatuses } from "@/lib/appointments";
import { complaintStatuses, jobStatuses, priorities } from "@/lib/phase2";
import type { UtmspaceMetrics } from "./utmspace-operations";

// Same ten metrics as the authorized dashboard. No arbitrary table/status/scope.
export const UTMSPACE_ACTIVITY_METRICS = {
  new_complaints: { title: "New Complaints", subtitle: "Needs triage", kind: "complaint" },
  intake_today: { title: "Today's Complaints", subtitle: "Received today · includes completed", kind: "complaint" },
  kiv_complaints: { title: "KIV Complaints", subtitle: "On hold · pending follow-up", kind: "complaint" },
  tenant_not_available: { title: "Tenant Not Available", subtitle: "Needs rescheduling", kind: "appointment" },
  today_jobs: { title: "Today's Jobs", subtitle: "Scheduled work today", kind: "job" },
  in_progress: { title: "In Progress", subtitle: "Active now", kind: "job" },
  pending_material: { title: "Pending Material", subtitle: "Awaiting material", kind: "job" },
  under_monitoring: { title: "Under Monitoring", subtitle: "Follow-up required", kind: "job" },
  completed_today: { title: "Completed Today", subtitle: "Completed today", kind: "job" },
  today_appointments: { title: "Today's Appointments", subtitle: "Scheduled visits", kind: "appointment" },
} as const satisfies Record<keyof UtmspaceMetrics, {title:string;subtitle:string;kind:string}>;

export type UtmspaceActivityMetric = keyof typeof UTMSPACE_ACTIVITY_METRICS;
export type UtmspaceActivityFilters = {metric: UtmspaceActivityMetric; page: number};
export type UtmspaceActivityRow = {
  reference:string; block:"A" | "B"; location:string; category:string; status:string;
  staff:string | null; priority:string | null; submitted_at:string | null;
  scheduled_for:string | null; appointment_at:string | null; assigned_at:string | null;
  started_at:string | null; completed_at:string | null;
};
export type UtmspaceActivityResult = {rows:UtmspaceActivityRow[];total:number;page:number};
export const UTMSPACE_ACTIVITY_PAGE_SIZE = 50;

type Client = Awaited<ReturnType<typeof createClient>>;
export function utmspaceActivityFilters(params:Record<string,string | string[] | undefined>):UtmspaceActivityFilters | null {
  if (Object.keys(params).some(key => key !== "metric" && key !== "page")) return null;
  const {metric,page:rawPage}=params;
  if (typeof metric !== "string" || !Object.prototype.hasOwnProperty.call(UTMSPACE_ACTIVITY_METRICS,metric)) return null;
  if (rawPage !== undefined && (typeof rawPage !== "string" || !/^[1-9]\d{0,5}$/.test(rawPage) || Number(rawPage) > 100000)) return null;
  return {metric:metric as UtmspaceActivityMetric,page:rawPage === undefined ? 1 : Number(rawPage)};
}

export function utmspaceActivityHref(metric:UtmspaceActivityMetric,page=1) {
  return `/utmspace/activity?metric=${metric}${page === 1 ? "" : `&page=${page}`}`;
}

const isRecord = (value:unknown):value is Record<string,unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const visibleCategories=new Set(["Room Maintenance","Bathroom","Air Conditioning","Plumbing","Electrical","Door","Furniture","Common Area","Floor","Wall","Ceiling","Lighting","Cleaning","Water Leakage","Water Supply","Window","Fire Safety","Other"]);
const nullableText = (value:unknown):value is string | null => value === null || typeof value === "string";
const nullableTimestamp = (value:unknown):value is string | null => value === null || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value)));
const nullableDate = (value:unknown):value is string | null => value === null || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value);

function normalizeActivityRow(value:unknown,metric:UtmspaceActivityMetric):UtmspaceActivityRow | null {
  // The DB protects the raw relations. Fail closed on scope or shape mismatches,
  // and copy only the intended public-facing display fields, never raw rows.
  if (!isRecord(value)) return null;
  const {reference,block,location,category,status,staff,priority,submitted_at,scheduled_for,appointment_at,assigned_at,started_at,completed_at}=value;
  const kind=UTMSPACE_ACTIVITY_METRICS[metric].kind;
  const statuses:readonly string[]=kind === "complaint" ? complaintStatuses : kind === "job" ? jobStatuses : appointmentStatuses;
  if ((block !== "A" && block !== "B") || typeof reference !== "string" || !(reference === "Reference withheld" || /^(KLGCR-)?(CMP|JOB)-[0-9]{4}-[0-9]{4,8}$/.test(reference)) || typeof location !== "string"
    || !(new RegExp(`^${block}\\d{3,4}(?:-[A-Z0-9]{1,3})?$`).test(location) || location === "Common area" || location === "Location withheld" || /^Level [1-8] · Wing [AB]$/.test(location))
    || typeof category !== "string" || !visibleCategories.has(category) || typeof status !== "string" || !statuses.includes(status)
    || !nullableText(staff) || !nullableText(priority) || (priority !== null && !priorities.some(item=>item === priority))
    || !nullableTimestamp(submitted_at) || !nullableDate(scheduled_for) || !nullableTimestamp(appointment_at)
    || !nullableTimestamp(assigned_at) || !nullableTimestamp(started_at) || !nullableTimestamp(completed_at)) return null;
  return {reference,block,location,category,status,staff,priority,submitted_at,scheduled_for,appointment_at,assigned_at,started_at,completed_at};
}

export async function loadUtmspaceActivity(db:Client,filters:UtmspaceActivityFilters):Promise<UtmspaceActivityResult | null> {
  const {data,error}=await db.rpc("utmspace_activity",{p_metric:filters.metric,p_page:filters.page});
  if (error || !isRecord(data) || !Array.isArray(data.rows) || typeof data.total !== "number" || !Number.isSafeInteger(data.total)
    || data.total < 0 || data.page !== filters.page) return null;
  const expected=Math.max(0, Math.min(UTMSPACE_ACTIVITY_PAGE_SIZE,data.total - (filters.page-1)*UTMSPACE_ACTIVITY_PAGE_SIZE));
  if (data.rows.length !== expected) return null;
  const rows:UtmspaceActivityRow[]=[];
  for (const value of data.rows) {
    const row=normalizeActivityRow(value,filters.metric);
    if (!row) return null;
    rows.push(row);
  }
  return { rows,total:data.total,page:filters.page };
}
