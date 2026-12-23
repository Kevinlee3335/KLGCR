// @vitest-environment node
import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { loadAdminDashboardMetrics } from "./admin-dashboard-metrics";

function client(fetch: typeof globalThis.fetch) {
  return createClient("https://dashboard.example", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch },
  });
}

it("falls back to independent live metrics on an older schema and isolates a failed count", async () => {
  const release = Promise.withResolvers<void>();
  const urls: URL[] = [];
  const db = client(async (input, init) => {
    const url = new URL(String(input));
    urls.push(url);
    switch (url.pathname.split("/").pop()) {
      case "admin_dashboard_metrics": return Response.json({ code: "PGRST202" }, { status: 404 });
      case "admin_dashboard_counts": return Response.json([{ new_complaints: 9, today_tasks: 4, completed_today: 1 }]);
      case "admin_dashboard_workload_counts": return Response.json([{
        assigned: 3, in_progress: 4, pending_material: 2, under_monitoring: 5, completed: 6,
        out_of_stock: 7, near_reorder: 8,
      }]);
      case "complaint_intake_summary": return Response.json({ total: 15 });
      case "appointments": {
        await release.promise;
        return new Response(null, { status: 400 });
      }
      default:
        expect(init?.method).toBe("HEAD");
        return new Response(null, { headers: { "Content-Range": "0-1/2" } });
    }
  });
  const metrics = loadAdminDashboardMetrics(db, "2026-12-14");
  try {
    expect(await metrics.intake).toEqual(15);
    expect((await metrics.totals)?.completed_today).toEqual(1);
    expect((await metrics.workload)?.inventory).toEqual({ outOfStock: 7, nearReorder: 8 });
    expect(await metrics.waiting).toEqual(2);
    expect(await metrics.kivJobs).toEqual(2);
    expect(await metrics.kiv).toEqual(2);
    expect(await metrics.photos).toEqual(2);
  } finally { release.resolve(); }
  expect(await metrics.appointments).toBeNull();
  expect(urls.map(url => url.searchParams.get("status"))).toEqual(expect.arrayContaining([
    "eq.kiv", "eq.waiting_checkout", "eq.completed", 'not.in.("cancelled","no_show")',
  ]));
  expect(urls.some(url => url.searchParams.get("appointment_date") === "eq.2026-12-14")).toBe(true);
  expect(urls.some(url => url.searchParams.get("completed_at") === "gte.2026-09-27T00:00:00+08:00")).toBe(true);
});

it.each([200, 401, 403])("does not retry empty or restricted results (%s)", async status => {
  const fetch = vi.fn(async () => Response.json(status === 200 ? [] : { code: "42501" }, { status }));
  const metrics = loadAdminDashboardMetrics(client(fetch), "2026-12-14");
  expect(await Promise.all(Object.values(metrics))).toEqual(Array(8).fill(null));
  expect(fetch).toHaveBeenCalledTimes(1);
});
