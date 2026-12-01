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
