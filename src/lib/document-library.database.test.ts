// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { classifyDocument } from "./document-classification";
import type { DocumentLibrary } from "./document-library";

const db = new PGlite();
const sql = readFileSync("supabase/migrations/20261211075434_document_library_page.sql", "utf8");
const names = [
  "Block D (Approved Bomba Plan) - Roof Plan & Lift Motor Room.pdf",
  "7. Block A Lift Motor Room & Roof Plan ((Approved Passive Plan).pdf",
  "KLG Elevator PMA Series Number.pdf", "1. Key, Location & Layout Plan (Approval).pdf",
  "29. Schematic Details of Main Panels (Approval).pdf", "Block D (Approved Bomba Plan) - Level 4 - 6.pdf",
  "11. Block B Level 7 to Level 8 Floor Plan (Approved Passive Plan).pdf",
  "Legend layout for Block A - Level 2, 3, 4 and 5.xlsx","Legend layout for Block C - Level 3, 4, 5 & 6.xlsx",
  "Block ABCD with Room Numbering and Room Type.xlsx","Mock up for triple sharing - 1.JPG",
  "Unknown file.docx","COB-2026-058 rain.dwg","clinic.png","Furniture damage or loss.csv",
  "Pelan Pra Block C Level 02 - 05 floor.pdf","floor layout 01. Block B and Block D Level 3 to 7 floor 8.PDF",
  "100%_literal.other", "roof Block A level 07 (level 8 not included).pdf",
];
async function browse(category="",block="",level="",format="",search="",page=1,selection=false) {
  const result = await db.query<{ result: DocumentLibrary }>(
    "select public.document_library_page($1,$2,$3,$4,$5,$6,$7) as result", [category,block,level,format,search,page,selection]);
  return result.rows[0].result;
}

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create schema storage; create table storage.objects(bucket_id text,name text);
    alter table storage.objects enable row level security; create policy general_file_access on storage.objects for all using(true) with check(true);
    grant usage on schema storage to authenticated; grant select,insert,update,delete on storage.objects to authenticated;
    create function public.current_role() returns text language sql stable as $$select current_setting('test.role',true)$$;
    create table public.system_documents(id uuid primary key default gen_random_uuid(), file_name text, created_at timestamptz,
      category text, size_bytes bigint default 1, visible boolean default true);
    alter table public.system_documents enable row level security;
    create policy reader on public.system_documents for select using(visible);
    create policy writer on public.system_documents for update using(visible);
    create policy insertion on public.system_documents for insert with check(visible);
    create policy deletion on public.system_documents for delete using(visible);
    grant select,insert,delete,update(category) on public.system_documents to authenticated;`);
  await db.exec(sql);
  await db.exec(`insert into system_documents(file_name,created_at) select 'Misc ' || n || '.txt', '2026-01-01' from generate_series(1,1000) n;
    insert into system_documents(file_name,created_at,category,visible) values('Hidden clinic.pdf','2026-01-01',null,false),
    ('Original clinic.xlsx','2020-01-01','Lift Documents',true);`);
  for (const name of names) await db.query("insert into system_documents(file_name,created_at) values($1,'2020-01-01')",[name]);
  await db.exec("set role authenticated; set test.role = 'admin';");
}, 30000);
afterAll(async () => { await db.close(); });

it("checks exact totals, stable bounded pages and search beyond the first 1,000 while honoring RLS", async () => {
  const first = await browse();
  expect(first.total).toBe(1001+names.length);
  expect(first.matched).toBe(first.total);
  expect(first.documents).toHaveLength(25);
  expect(first.selection).toBeNull();
  expect(Object.values(first.counts).reduce((acc,count) => acc+count,0)).toBe(first.total);
  const last = await browse("","","","","",999999);
  expect(last.page).toBe(41);
  expect(last.documents).toHaveLength(names.length+1);
  expect(last.documents.every(d => !d.file_name.startsWith("Misc"))).toBe(true);
  expect((await browse("Lift Documents","","","Excel","CLINIC original")).documents.map(d => d.file_name)).toEqual(["Original clinic.xlsx"]);
  expect((await browse("","","","","%_")).documents.map(d => d.file_name)).toEqual(["100%_literal.other"]);
});

it("matches the existing filename classifier and combines category, block, level and type for legacy files", async () => {
  for (const name of names) {
    const { category, blocks, levels, roof, format } = classifyDocument(name);
    const correct = await browse(category, blocks[0] ?? "", roof ? "roof" : String(levels[0] ?? ""),format,name);
    expect(correct.documents.map(d => d.file_name),name).toContain(name);
    for (const candidate of [2,4,5,6,8]) {
      expect((await browse("","",String(candidate),"",name)).matched > 0, name + " level " + candidate).toBe(levels.includes(candidate));
    }
  }
  expect((await browse("Room Layout & Information","B","5","PDF","floor layout 01")).matched).toBe(1);
  expect((await browse("Room Layout & Information","A","5","PDF","floor layout 01")).matched).toBe(0);
}, 30000);

it("exposes only explicit matching selections up to 1,000 and rolls partial category changes back", async () => {
  expect((await browse("","","","","",1,true)).selection).toBeNull();
  const result = await browse("","","","","Misc",1,true);
  expect(result.selection).toHaveLength(1000);
  const id = result.documents[0].id;
  await expect(db.query("select set_document_library_categories($1,$2)",[[id,"00000000-0000-4000-8000-000000000000"],"Clinic Plans"])).rejects.toThrow("could not be updated");
  expect((await browse("Clinic Plans","","","","Misc")).matched).toBe(0);
  await db.query("select set_document_library_categories($1,$2)",[result.selection,"Clinic Plans"]);
  expect((await browse("Clinic Plans","","","","Misc")).matched).toBe(1000);
  await db.exec("insert into storage.objects values('system-documents','file'),('unrelated','other');set test.role='management_viewer'");
  await expect(db.query("insert into system_documents(file_name) values('Blocked.doc')")).rejects.toThrow("row-level security");
  expect((await db.query("update system_documents set category=null where id=$1 returning id",[id])).rows).toHaveLength(0);
  expect((await db.query("delete from system_documents where id=$1 returning id",[id])).rows).toHaveLength(0);
  await expect(db.query("insert into storage.objects values('system-documents','blocked')")).rejects.toThrow("row-level security");
  expect((await db.query("update storage.objects set name='blocked' where bucket_id='system-documents' returning name")).rows).toHaveLength(0);
  expect((await db.query("delete from storage.objects where bucket_id='system-documents' returning name")).rows).toHaveLength(0);
  expect((await db.query("update storage.objects set name='other2' where bucket_id='unrelated' returning name")).rows).toHaveLength(1);
  expect((await browse("","","","","Misc",1,true)).selection).toBeNull();
  await expect(db.query("select set_document_library_categories($1,$2)",[[id],null])).rejects.toThrow("Administrator access required");
  await db.exec("set test.role='gym_patrol'");
  expect((await browse()).total).toBe(0);
  await db.exec("reset role; set role anon");
  await expect(browse()).rejects.toThrow("permission denied");
});
