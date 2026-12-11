// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { checkoutResponsibilityFixture } from "@/test/checkout-responsibility-fixture";

const migrations = [
  "20261123081202_checkout_batches_reports.sql",
  "20261130074555_checkout_cleaning_only_routing.sql",
  "20261201041750_checkout_cleaning_only_eleven_categories.sql",
  "20261201044444_checkout_furniture_responsibility_scope.sql",
  "20261201044808_checkout_responsibility_workflow_scope.sql",
  "20261201163000_checkout_cleaner_handover_gate.sql",
  "20261203044313_checkout_cobwebs_and_confirmed_translations.sql",
  "20261203051333_checkout_statistics_materialized_aggregates.sql",
  "20261211065438_checkout_pending_material_rooms.sql",
];

it("matches the status report for mixed repairs, assignments, Malaysia dates and management row visibility", async () => {
  const db = new PGlite();
  try {
    await db.exec(checkoutResponsibilityFixture);
    for (const file of migrations) {
      await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
    }
    await db.exec(`
      set app.uid='00000000-0000-4000-8000-000000000001';
      insert into checkout_rooms(block_id,room_no,status,assigned_to,created_at)
      select 1 + n%4, n::text,
        case when n=5 then 'second_inspection' else 'rectification' end::checkout_status,
        case when n<>2 then '00000000-0000-4000-8000-000000000005'::uuid end,
        ((now() at time zone 'Asia/Kuala_Lumpur')::date + 1)::timestamp at time zone 'Asia/Kuala_Lumpur'
          - case when n=6 then interval '0' else interval '1 microsecond' end
      from generate_series(1,13) n;
      update checkout_rooms set deleted_at=now() where room_no='7';
      insert into material_requests(checkout_room_id,status)
      select id,case when room_no='2' then 'approved' when room_no='9' then 'issued' else 'pending' end from checkout_rooms;
      insert into material_requests(checkout_room_id,status) select id,'approved' from checkout_rooms where room_no='1';
      alter table checkout_defects disable trigger set_checkout_defect_work_scope;
      insert into checkout_defects(checkout_room_id,description,work_scope,status)
      select id,case when room_no='3' then 'Floor dirty' else 'Sink leaking' end,
        case when room_no='4' then 'utmspace_reference' else 'maintenance' end,
        case when room_no='10' then 'rectified' else 'open' end::checkout_defect_status
      from checkout_rooms where room_no<>'11';
      insert into checkout_defects(checkout_room_id,description,work_scope) select id,'Floor dirty','housekeeping' from checkout_rooms where room_no='1';
      alter table checkout_defects enable trigger set_checkout_defect_work_scope;
      alter table checkout_rooms disable trigger guard_checkout_batch;
      update checkout_rooms set batch_archived_at=now() where room_no='8';
      alter table checkout_rooms enable trigger guard_checkout_batch;
      grant usage on schema public,auth to authenticated;
      grant select on all tables in schema public to authenticated;
      alter table checkout_rooms enable row level security;
      create policy room_read on checkout_rooms for select to authenticated using (
        public.is_admin() or (public.is_management() and room_no<>'12') or assigned_to=auth.uid()
      );
      alter table material_requests enable row level security;
      create policy request_read on material_requests for select to authenticated using (
        public.is_admin() or exists(select 1 from checkout_rooms r where r.id=checkout_room_id and r.room_no<>'13')
      );
    `);
    for (const [actor, expectedRooms] of [
      ["00000000-0000-4000-8000-000000000001", ["1", "12", "13", "2"]],
      ["00000000-0000-4000-8000-000000000007", ["1", "2"]],
    ] as const) {
      await db.exec(`reset role;set app.uid='${actor}';set role authenticated`);
      const original = await db.query(`select r->>'id' as id,r->>'room_no' as room_no,r->>'block' as block,
        r->>'assigned_to' as assigned_to,r->>'maintenance' as maintenance
        from jsonb_array_elements(checkout_status_report((now() at time zone 'Asia/Kuala_Lumpur')::date,'ALL')->'rooms') r
        where r->>'maintenance_status'='Pending Material' order by room_no`);
      const focused = await db.query<{room_no:string}>(`select * from checkout_pending_material_rooms order by room_no`);
      expect(focused.rows).toEqual(original.rows);
      expect(focused.rows.map(r => r.room_no)).toEqual(expectedRooms);
      expect((await db.query("select room_no from checkout_pending_material_rooms where assigned_to is null")).rows)
        .toEqual([{room_no:"2"}]);
    }
    await db.exec("reset role;set app.uid='00000000-0000-4000-8000-000000000005';set role authenticated");
    expect((await db.query("select id from checkout_pending_material_rooms")).rows).toEqual([]);
    expect((await db.query("select has_table_privilege('anon','checkout_pending_material_rooms','SELECT') allowed")).rows)
      .toEqual([{allowed:false}]);
  } finally {
    await db.close();
  }
}, 30000);
