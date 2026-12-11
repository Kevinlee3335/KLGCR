// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

it('scopes PO lookups, includes every visible active brand in a balance, and respects roles, RLS and search order', async ()=>{
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create function public.is_admin() returns boolean language sql stable as $$ select current_setting('checks.user_role')='admin' $$;
      create function public.is_management() returns boolean language sql stable as $$ select current_setting('checks.user_role') in ('admin','viewer') $$;
      create table inventory_items(id uuid primary key, item_code text, description text, unit text, inventory_group text, stock_group text, quantity_unverified bool, balance_qty numeric, is_active bool);
      create table inventory_purchase_orders(id uuid primary key default gen_random_uuid(), po_no text, order_date date, created_at timestamptz, requested_by text, items jsonb);
      alter table inventory_purchase_orders enable row level security;
      create policy selected on inventory_purchase_orders to authenticated using (po_no <> 'hidden');
      grant select on inventory_items,inventory_purchase_orders to authenticated;
      insert into inventory_items select lpad(n::text,32,'0')::uuid,'A-'||n,'socket','pcs','building','grp',false,1,true from generate_series(1,16) n;
      insert into inventory_items values ('00000000-0000-0000-0000-000000000020','OFF-0001','Socket','pcs','office','grp',true,100,true);
      insert into inventory_items values ('00000000-0000-0000-0000-000000000021','A-1001','Socket','pcs','building','grp',true,90,false);
      insert into inventory_purchase_orders(po_no,order_date,created_at,requested_by,items)
        select 'PO'||n, '2026-12-01'::date+n, now(), 'Buyer', '[{"code":"BX","description":"Steel shelf","specification":"120 cm"}]' from generate_series(1,5)n;
      insert into inventory_purchase_orders(po_no,order_date,created_at,requested_by,items) values
       ('hidden','2026-12-18',now(),'Buyer','[{"description":"steel shelf"}]'),
       ('Split','2026-12-19',now(),'Buyer','[{"description":"steel"},{"description":"shelf"}]');
    `);
    const dir='supabase/migrations';
    const file=readdirSync(dir).find(name=>name.endsWith('_scoped_purchase_order_lookup.sql'));
    await db.exec(readFileSync(dir+'/'+file,'utf8'));
    await db.exec("set role authenticated; set checks.user_role='admin'");
    const results=await db.query<{balance:string}>("select balance from lookup_purchase_order_items('building',' Socket ',null)");
    expect(results.rows).toHaveLength(12);
    expect(results.rows.every(r=>Number(r.balance)===16)).toBe(true);
    expect((await db.query("select balance from lookup_purchase_order_items(null,null,array['00000000-0000-0000-0000-000000000020']::uuid[])")).rows).toEqual([{balance:null}]);
    expect((await db.query("select * from lookup_purchase_order_items('building','%',null)")).rows).toEqual([]);
    expect((await db.query("select po_no from search_saved_purchase_orders(array['steel','shelf'])")).rows).toEqual([{po_no:'PO5'},{po_no:'PO4'},{po_no:'PO3'}]);
    expect((await db.query("select po_no from search_saved_purchase_orders(array['po1','buyer'])")).rows).toEqual([{po_no:'PO1'}]);
    expect((await db.query("select po_no from search_saved_purchase_orders(array['bx','120'])")).rows).toHaveLength(3);
    await db.exec("set checks.user_role='viewer'");
    expect((await db.query("select * from lookup_purchase_order_items('building','socket',null)")).rows).toHaveLength(0);
    expect((await db.query("select po_no from search_saved_purchase_orders(array['steel','shelf'])")).rows).toHaveLength(3);
    await db.exec("reset role; set role anon;");
    await expect(db.query("select * from lookup_purchase_order_items('building','s',null)")).rejects.toThrow(/permission denied/);
    await expect(db.query("select * from search_saved_purchase_orders(array['s'])")).rejects.toThrow(/permission denied/);
  } finally {await db.close();}
},30000);
