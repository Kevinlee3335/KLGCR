// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {it} from 'vitest';

it('pins both supplier invoice forms to Joey and preserves quotation and manual invoice routes',async()=>{
const db=new PGlite();
try {
await db.exec(`create role anon; create role authenticated; create role service_role;
create table compliance_cycle_documents(id uuid primary key,source text,kind text,supplier_review_folder text);
create table compliance_document_delivery(document_id uuid primary key,recipient text,status text default 'pending');
insert into compliance_cycle_documents values ('00000000-0000-4000-8000-000000000001','supplier_email','supplier_document','Invoice'),('00000000-0000-4000-8000-000000000002','supplier_email','quotation',null),('00000000-0000-4000-8000-000000000003','upload','invoice',null),('00000000-0000-4000-8000-000000000004','supplier_email','invoice',null);`);
await db.exec(readFileSync('supabase/migrations/20261228065000_supplier_invoice_joey_guard.sql','utf8'));
for(const id of [1,2,3,4])await db.query('insert into compliance_document_delivery(document_id) values($1)',[`00000000-0000-4000-8000-00000000000${id}`]);
const rows=(await db.query('select recipient from compliance_document_delivery order by document_id')).rows;
assert.deepEqual(rows,[{recipient:'account1@keanlenggroup.com'},{recipient:null},{recipient:null},{recipient:'account1@keanlenggroup.com'}]);
await assert.rejects(db.exec("update compliance_document_delivery set recipient='supplier@example.com' where document_id='00000000-0000-4000-8000-000000000001'"),/only to Joey/);
await db.exec("update compliance_document_delivery set status='blocked' where document_id='00000000-0000-4000-8000-000000000001'");
await db.exec("update compliance_document_delivery set recipient='supplier@example.com' where document_id='00000000-0000-4000-8000-000000000002'");
} finally { await db.close(); }
},120000);
