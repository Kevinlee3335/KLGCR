// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('tracks the selected month, issued deposits, allowed reports and ten visible imports without exposing a public RPC', async () => {
  const db = new PGlite();
  try {
    const path = 'supabase/migrations';
    const migration = readdirSync(path).find(name => name.endsWith('_membership_payment_list_version.sql'))!;
    await db.exec(`
      create role authenticated; create role anon; create role service_role;
      create table membership_payment_ledger(id uuid primary key, collected_on date, deleted_at timestamptz, kind text, receipt_no text);
      create table deposit_receipts(id uuid primary key, source_module text);
      create table gym_monthly_approvals(id uuid primary key, kind text, month date, sent_at timestamptz);
      create table membership_payment_imports(id text primary key, imported_at date, issues jsonb);
      grant select on all tables in schema public to service_role;
      ${readFileSync(path + '/' + migration, 'utf8')}
    `);
    const version = async (month = '2026-10-01', reports = true) =>
      (await db.query<{version: string}>('select public.membership_payment_list_version($1,$2) as version', [month, reports])).rows[0].version;
    const initial = await version();
    const id = '00000000-0000-4000-8000-000000000001';
    const inserted = await db.query("insert into membership_payment_ledger values ($1,'2026-10-31',null,'access_card_deposit','old') returning id", [id]);
    expect(inserted.rows).toHaveLength(1);
    const october = await version();
    expect(october).not.toBe(initial);
    expect(await version('2026-11-01')).toBe(initial);
    await db.query("update membership_payment_ledger set receipt_no='corrected' where id=$1", [id]);
    const corrected = await version();
    expect(corrected).not.toBe(october);
    await db.query("insert into deposit_receipts values ($1,'gym')", [id]);
    const issued = await version();
    expect(issued).not.toBe(corrected);
    await db.query("update membership_payment_ledger set collected_on='2026-11-01' where id=$1", [id]);
    expect(await version()).toBe(initial);
    expect(await version('2026-11-01')).not.toBe(initial);
    await db.query("update membership_payment_ledger set deleted_at=now() where id=$1", [id]);
    expect(await version('2026-11-01')).toBe(initial);

    await db.query("insert into gym_monthly_approvals values ($1,'payments','2026-10-01',null)", [id]);
    const saved = await version();
    expect(saved).not.toBe(initial);
    expect(await version('2026-10-01', false)).toBe(initial);
    await db.query("update gym_monthly_approvals set sent_at=now() where id=$1", [id]);
    expect(await version()).not.toBe(saved);
    await db.exec("insert into membership_payment_imports select n::text, date '2026-01-01'+n, '[]'::jsonb from generate_series(1,11) n");
    const imported = await version();
    await db.exec("update membership_payment_imports set issues='[1]' where id='1'");
    expect(await version()).toBe(imported);
    await db.exec("update membership_payment_imports set issues='[1]' where id='11'");
    expect(await version()).not.toBe(imported);
    await db.exec('set role service_role');
    expect(await version()).toMatch(/^[0-9a-f]{32}$/);
    for (const role of ['anon', 'authenticated']) {
      await db.exec('reset role; set role ' + role);
      await expect(version()).rejects.toThrow(/permission denied for function/);
    }
  } finally { await db.close(); }
}, 30_000);
