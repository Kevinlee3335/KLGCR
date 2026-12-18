// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { checkoutResponsibilityFixture } from "@/test/checkout-responsibility-fixture";

const directory = "supabase/migrations";
const baseline = readFileSync(directory + "/20261218040540_checkout_report_round_dates.sql", "utf8");
const matching = readdirSync(directory).filter(name => name.endsWith("_checkout_current_round_completion_dates.sql"));
expect(matching).toHaveLength(1);
const migration = readFileSync(directory + "/" + matching[0], "utf8");
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roomId = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
type ReportRound = { report_at: string; previous_ready_at: string | null };
type Progress = { reference_no: string; reinspection_reports: ReportRound[]; current_round_completed_at: string | null };
type Snapshot = { progress: Progress[] };
const asDate = (value: string | null) => value ? new Date(value).toISOString() : null;

it("shows only evidenced completion in every report round without rewriting prior fields, audit, ACL or AB access", async () => {
  const db = new PGlite();
  try {
    await db.exec(checkoutResponsibilityFixture);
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
      insert into checkout_rooms(id,reference_no,block_id,room_no,created_at,status,occupancy_exception) values
        ('${roomId(1)}','single-completed',1,'A101','2026-12-01 04:00+00','ready_for_occupancy',NULL),
        ('${roomId(2)}','single-pending',2,'B102','2026-12-01 04:00+00','rectification',NULL),
        ('${roomId(3)}','second-completed',1,'A103','2026-12-03 04:00+00','ready_for_occupancy',NULL),
        ('${roomId(4)}','third-completed',2,'B104','2026-12-03 04:00+00','ready_for_occupancy',NULL),
        ('${roomId(5)}','second-pending',1,'A105','2026-12-03 04:00+00','second_inspection',NULL),
        ('${roomId(6)}','exception-not-completed',2,'B106','2026-12-03 04:00+00','ready_for_occupancy','already occupied, cleaning not done'),
        ('${roomId(7)}','unknown-ready',1,'A107','2026-12-03 04:00+00','ready_for_occupancy',NULL),
        ('${roomId(8)}','not-currently-ready',2,'B108','2026-12-03 04:00+00','rectification',NULL),
        ('${roomId(9)}','outside-ab',3,'C109','2026-12-03 04:00+00','ready_for_occupancy',NULL),
        ('${roomId(10)}','ready-with-no-evidence',1,'A110','2026-12-03 04:00+00','ready_for_occupancy',NULL),
        ('${roomId(11)}','exception-event-without-marker',2,'B111','2026-12-03 04:00+00','ready_for_occupancy',NULL),
        ('${roomId(12)}','same-time-round-order',1,'A112','2026-12-03 04:00+00','ready_for_occupancy',NULL);
      insert into checkout_history(checkout_room_id,created_at,action,from_status,to_status,notes) values
        ('${roomId(1)}','2026-12-02 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(1)}','2026-12-10 04:00+00','room_number_corrected','ready_for_occupancy','ready_for_occupancy','private audit'),
        ('${roomId(3)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(3)}','2026-12-16 04:00+00','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','private audit'),
        ('${roomId(3)}','2026-12-16 05:00+00','utmspace_pdf_confirmed_pending_append','second_inspection','second_inspection','private audit'),
        ('${roomId(3)}','2026-12-17 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(4)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(4)}','2026-12-16 04:00+00','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','private audit'),
        ('${roomId(4)}','2026-12-17 04:00+00','room_verified_ready','verification','ready_for_occupancy','private audit'),
        ('${roomId(4)}','2026-12-18 04:00+00','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','private audit'),
        ('${roomId(4)}','2026-12-19 04:00+00','super_admin_cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(4)}','2026-12-20 04:00+00','confirmed_wording_and_cleaner_scope','ready_for_occupancy','ready_for_occupancy','private audit'),
        ('${roomId(5)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(5)}','2026-12-16 04:00+00','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','private audit'),
        ('${roomId(6)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(6)}','2026-12-16 04:00+00','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','private audit'),
        ('${roomId(6)}','2026-12-17 04:00+00','occupancy_exception_ready','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(7)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(7)}','2026-12-17 04:00+00','unsupported_ready','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(8)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(9)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(10)}','2026-12-02 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','old evidence before record'),
        ('${roomId(11)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(11)}','2026-12-17 04:00+00','occupancy_exception_ready','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(12)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit'),
        ('${roomId(12)}','2026-12-12 04:00+00','utmspace_pdf_reinspection','ready_for_occupancy','second_inspection','private audit'),
        ('${roomId(12)}','2026-12-12 04:00+00','cleaning_completed','cleaning','ready_for_occupancy','private audit');
      grant usage on schema public,auth to authenticated;
      grant select on all tables in schema public to authenticated;
      alter table checkout_rooms enable row level security;
      alter table checkout_history enable row level security;
      create policy management_room_read on checkout_rooms for select to authenticated using(is_management());
      create policy management_history_read on checkout_history for select to authenticated using(is_management());
    `);
    await db.exec(baseline);
    await db.exec(`
      grant select on public.checkout_room_progress to authenticated;
      revoke all on public.utmspace_checkout_room_progress_private from public,anon,authenticated;
      revoke all on function public.utmspace_checkout_snapshot() from public,anon;
      grant execute on function public.utmspace_checkout_snapshot() to authenticated;
    `);
    const metadata = () => db.query(`select relname,relowner,relacl::text,reloptions from pg_class
      where oid in ('checkout_room_progress'::regclass,'utmspace_checkout_room_progress_private'::regclass) order by relname`);
    const functionMetadata = () => db.query(`select proowner,prosecdef,proacl::text,proconfig from pg_proc where oid='utmspace_checkout_snapshot()'::regprocedure`);
    const records = () => db.query(`select (select jsonb_agg(to_jsonb(r) order by id) from checkout_rooms r) rooms,
      (select jsonb_agg(to_jsonb(h) order by id) from checkout_history h) history`);
    const adminRows = (removeNewField: boolean) => db.query(`select jsonb_agg(to_jsonb(p)${removeNewField ? "-'current_round_completed_at'" : ""} order by reference_no) rows from checkout_room_progress p`);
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

    const { rows: progress } = await db.query<Progress>("select reference_no,reinspection_reports,current_round_completed_at from checkout_room_progress order by reference_no");
    const row = (ref: string) => progress.find(item => item.reference_no === ref)!;
    expect(asDate(row("single-completed").current_round_completed_at)).toBe("2026-12-02T04:00:00.000Z");
    expect(row("single-completed").reinspection_reports).toEqual([]);
    expect(row("single-pending").current_round_completed_at).toBeNull();
    expect(asDate(row("second-completed").current_round_completed_at)).toBe("2026-12-17T04:00:00.000Z");
    expect(row("second-completed").reinspection_reports.map(round => asDate(round.previous_ready_at))).toEqual(["2026-12-12T04:00:00.000Z"]);
    expect(asDate(row("third-completed").current_round_completed_at)).toBe("2026-12-19T04:00:00.000Z");
    expect(row("third-completed").reinspection_reports.map(round => asDate(round.previous_ready_at))).toEqual(["2026-12-12T04:00:00.000Z","2026-12-17T04:00:00.000Z"]);
    for (const ref of ["second-pending","exception-not-completed","unknown-ready","not-currently-ready","ready-with-no-evidence","exception-event-without-marker"]) {
      expect(row(ref).current_round_completed_at, ref).toBeNull();
    }
    expect(asDate(row("second-pending").reinspection_reports[0].previous_ready_at)).toBe("2026-12-12T04:00:00.000Z");
    expect(asDate(row("exception-not-completed").reinspection_reports[0].previous_ready_at)).toBe("2026-12-12T04:00:00.000Z");
    expect(asDate(row("same-time-round-order").current_round_completed_at)).toBe("2026-12-12T04:00:00.000Z");
    expect(asDate(row("same-time-round-order").reinspection_reports[0].previous_ready_at)).toBe("2026-12-12T04:00:00.000Z");
    expect(asDate(row("outside-ab").current_round_completed_at)).toBe("2026-12-12T04:00:00.000Z");

    await expect(db.query("select utmspace_checkout_snapshot()")).rejects.toThrow(/UTMSPACE viewer access required/);
    await db.exec(`reset role;set app.uid='${uid(11)}';set role authenticated`);
    expect((await db.query("select * from checkout_room_progress")).rows).toEqual([]);
    expect((await db.query("select * from checkout_history")).rows).toEqual([]);
    await expect(db.query("select * from utmspace_checkout_room_progress_private")).rejects.toThrow(/permission denied/);
    const snapshot = (await db.query<{snapshot: Snapshot}>("select utmspace_checkout_snapshot() snapshot")).rows[0].snapshot;
    expect(snapshot.progress).toHaveLength(11);
    expect(snapshot.progress.map(item => item.reference_no)).not.toContain("outside-ab");
    for (const item of snapshot.progress) {
      expect(asDate(item.current_round_completed_at)).toBe(asDate(row(item.reference_no).current_round_completed_at));
      expect(item.reinspection_reports).toEqual(row(item.reference_no).reinspection_reports);
    }
    expect(JSON.stringify(snapshot)).not.toMatch(/private audit|checkout_room_id|actor_id|utmspace_pdf_source/);
    await db.exec("reset role;set role anon");
    await expect(db.query("select utmspace_checkout_snapshot()")).rejects.toThrow(/permission denied/);
  } finally {
    await db.close();
  }
}, 60_000);
