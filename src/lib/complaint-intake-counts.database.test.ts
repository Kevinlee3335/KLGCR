// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("counts only visible complaints in a single Malaysia day, including year boundaries", async () => {
  const db = new PGlite();
  try {
    const path = "supabase/migrations";
    const migration = readdirSync(path).find(name => name.endsWith("_complaint_intake_counts.sql"));
    await db.exec(`
      create role authenticated;
      create role anon;
      create role service_role;
      create function public.is_management() returns boolean language sql stable as $$
        select current_setting('fixture.role') in ('admin','management_viewer')
      $$;
      create table public.complaints (
        status text, priority text, assigned_at timestamptz, visible boolean default true
      );
      alter table public.complaints enable row level security;
      create policy visible_complaints on public.complaints for select to authenticated using (visible);
      grant select on public.complaints to authenticated;
      ${readFileSync(path + "/" + migration, "utf8")}
      insert into public.complaints(status, priority) select 'new', 'normal' from generate_series(1,1100);
      insert into public.complaints values
        ('new', 'urgent', null, false),
        ('under_review', 'urgent', null, true),
        ('kiv', 'normal', null, true),
        ('assigned', 'normal', '2026-12-31T15:59:59.999Z', true),
        ('assigned', 'urgent', '2026-12-31T16:00:00Z', true),
        ('assigned', 'normal', '2027-01-01T15:59:59.999Z', true),
        ('assigned', 'normal', '2027-01-01T16:00:00Z', true),
        ('closed', 'urgent', '2027-01-01T04:00:00Z', true),
        ('rejected', 'urgent', null, true);
      set role authenticated;
      set fixture.role = 'admin';
    `);
    const read = async () => (await db.query<{ counts: unknown }>(
      "select public.complaint_intake_counts('2027-01-01') as counts"
    )).rows[0].counts;
    const expected = { new: 1100, under_review: 1, kiv: 1, assigned_today: 2, urgent: 2 };
    expect(await read()).toEqual(expected);
    await db.exec("set fixture.role = 'management_viewer'");
    expect(await read()).toEqual(expected);
    await db.exec("set fixture.role = 'maintenance_staff'");
    expect(await read()).toBeNull();
    await db.exec("reset role; delete from public.complaints where visible; set role authenticated; set fixture.role = 'admin'");
    expect(await read()).toEqual({ new: 0, under_review: 0, kiv: 0, assigned_today: 0, urgent: 0 });
    await db.exec("reset role; set role anon");
    await expect(read()).rejects.toThrow(/permission denied/);
  } finally { await db.close(); }
}, 30_000);
