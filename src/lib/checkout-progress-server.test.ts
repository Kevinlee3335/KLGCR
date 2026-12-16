import { expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCheckoutOverviewRooms, loadCheckoutProgressPage } from "./checkout-progress.server";

function database() {
  const external = { description: "Wardrobe moldy", status: "open", work_scope: "utmspace_reference" };
  const rooms = [
    { id: "reference", room_no: "B301", utmspace_defects: "Wardrobe moldy", defects: [external] },
    { id: "cleaning", room_no: "B302", utmspace_defects: "Wardrobe moldy\nFan dirty", defects: [external, { description: "Fan dirty", status: "open", work_scope: "housekeeping" }] },
    { id: "unknown", room_no: "B303", utmspace_defects: "Table moldy", defects: [{ description: "Table moldy", status: "open" }] },
    { id: "conflict", room_no: "B304", utmspace_defects: "Wardrobe moldy\nWindow broken", defects: [external] },
  ].map(room => ({ ...room, status: "second_inspection", assigned_to: null, cleaner_id: null, block: { code: "B" } }));
  return { from(table: string) {
    let selection = "";
    const query = {
      select(value: string) { selection = value; return query; },
      order: () => query, range: () => query, is: () => query,
      then(resolve: (value: unknown) => unknown) {
        if (table === "checkout_room_progress") return Promise.resolve({ data: null, error: { code: "PGRST205" } }).then(resolve);
        const data = rooms.map(room => ({ ...room, defects: room.defects.map(defect => selection.includes("work_scope") ? defect : { description: defect.description, status: defect.status }) }));
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    return query;
  } } as unknown as SupabaseClient;
}

it("retains trusted work scopes through legacy progress loading and cleaner eligibility", async () => {
  const overview = await loadCheckoutOverviewRooms(database());
  expect(overview.error).toBeNull();
  expect(overview.rooms).toEqual([
    { id: "reference", room_no: "B301", block_code: "B", defect_count: 0, can_assign_maintenance: false, can_assign_cleaner: true },
    { id: "cleaning", room_no: "B302", block_code: "B", defect_count: 0, can_assign_maintenance: false, can_assign_cleaner: true },
    { id: "unknown", room_no: "B303", block_code: "B", defect_count: 1, can_assign_maintenance: true, can_assign_cleaner: false },
    { id: "conflict", room_no: "B304", block_code: "B", defect_count: 0, can_assign_maintenance: false, can_assign_cleaner: false },
  ]);
  const page = await loadCheckoutProgressPage(database(), { block: "all", status: "", room: "" }, 1);
  expect(page.paginated).toBe(false);
  expect(page.rows[0]).toMatchObject({ status: "second_inspection", defects: [{ work_scope: "utmspace_reference", status: "open" }] });
});

it("counts only current-round repair findings and never treats prior paint as unfinished", async () => {
  const prior = "2026-11-30T00:00:00.000Z", current = "2026-12-16T04:00:00.000Z";
  const base = {
    room_no: "B108", status: "second_inspection", assigned_to: null, cleaner_id: null, block: { code: "B" },
    utmspace_defects: "Wall moldy\nFan dirty", reinspection_started_at: current,
    painting: [{ status: "completed", created_at: prior }],
  };
  const history = [
    { description: "Wall moldy", status: "rectified", work_scope: "maintenance", created_at: prior },
    { description: "Fan dirty", status: "open", work_scope: "housekeeping", created_at: prior },
  ];
  const repairs = { ...base, id: "repair", defects: [...history,
    { description: "Wall moldy", status: "open", work_scope: "maintenance", created_at: current }] };
  const cleaning = { ...base, id: "clean", defects: [...history,
    { description: "Floor dirty", status: "open", work_scope: "housekeeping", created_at: current }] };
  const blockedRepair = { ...cleaning, id: "old-open-repair", defects: [...cleaning.defects,
    { description: "Door broken", status: "open", work_scope: "maintenance", created_at: prior }] };
  const blockedPainting = { ...cleaning, id: "old-open-painting", painting: [{ status: "assigned", created_at: prior }] };
  const db = { from(table: string) {
    let selection = "";
    const query = {
      select(value: string) { selection = value; return query; },
      order: () => query, range: () => query, is: () => query,
      then(resolve: (value: unknown) => unknown) {
        if (table === "checkout_room_progress") return Promise.resolve({ data: null, error: { code: "PGRST205" } }).then(resolve);
        expect(selection).toContain("reinspection_started_at");
        expect(selection).toContain("checkout_defects(description,status,work_scope,created_at)");
        expect(selection).toContain("checkout_paint_tasks(status,created_at)");
        return Promise.resolve({ data: [repairs, cleaning, blockedRepair, blockedPainting], error: null }).then(resolve);
      },
    };
    return query;
  } } as unknown as SupabaseClient;
  const overview = await loadCheckoutOverviewRooms(db);
  expect(overview.rooms.map(room=>[room.id,room.defect_count,room.can_assign_maintenance,room.can_assign_cleaner])).toEqual([
    ["repair",1,true,false],["clean",0,false,true],["old-open-repair",1,true,false],["old-open-painting",0,false,false],
  ]);
  const page = await loadCheckoutProgressPage(db,{block:"all",status:"",room:""},1);
  expect(page.rows[0]).toMatchObject({defects:repairs.defects,painting:repairs.painting});
});
