// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { checkoutResponsibilityFixture } from "@/test/checkout-responsibility-fixture";

const migration = readFileSync("supabase/migrations/20261218040540_checkout_report_round_dates.sql", "utf8");
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roomId = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
type ReportRound = { report_at: string; previous_ready_at: string | null };
type ProgressRow = { reference_no: string; reinspection_reports: ReportRound[] };
type Snapshot = { progress: ProgressRow[] };

it("retains exact original records, prior completion evidence, later report rounds, AB-only viewer projection and existing grants", async () => {
  const db = new PGlite();
  try {
    await db.exec(checkoutResponsibilityFixture);
    // Isolate the real migration's two progress views and snapshot RPC. Existing
    // classification helpers and status-report RPC are covered by other tests.
    await db.exec(`
      alter table checkout_rooms add column occupancy_exception text,
        add column reinspection_started_at timestamptz, add column batch_archived_at timestamptz;
      alter table checkout_defects add column work_scope text default 'klg';
      create function public.checkout_room_is_nonrepair_source(uuid) returns boolean language sql stable as $$select false$$;
      create function public.checkout_room_is_cleaning_only_source(uuid) returns boolean language sql stable as $$select false$$;
      create function public.checkout_is_cleaning_only_defect(text) returns boolean language sql stable as $$select false$$;
      create function public.checkout_is_repair_defect(text,text) returns boolean language sql stable as $$select true$$;
      create function public.checkout_status_report(date,text) returns jsonb language sql stable as $$select '{"rooms":[]}'::jsonb$$;
      create function public.is_utmspace_viewer() returns boolean language sql stable security definer as
        $$select exists(select 1 from public.profiles where id=auth.uid() and role='utmspace_viewer' and is_active and deleted_at is null)$$;
      insert into profiles(id,full_name,role) values('${uid(11)}','UTMSPACE','utmspace_viewer');
      insert into checkout_rooms(id,reference_no,block_id,room_no,created_at,status) values
        ('${roomId(1)}','A526-original',1,'A526','2026-12-03 04:00+00','second_inspection'),
        ('${roomId(2)}','B202-original',2,'B202','2026-12-01 04:00+00','ready_for_occupancy'),
        ('${roomId(3)}','A108-original',1,'A108','2026-12-04 04:00+00','second_inspection'),
        ('${roomId(4)}','C101-original',3,'C101','2026-12-05 04:00+00','second_inspection');
      insert into checkout_history(checkout_room_id,created_at,action,from_status,to_status,notes) values
        ('${roomId(1)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private history'),
        ('${roomId(1)}','2026-12-13 04:00+00','room_number_corrected','ready_for_occupancy','ready_for_occupancy','private history'),
        ('${roomId(1)}','2026-12-16 04:00+00','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','private history'),
        ('${roomId(1)}','2026-12-16 06:00+00','utmspace_pdf_confirmed_pending_append','second_inspection','second_inspection','private history'),
        ('${roomId(1)}','2026-12-17 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private history'),
        ('${roomId(1)}','2026-12-18 04:00+00','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','private history'),
        ('${roomId(1)}','2026-12-19 04:00+00','occupancy_exception_ready','cleaning','ready_for_occupancy','private history'),
        ('${roomId(1)}','2026-12-20 04:00+00','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','private history'),
        ('${roomId(1)}','2026-12-20 06:00+00','utmspace_pdf_confirmed_pending_append','second_inspection','second_inspection','private history'),
        ('${roomId(2)}','2026-12-03 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private history'),
        ('${roomId(3)}','2026-12-03 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','before this record'),
        ('${roomId(3)}','2026-12-16 04:00+00','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','private history'),
        ('${roomId(4)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private history'),
        ('${roomId(4)}','2026-12-16 04:00+00','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','private history'),
        ('${roomId(4)}','2026-12-16 05:00+00','utmspace_pdf_reinspection','second_inspection','second_inspection','not a Ready reopen');
      grant usage on schema public,auth to authenticated;
      grant select on all tables in schema public to authenticated;
      alter table checkout_rooms enable row level security;
      alter table checkout_history enable row level security;
      create policy management_room_read on checkout_rooms for select to authenticated using(is_management());
      create policy management_history_read on checkout_history for select to authenticated using(is_management());
    `);
    // Recreate the exact pre-change SQL (only the named additive changes
    // removed), then execute the actual migration under test against it.
    const previous = migration
      .replace(/CREATE INDEX IF NOT EXISTS checkout_history_report_round_dates_idx[\s\S]*?;/, "")
      .replace(/,\n    COALESCE\(\(\n        SELECT jsonb_agg\([\s\S]*?\) AS reinspection_reports/g, "")
      .replace("   'reinspection_reports', p.reinspection_reports,\n", "");
    expect(previous).not.toContain("AS reinspection_reports");
    expect(previous).not.toContain("'reinspection_reports',");
    await db.exec(previous);
    await db.exec(`
      grant select on public.checkout_room_progress to authenticated;
      revoke all on public.utmspace_checkout_room_progress_private from public,anon,authenticated;
      revoke all on function public.utmspace_checkout_snapshot() from public,anon;
      grant execute on function public.utmspace_checkout_snapshot() to authenticated;
    `);
    const metadata = () => db.query(`select relname,relacl::text,reloptions from pg_class
      where oid in ('checkout_room_progress'::regclass,'utmspace_checkout_room_progress_private'::regclass) order by relname`);
    const functionMetadata = () => db.query(`select prosecdef,proacl::text,proconfig from pg_proc where oid='utmspace_checkout_snapshot()'::regprocedure`);
    const records = () => db.query(`select (select jsonb_agg(to_jsonb(r) order by id) from checkout_rooms r) rooms,
      (select jsonb_agg(to_jsonb(h) order by id) from checkout_history h) history`);
    const adminRows = (removeNewField: boolean) => db.query(`select jsonb_agg(to_jsonb(p)${removeNewField ? "-'reinspection_reports'" : ""} order by reference_no) rows from checkout_room_progress p`);
    const beforeMeta = (await metadata()).rows;
    const beforeFunctionMeta = (await functionMetadata()).rows;
    const beforeRecords = (await records()).rows;
    await db.exec(`set app.uid='${uid(1)}';set role authenticated`);
    const beforeRows = (await adminRows(false)).rows;
    await db.exec("reset role");
    await db.exec(migration);
    expect((await metadata()).rows).toEqual(beforeMeta);
    expect((await functionMetadata()).rows).toEqual(beforeFunctionMeta);
    expect((await records()).rows).toEqual(beforeRecords);

    await db.exec("set role authenticated");
    expect((await adminRows(true)).rows).toEqual(beforeRows);
    const { rows: progress } = await db.query<ProgressRow>("select reference_no,reinspection_reports from checkout_room_progress order by reference_no");
    const a526 = progress.find(row => row.reference_no === "A526-original")!;
    const asDate = (value: string | null) => value ? new Date(value).toISOString() : null;
    expect(a526.reinspection_reports.map(x => [asDate(x.report_at),asDate(x.previous_ready_at)])).toEqual([
      ["2026-12-16T04:00:00.000Z","2026-12-12T04:00:00.000Z"],
      ["2026-12-18T04:00:00.000Z","2026-12-17T04:00:00.000Z"],
      ["2026-12-20T04:00:00.000Z",null],
    ]);
    expect(progress.find(row => row.reference_no === "B202-original")?.reinspection_reports).toEqual([]);
    expect(progress.find(row => row.reference_no === "A108-original")?.reinspection_reports[0].previous_ready_at).toBeNull();
    expect(progress.find(row => row.reference_no === "C101-original")?.reinspection_reports).toHaveLength(1);
    await expect(db.query("select utmspace_checkout_snapshot()")).rejects.toThrow(/UTMSPACE viewer access required/);
    await db.exec(`reset role;set app.uid='${uid(11)}';set role authenticated`);
    expect((await db.query("select * from checkout_room_progress")).rows).toEqual([]);
    expect((await db.query("select * from checkout_history")).rows).toEqual([]);
    await expect(db.query("select * from utmspace_checkout_room_progress_private")).rejects.toThrow(/permission denied/);
    const snapshot = (await db.query<{snapshot: Snapshot}>("select utmspace_checkout_snapshot() snapshot")).rows[0].snapshot;
    expect(snapshot.progress.map(row => row.reference_no).sort()).toEqual(["A108-original","A526-original","B202-original"]);
    expect(snapshot.progress.find(row => row.reference_no === "A526-original")?.reinspection_reports).toEqual(a526.reinspection_reports);
    expect(Object.keys(snapshot.progress.find(row => row.reference_no === "A526-original")!.reinspection_reports[0]).sort()).toEqual(["previous_ready_at","report_at"]);
    expect(JSON.stringify(snapshot)).not.toMatch(/private history|checkout_room_id|actor_id|utmspace_pdf_source/);
    await db.exec("reset role;set role anon");
    await expect(db.query("select utmspace_checkout_snapshot()")).rejects.toThrow(/permission denied/);
  } finally {
    await db.close();
  }
}, 60_000);

