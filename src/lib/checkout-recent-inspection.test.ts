/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ tables: {} as Record<string, any[]> }));
vi.mock("@/lib/auth", () => ({ requireCheckoutInspector: async () => ({ id: "admin", role: "admin" }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from(table: string) {
  let columns = "";
  const filters: ((row: any) => boolean)[] = [];
  const query: any = {
    select(value: string) { columns = value; return query; },
    eq(key: string, value: unknown) { if (!key.includes(".")) filters.push(row => row[key] === value); return query; },
    in: () => query, is: () => query, not: () => query, gte: () => query, order: () => query,
    then(resolve: (value: unknown) => unknown) {
      let rows = (state.tables[table] || []).filter(row => filters.every(filter => filter(row)));
      if (table === "checkout_defects") rows = rows.map(row => Object.fromEntries(columns.split(",").map(key => [key, row[key]])));
      return Promise.resolve({ data: rows, error: null }).then(resolve);
    },
  };
  return query;
} }) }));

import { getRecentRoomInspection } from "@/app/(dashboard)/admin/checkouts/inspection/actions";

beforeEach(() => {
  state.tables = {
    checkout_rooms: [{ id: "room", created_at: new Date().toISOString(), status: "rectification", ready_at: null, inspection_checklist: {}, blocks: { code: "B" } }],
    checkout_defects: [
      { checkout_room_id: "room", description: "Wardrobe moldy", status: "open", rectified_at: null, work_scope: "utmspace_reference" },
      { checkout_room_id: "room", description: "Wardrobe dirty", status: "open", rectified_at: null, work_scope: "housekeeping" },
      { checkout_room_id: "room", description: "Window broken", status: "rectified", rectified_at: "2026-11-30T06:00:00Z", work_scope: "maintenance" },
    ],
    checkout_history: [],
  };
});

it("shows only our real repair count and actual completion date in the 30-day inspection notice", async () => {
  expect(await getRecentRoomInspection("B301")).toMatchObject({ record: {
    id: "room", defectCount: 1, remaining: 0, repairedAt: "2026-11-30T06:00:00Z", cleanedAt: null,
  } });
  expect(state.tables.checkout_defects[0]).toMatchObject({ status: "open", work_scope: "utmspace_reference" });
});

it("keeps old or unknown ownership repairs visible instead of assuming they are external", async () => {
  delete state.tables.checkout_defects[0].work_scope;
  expect(await getRecentRoomInspection("B301")).toMatchObject({ record: { defectCount: 2, remaining: 1 } });
});
