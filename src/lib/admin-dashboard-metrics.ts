import { loadAdminDashboardWorkload } from "@/lib/admin-dashboard-workload";
import type { createClient } from "@/lib/supabase/server";

type DashboardClient = Awaited<ReturnType<typeof createClient>>;
type Workload = Awaited<ReturnType<typeof loadAdminDashboardWorkload>>;
type Totals = Record<"new_complaints" | "today_tasks" | "completed_today", number>;
type Card = "kiv_complaints" | "completion_photos" | "today_appointments" | "waiting_checkout" | "kiv_jobs";
type Metrics = Totals & Required<Workload["jobs"]> & Record<Card | "intake_today" | "out_of_stock" | "near_reorder", number>;

export function loadAdminDashboardMetrics(db: DashboardClient, today: string) {
  const summary = Promise.resolve(db.rpc("admin_dashboard_metrics", { p_date: today }, { get: true }));

  // Older deployments or a failed aggregate can still stream each existing query independently.
  // An empty result or denied request must not be reinterpreted as permission to read the tables.
  async function select<T>(read: (row: Metrics) => T, fallback: () => PromiseLike<T | null>) {
    const { data, error, status } = await summary;
    if (status === 401 || status === 403 || error?.code === "42501") return null;
    if (error) return fallback();
    return data?.[0] ? read(data[0]) : null;
  }

  function count(field: Card, fallback: () => PromiseLike<{ count: number | null; error: unknown }>) {
    return select(row => row[field], async () => {
      const result = await fallback();
      return result.error ? null : result.count;
    });
  }

  const head = { count: "exact", head: true } as const;
  return {
    totals: select<Totals>(row => row, async () => {
      const { data, error } = await db.rpc("admin_dashboard_counts");
      return error ? null : data?.[0] ?? null;
    }),
    workload: select<Workload>(row => ({
      jobs: {
        assigned: row.assigned, in_progress: row.in_progress, pending_material: row.pending_material,
        under_monitoring: row.under_monitoring, completed: row.completed,
      },
      inventory: { outOfStock: row.out_of_stock, nearReorder: row.near_reorder },
    }), () => loadAdminDashboardWorkload(db)),
    intake: select<number>(row => row.intake_today, async () => {
      const { data, error } = await db.rpc("complaint_intake_summary", { p_date: today, p_group: "ALL" });
      return error ? null : data?.total ?? null;
    }),
    kiv: count("kiv_complaints", () => db.from("complaints").select("id", head).eq("status", "kiv")),
    appointments: count("today_appointments", () => db.from("appointments").select("id", head)
      .eq("appointment_date", today).not("status", "in", '("cancelled","no_show")')),
    photos: count("completion_photos", () => db.from("maintenance_jobs").select("id", head)
      .eq("status", "completed").gte("completed_at", "2026-09-27T00:00:00+08:00")),
    kivJobs: count("kiv_jobs", () => db.from("maintenance_jobs").select("id", head).eq("status", "kiv")),
    waiting: count("waiting_checkout", () => db.from("maintenance_jobs").select("id", head).eq("status", "waiting_checkout")),
  };
}
