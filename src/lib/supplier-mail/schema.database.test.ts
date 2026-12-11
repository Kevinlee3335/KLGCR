// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { describe,it,expect } from 'vitest';
describe('supplier archive access boundaries',()=>{
 it('keeps emails/PDFs private to management and read flags private per user',async()=>{
  const db=new PGlite();
  try{
   await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema storage;
   create table public.profiles(id uuid primary key);
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
   create function public.is_management() returns boolean language sql stable as $$select coalesce(current_setting('test.management',true)='true',false)$$;
   create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
   create table storage.objects(id uuid primary key,bucket_id text,name text); alter table storage.objects enable row level security;
   grant usage on schema auth,storage to authenticated; grant select on storage.objects to authenticated;`);
   await db.exec(readFileSync('docs/supplier-mail/schema.sql','utf8'));
   await db.exec(readFileSync('docs/supplier-mail/search.sql','utf8'));
   await db.exec(readFileSync('supabase/migrations/20261112075230_supplier_mail_sender_registry.sql','utf8'));
   await db.exec(readFileSync('supabase/migrations/20261211075140_supplier_document_folder_counts.sql','utf8'));
   await db.exec(`insert into public.profiles values('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
   insert into public.supplier_mail_suppliers(id,name) values('approved-supplier','Approved Supplier');
   insert into public.supplier_mail_sender_rules(rule,supplier_id) values('reports@approved.example','approved-supplier');
   insert into public.supplier_emails(id,company,sender,subject,received_at) values('1234567890abcdef','sigma','customercare.my@sigmamy.com','Service report','2023-01-01T00:00:00+08:00');
   insert into storage.objects values('11111111-1111-4111-8111-111111111111','supplier-mail','sigma/test.pdf');
   insert into public.supplier_mail_documents(id,company,content_hash,file_name,folder,storage_path,size_bytes,content_text) values('33333333-3333-4333-8333-333333333333','sigma',repeat('a',64),'SQ2024.pdf','Quotation','sigma/a.pdf',100,'Replace Hose Reel Drum & Nozzle. PCB board RM 1288.');
   set role authenticated; set test.uid='11111111-1111-4111-8111-111111111111'; set test.management='false';`);
   expect((await db.query('select * from public.supplier_emails')).rows).toHaveLength(0);
   const countFolders = async (ids: string[]) => (await db.query(
     'select public.supplier_document_folder_counts($1::text[]) as counts', [ids],
   )).rows;
   expect(await countFolders(['sigma'])).toEqual([{counts:{}}]);
   expect((await db.query("select * from public.search_supplier_documents('sigma','Quotation','hose reel nozzle')")).rows).toHaveLength(0);
   expect((await db.query('select * from storage.objects')).rows).toHaveLength(0);
   expect((await db.query('select * from public.supplier_mail_suppliers')).rows).toHaveLength(0);
   await expect(db.query('select * from public.supplier_mail_connections')).rejects.toThrow();
   await expect(db.query('select * from public.supplier_mail_sender_rules')).rejects.toThrow();
   await db.exec(`set test.management='true'`);
   for(const q of ['HOSE REEL NOZZLE','nozzle hose reel','hose reel norzel','PCB']) expect((await db.query("select * from public.search_supplier_documents('sigma','Quotation',$1)",[q])).rows).toHaveLength(1);
   expect((await db.query("select * from public.search_supplier_documents('mfe','Quotation','pcb')")).rows).toHaveLength(0);
   expect((await db.query("select * from public.search_supplier_documents('sigma','Invoice','pcb')")).rows).toHaveLength(0);
   expect((await db.query('select * from public.supplier_emails')).rows).toHaveLength(1);
   expect((await db.query('select * from storage.objects')).rows).toHaveLength(1);
   expect((await db.query('select name from public.supplier_mail_suppliers')).rows).toHaveLength(3);
   await expect(db.query('select * from public.supplier_mail_sender_rules')).rejects.toThrow();
   await db.exec(`insert into public.supplier_email_reads(message_id,user_id) values('1234567890abcdef','11111111-1111-4111-8111-111111111111')`);
   await expect(db.exec(`insert into public.supplier_email_reads(message_id,user_id) values('1234567890abcdef','22222222-2222-4222-8222-222222222222')`)).rejects.toThrow();
   await db.exec(`set test.uid='22222222-2222-4222-8222-222222222222'`);
   expect((await db.query('select * from public.supplier_email_reads')).rows).toHaveLength(0);
   await expect(db.exec(`delete from public.supplier_emails`)).rejects.toThrow();
   await db.exec('reset role; set role service_role;');
   expect((await db.query('select * from public.supplier_mail_sender_rules')).rows).toHaveLength(3);
   await db.exec(`insert into public.supplier_mail_documents(company,content_hash,file_name,folder,storage_path,size_bytes) values('approved-supplier',repeat('b',64),'agreement.pdf','Agreement','approved-supplier/b.pdf',100)`);
   await expect(db.exec(`insert into public.supplier_mail_documents(company,content_hash,file_name,folder,storage_path,size_bytes) values('unknown',repeat('c',64),'agreement.pdf','Agreement','unknown/c.pdf',100)`)).rejects.toThrow();
   await db.exec(`insert into public.supplier_mail_documents(company,content_hash,file_name,folder,storage_path,size_bytes)
     select 'mfe',lpad(to_hex(i),64,'0'),'invoice.pdf','Invoice','mfe/' || i || '.pdf',100 from generate_series(1,1001) i;
     reset role; set role authenticated; set test.management='true';`);
   expect(await countFolders(['mfe','sigma','approved-supplier'])).toEqual([
     { counts: { mfe: {Invoice:1001}, sigma:{Quotation:1}, 'approved-supplier':{Agreement:1} } },
   ]);
   expect(await countFolders(['mfe','mfe'])).toEqual([{counts:{mfe:{Invoice:1001}}}]);
   expect(await countFolders([])).toEqual([{counts:{}}]);
   await db.exec('reset role; set role anon;');
   await expect(countFolders(['mfe'])).rejects.toThrow(/permission denied/);
  }finally{await db.close();}
 },20000);
});
