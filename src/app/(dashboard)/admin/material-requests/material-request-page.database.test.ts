// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";

const db = new PGlite();
const migration = readdirSync("supabase/migrations").find(name => name.endsWith("_management_material_request_page.sql"))!;

beforeAll(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create function is_management() returns boolean language sql stable as
      $$ select current_setting('test.role') in ('admin', 'management_viewer') $$;
    create table material_requests(id int, request_no text, status text, note text, rejection_reason text,
      created_at timestamptz default '2026-11-05', checkout_room_id int, job_id int, requested_by int);
    create table blocks(id int, code text);
    create table checkout_rooms(id int, block_id int, reference_no text, room_no text);
    create table maintenance_jobs(id int, block_id int, job_no text, room_no text);
    create table profiles(id int, full_name text);
    create table inventory_items(id int, item_code text, description text, balance_qty numeric, unit text);
    create table material_request_items(id int, request_id int, inventory_item_id int, other_item_name text,
      requested_qty numeric, approved_qty numeric, issued_qty numeric, line_status text, decision_reason text);
    create table material_request_item_history(id int, request_id int, action text, old_values jsonb,
      new_values jsonb, reason text, created_at timestamptz, actor_id int);
    grant select on all tables in schema public to authenticated;
    alter table material_requests enable row level security;
    create policy visible_requests on material_requests for select using(id <> 1004);
    alter table inventory_items enable row level security;
    create policy visible_items on inventory_items for select using(id <> 9);
    insert into material_requests(id, request_no, status, checkout_room_id, job_id, requested_by)
      select n, 'MR-' || n, case when n <= 26 then 'pending' when n = 1003 then 'approved' else 'issued' end,
        case when n = 1003 then 1 end, case when n = 1002 then 2 end, 3 from generate_series(1,1004) n;
    insert into blocks values (1,'C'),(2,'B');
    insert into checkout_rooms values (1,1,'CO-1','201');
    insert into maintenance_jobs values (2,2,'JOB-1','202');
    insert into profiles values (3,'Requester'),(4,'Reviewer');
    insert into inventory_items values (7,'M-01','Cement',12.5,'KG'),(9,'M-02','Hidden',0,'PCS');
    insert into material_request_items values
      (1,1003,7,null,2.5,2,1,'active',null),(2,1003,null,'Unmatched',1,null,0,'rejected','Wrong material'),
      (3,1002,9,null,1,1,1,'active',null);
    insert into material_request_item_history values
      (4,1003,'edit','{"requested_qty":1}','{"requested_qty":2.5}','Corrected weight','2026-11-10',4);
    ${readFileSync("supabase/migrations/" + migration, "utf8")}
    set role authenticated;
    set test.role = 'admin';
  `);
}, 30_000);

afterAll(async () => { await db.close(); });

async function readPage(status = "all", page = 1) {
  const output = await db.query<{ result: {
    counts: Record<string, number>; rows: { id: number }[]; page: number;
  } }>("select management_material_request_page($1,$2) as result", [status, page]);
  return output.rows[0].result;
}

it("counts the whole visible archive, with a stable order and a valid last page", async () => {
  const first = await readPage();
  expect(first.counts).toEqual({ all: 1003, pending: 26, approved: 1 });
  expect(first.rows.map(row => row.id)).toEqual(Array.from({ length: 25 }, (_, i) => 1003 - i));
  const last = await readPage("pending", Number.MAX_SAFE_INTEGER);
  expect(last.page).toBe(2);
  expect(last.rows.map(row => row.id)).toEqual([1]);
  expect(last.counts).toEqual(first.counts);
  expect((await readPage("approved", -5)).page).toBe(1);
  expect(await readPage("invalid")).toBeNull();
});

it("keeps stock, line decisions, unmatched items, evidence, staff and both room sources", async () => {
  const result = await readPage();
  expect(result.rows[0]).toMatchObject({
    request_no: "MR-1003", checkout: { reference_no: "CO-1", block: { code: "C" }, room_no: "201" },
    job: null, staff: { full_name: "Requester" },
    history: [{ action: "edit", reason: "Corrected weight", actor: { full_name: "Reviewer" },
      old_values: { requested_qty: 1 }, new_values: { requested_qty: 2.5 } }],
    items: expect.arrayContaining([
      expect.objectContaining({ requested_qty: 2.5, approved_qty: 2, issued_qty: 1,
        item: { item_code: "M-01", description: "Cement", balance_qty: 12.5, unit: "KG" } }),
      expect.objectContaining({ other_item_name: "Unmatched", item: null, line_status: "rejected", decision_reason: "Wrong material" }),
    ]),
  });
  expect(result.rows[1]).toMatchObject({ job: { job_no: "JOB-1", block: { code: "B" } }, checkout: null,
    items: [{ inventory_item_id: 9, item: null }], history: [] });
  expect(result.rows[2]).toMatchObject({ history: [], items: [] });
});

it("enforces management access and underlying RLS for nested records", async () => {
  try {
    await db.exec("set test.role='management_viewer'");
    expect((await readPage()).counts.all).toBe(1003);
    await db.exec("set test.role='maintenance_staff'");
    expect(await readPage()).toBeNull();
    await db.exec("reset role; set role anon");
    await expect(readPage()).rejects.toThrow(/permission denied/);
  } finally {
    await db.exec("reset role; set role authenticated; set test.role='admin'");
  }
});
