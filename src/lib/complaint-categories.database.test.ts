// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("returns every distinct visible category, even past 1,000 duplicates, and denies anonymous access", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create table public.complaints (category text, visible boolean);
      alter table public.complaints enable row level security;
      create policy allowed_complaints on public.complaints for select to authenticated using (visible);
      grant select on public.complaints to authenticated;
      insert into public.complaints select 'Electrical', true from generate_series(1, 1100);
      insert into public.complaints values ('Windows', true), ('Private', false), ('', true), (null, true);
    `);
    await db.exec(readFileSync("supabase/migrations/20261210082440_visible_complaint_categories.sql", "utf8"));
    await db.exec("set role authenticated");
    const read = () => db.query<{ categories: string[] }>("select public.visible_complaint_categories() as categories");
    expect((await read()).rows).toEqual([{ categories: ["Electrical", "Windows"] }]);
    await db.exec("reset role; delete from public.complaints where visible; set role authenticated;");
    expect((await read()).rows).toEqual([{ categories: [] }]);
    await db.exec("reset role; set role anon;");
    await expect(read()).rejects.toThrow(/permission denied/);
  } finally { await db.close(); }
}, 30_000);
