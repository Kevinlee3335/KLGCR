import type { createClient } from "@/lib/supabase/server";
import { jobStatuses, priorities } from "@/lib/phase2";

type Client = Awaited<ReturnType<typeof createClient>>;
export type UtmspaceMetrics = {
  new_complaints: number; intake_today: number; kiv_complaints: number;
  tenant_not_available: number; today_jobs: number; in_progress: number;
  pending_material: number; under_monitoring: number; completed_today: number;
  today_appointments: number;
};
export type UtmspaceJob = {
  job_no: string; block: "A" | "B"; room: string; category: string;
  staff: string | null; priority: string; status: string;
  assigned_at: string | null; started_at: string | null;
  completed_at: string | null; checkout_date: string | null;
};
export type UtmspaceJobResult = {
  rows: UtmspaceJob[]; staff: string[]; total: number; page: number;
};
export type UtmspaceJobFilters = {
  block: string; status: string; search: string; staff: string;
  priority: string; date: string; sort: "newest" | "room"; page: number;
};
export const UTMSPACE_JOB_PAGE_SIZE = 50;

const jobFilterKeys = ["block","status","priority","date","sort","staff","search","page"] as const;
export type UtmspaceJobsPath = "/utmspace" | "/utmspace/jobs";

export function utmspaceJobFilters(params: Record<string, string | string[] | undefined>): UtmspaceJobFilters | null {
  if (Object.keys(params).some(key => !jobFilterKeys.some(allowed => allowed === key))
    || jobFilterKeys.some(key => Array.isArray(params[key]))) return null;
  const one = (key: string) => typeof params[key] === "string" ? params[key].trim() : "";
  const block = one("block").toUpperCase(), status = one("status"), priority = one("priority");
  const date = one("date"), sort = one("sort") || "newest";
  if ((block && !["A", "B"].includes(block))
    || (status && !jobStatuses.some(value => value === status))
    || (priority && !priorities.some(value => value === priority))
    || (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
      || new Date(date).toISOString().slice(0, 10) !== date))
    || (sort !== "newest" && sort !== "room")) return null;
  const pageValue = one("page");
  if (pageValue && (!/^[1-9]\d{0,5}$/.test(pageValue) || Number(pageValue) > 100000)) return null;
  const page = pageValue ? Number(pageValue) : 1;
  return { block, status, search: one("search").slice(0,120), staff: one("staff").slice(0,160), priority, date, sort, page };
}

export async function loadUtmspaceMetrics(db: Client): Promise<UtmspaceMetrics | null> {
  const { data, error } = await db.rpc("utmspace_operational_metrics");
  return error || !data?.[0] ? null : data[0] as UtmspaceMetrics;
}

export async function loadUtmspaceJobs(db: Client, filters: UtmspaceJobFilters): Promise<UtmspaceJobResult | null> {
  const { data, error } = await db.rpc("utmspace_maintenance_jobs", {
    p_block: filters.block || null, p_status: filters.status || null, p_search: filters.search || null,
    p_staff: filters.staff || null, p_priority: filters.priority || null,
    p_date: filters.date || null, p_sort: filters.sort, p_page: filters.page,
  });
  return error || !data ? null : data as UtmspaceJobResult;
}

export function utmspaceJobsHref(filters: UtmspaceJobFilters, page: number, path: UtmspaceJobsPath = "/utmspace/jobs") {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value && key !== "page") params.set(key,String(value));
  }
  params.set("page", String(page));
  return `${path}?${params}${path === "/utmspace" ? "#maintenance-jobs" : ""}`;
}
