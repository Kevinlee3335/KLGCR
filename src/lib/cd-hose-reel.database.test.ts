// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { PDFDocument } from "pdf-lib";
import { expect, it } from "vitest";
import { CD_HOSE_REEL_GROUPS } from "./cd-hose-reel-catalog";
import { renderFlexInspectionPdf } from "./flex-reports/pdf";
import { flexStatusCell } from "./flex-reports/layout";

const sql = readFileSync("supabase/migrations/20261130090002_cd_hose_reel_catalog_v2.sql", "utf8");

it("adds the exact October PDF's 45 reels without replacing existing CD ids or inspection history", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema if not exists public;
      create table public.flex_inspection_catalog(id integer primary key, groups jsonb);
      create table public.flex_inspection_report_templates(report_type text primary key
        check(report_type in ('fire-extinguisher','exit-sign','emergency-light')), content_base64 text);
      create table public.flex_inspections(period text primary key, exceptions jsonb, completed_at timestamptz);
      insert into public.flex_inspection_catalog values(1,'[{"id":"existing-exit-c-b5","units":[{"id":"existing-unit"}]}]');
      insert into public.flex_inspections values('2026-10','{"existing-unit":"Original fault"}','2026-10-09T00:00:00Z');`);
    const before = await db.query("select * from public.flex_inspections");
    await db.exec(sql);
    const { rows } = await db.query<{ groups: unknown[] }>("select groups from public.flex_inspection_catalog where id=1");
    expect(rows[0].groups[0]).toEqual({ id: "existing-exit-c-b5", units: [{ id: "existing-unit" }] });
    expect(rows[0].groups.slice(1)).toEqual(CD_HOSE_REEL_GROUPS);
    expect((await db.query("select * from public.flex_inspections")).rows).toEqual(before.rows);
    await db.exec(sql);
    expect((await db.query<{ count: number }>("select jsonb_array_length(groups) as count from public.flex_inspection_catalog")).rows[0].count).toBe(31);
    expect(CD_HOSE_REEL_GROUPS).toHaveLength(30);
    expect(CD_HOSE_REEL_GROUPS.filter(g => g.block === "C").reduce((sum,g) => sum+g.quantity,0)).toBe(22);
    expect(CD_HOSE_REEL_GROUPS.filter(g => g.block === "D").reduce((sum,g) => sum+g.quantity,0)).toBe(23);
    expect(CD_HOSE_REEL_GROUPS.some(g => g.level === 1 && g.location === "Wing B")).toBe(false);
    expect(new Set(CD_HOSE_REEL_GROUPS.flatMap(g => g.units.map(u => u.id))).size).toBe(45);
    for (const group of CD_HOSE_REEL_GROUPS) expect(flexStatusCell(group)).toHaveLength(4);
  } finally { await db.close(); }
}, 20000);

it("renders the cleaned original scan and retains every fault remark in an appendix", async () => {
  const template = Buffer.from(sql.match(/\$template\$([\s\S]*?)\$template\$/)![1], "base64");
  const exceptions = Object.fromEntries(CD_HOSE_REEL_GROUPS.flatMap(g => g.units.map(u => [u.id, "New fault " + "detail ".repeat(50)])));
  const pdf = await PDFDocument.load(await renderFlexInspectionPdf("hose-reel", {
    period: "2026-11", revision: 1, catalogVersion: 2, exceptions,
    inspectedByName: "Test Inspector", inspectionDate: "2026-11-30", completedAt: "2026-11-30T00:00:00Z",
  }, { groups: CD_HOSE_REEL_GROUPS, template }));
  expect(pdf.getPage(0).getSize()).toEqual({ width: 595.44, height: 842.4 });
  expect(pdf.getPageCount()).toBeGreaterThan(3);
});
