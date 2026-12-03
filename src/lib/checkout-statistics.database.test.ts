// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { checkoutResponsibilityFixture } from "@/test/checkout-responsibility-fixture";

const migration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, "utf8");
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

it("preserves complete reports, participant visibility, ACLs and records for 121 rooms", async () => {
  const db = new PGlite();
  try {
    await db.exec(checkoutResponsibilityFixture);
    for (const name of [
      "20261123081202_checkout_batches_reports",
      "20261130074555_checkout_cleaning_only_routing",
      "20261201041750_checkout_cleaning_only_eleven_categories",
      "20261201044444_checkout_furniture_responsibility_scope",
      "20261201044808_checkout_responsibility_workflow_scope",
      "20261201163000_checkout_cleaner_handover_gate",
      "20261203044313_checkout_cobwebs_and_confirmed_translations",
    ]) {
      await db.exec(migration(name));
    }
    await db.exec(`set app.uid='${uid(1)}';
      insert into checkout_rooms(id,block_id,room_no,status,utmspace_defects,assigned_to,cleaner_id,created_at,ready_at)
      select ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
        1+n%4,'R'||n, (case n%5 when 0 then 'second_inspection' when 1 then 'rectification'
        when 2 then 'cleaning' when 3 then 'verification' else 'ready_for_occupancy' end)::checkout_status,
        case n%3 when 0 then 'Floor dirty' when 1 then 'Sink leaking' else 'No defect' end,
        '${uid(5)}'::uuid,case when n%5>=2 then '${uid(3)}'::uuid end,
        '2026-12-01 10:00+08',case when n%5=4 then '2026-12-03 09:00+08'::timestamptz end
      from generate_series(1,121) n;
      insert into checkout_defects(checkout_room_id,description,status)
      select id,utmspace_defects,case when status in ('verification','ready_for_occupancy') then 'rectified' else 'open' end::checkout_defect_status
      from checkout_rooms;
      insert into checkout_history(checkout_room_id,action,created_at)
      select id,'cleaning_completed','2026-12-03 08:00+08' from checkout_rooms where status in ('verification','ready_for_occupancy');
      insert into material_requests(checkout_room_id,status) select id,'pending' from checkout_rooms where status='rectification';
      grant usage on schema public,auth to authenticated;
      grant select on all tables in schema public to authenticated;
      alter table checkout_rooms enable row level security;
      create policy room_read on checkout_rooms for select to authenticated using(is_management() or assigned_to=auth.uid() or cleaner_id=auth.uid());
      alter table checkout_defects enable row level security;
      create policy defect_read on checkout_defects for select to authenticated using(exists(select 1 from checkout_rooms r where r.id=checkout_room_id));
      alter table checkout_history enable row level security;
      create policy history_read on checkout_history for select to authenticated using(exists(select 1 from checkout_rooms r where r.id=checkout_room_id));`);
    const metadata = () => db.query("select prosecdef,proconfig,proacl::text from pg_proc where oid='checkout_status_report(date,text)'::regprocedure");
    const records = () => db.query("select (select jsonb_agg(to_jsonb(r) order by id) from checkout_rooms r) rooms,(select jsonb_agg(to_jsonb(d) order by id) from checkout_defects d) defects,(select jsonb_agg(to_jsonb(h) order by id) from checkout_history h) history");
    const originalMeta = (await metadata()).rows;
    const originalRecords = (await records()).rows;
    const cases = [1,3,4,5,7].flatMap(actor => ["ALL","AB","CD"].flatMap(group => ["2026-11-30","2026-12-02","2026-12-03"].map(date => ({actor,group,date}))));
    const reports = async () => {
      const result: unknown[] = [];
      for (const c of cases) {
        await db.exec(`reset role;set app.uid='${uid(c.actor)}';set role authenticated;set plan_cache_mode=force_generic_plan`);
        result.push((await db.query("select checkout_status_report($1::date,$2) report",[c.date,c.group])).rows[0]);
      }
      await db.exec("reset role");
      return result;
    };
    const before = await reports();
    await db.exec(migration("20261203050348_checkout_statistics_materialized_rows"));
    await db.exec(migration("20261203051333_checkout_statistics_materialized_aggregates"));
    expect(await reports()).toEqual(before);
    expect((await metadata()).rows).toEqual(originalMeta);
    expect((await records()).rows).toEqual(originalRecords);
    const admin = before[cases.findIndex(c => c.actor===1 && c.group==="ALL" && c.date==="2026-12-03")] as {report:{total:number}};
    const otherCleaner = before[cases.findIndex(c => c.actor===4 && c.group==="ALL" && c.date==="2026-12-03")] as {report:{total:number}};
    expect(admin.report.total).toBe(121);
    expect(otherCleaner.report.total).toBe(0);
  } finally { await db.close(); }
}, 60_000);
