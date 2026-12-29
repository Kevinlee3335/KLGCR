// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { expect,it } from 'vitest';
const migration = readFileSync('supabase/migrations/20261229083000_uploaded_invoice_signed_joey.sql','utf8');
it('restores only actual pre-existing ink, protects identities and gates uploaded invoice delivery',async()=>{
 const db=new PGlite();
 try {
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create table public.compliance_cycle_documents(id uuid primary key,kind text,source text,supplier_review_folder text,supplier_document_id uuid,source_message_id text,sha256 text,storage_path text,file_name text,review_stage text,review_signatures jsonb not null default '{}',fikri_verified_by uuid,fikri_verified_at timestamptz,kevin_verified_by uuid,kevin_verified_at timestamptz,james_approved_by uuid,james_approved_at timestamptz);
 create table public.user_e_signatures(user_id uuid primary key, signature jsonb,updated_at timestamptz);
 create table public.compliance_document_delivery(document_id uuid primary key,recipient text,status text);
 create function public.compliance_review_signature_valid(p jsonb) returns boolean language sql as $$select coalesce(p->>'ink'='valid',false)$$;
 create function public.compliance_review_recipient(s text) returns uuid language sql as $$select case s when 'fikri' then '00000000-0000-0000-0000-000000000001'::uuid when 'kevin' then '00000000-0000-0000-0000-000000000002'::uuid when 'james' then '00000000-0000-0000-0000-000000000003'::uuid end$$;
 create function public.compliance_admin_username(p uuid) returns text language sql as $$select case when p in (public.compliance_review_recipient('fikri'),public.compliance_review_recipient('kevin'),public.compliance_review_recipient('james')) then 'admin' end$$;
 insert into public.user_e_signatures values (public.compliance_review_recipient('fikri'),'{"ink":"valid"}','2026-01-01'),(public.compliance_review_recipient('kevin'),'{"ink":"valid"}','2026-01-01'),(public.compliance_review_recipient('james'),'{"ink":"valid"}','2026-01-01');
 insert into public.compliance_cycle_documents(id,kind,source,review_stage,fikri_verified_by,fikri_verified_at,kevin_verified_by,kevin_verified_at,james_approved_by,james_approved_at)
 values ('10000000-0000-0000-0000-000000000001','invoice','upload','approved',public.compliance_review_recipient('fikri'),'2026-01-02',public.compliance_review_recipient('kevin'),'2026-01-03',public.compliance_review_recipient('james'),'2026-01-04'),
 ('10000000-0000-0000-0000-000000000002','invoice','upload','james',public.compliance_review_recipient('fikri'),'2025-12-01',null,null,null,null),
 ('10000000-0000-0000-0000-000000000003','quotation','upload','verification',null,null,null,null,null,null);
 `);
 await db.exec(migration);
 await db.exec(`create trigger sign_guard before update on public.compliance_cycle_documents for each row execute function public.guard_supplier_quotation_signatures(); create trigger delivery_guard before insert or update on public.compliance_document_delivery for each row execute function public.guard_supplier_invoice_delivery_destination();`);
 const docs=await db.query<{review_signatures:Record<string,unknown>;review_stage:string}>('select review_signatures,review_stage from public.compliance_cycle_documents order by id');
 expect(Object.keys(docs.rows[0].review_signatures).sort()).toEqual(['fikri','james','kevin']);
 expect(docs.rows[0].review_stage).toBe('approved');
 expect(docs.rows[1].review_signatures).toEqual({});
 expect((await db.query('select * from public.compliance_upload_signature_recovery')).rows).toHaveLength(3);
 expect((await db.query('select * from public.compliance_document_delivery')).rows).toHaveLength(0);
 await expect(db.exec("update public.compliance_cycle_documents set james_approved_at=now() where id='10000000-0000-0000-0000-000000000001'")).rejects.toThrow();
 await expect(db.exec("select public.advance_compliance_document_review(public.compliance_review_recipient('kevin'),'10000000-0000-0000-0000-000000000003','kevin')")).rejects.toThrow();
 await db.exec(`select public.advance_signed_supplier_quotation_review(public.compliance_review_recipient('kevin'),'10000000-0000-0000-0000-000000000003','kevin','{"ink":"valid"}');`);
 await db.exec(`select public.advance_signed_supplier_quotation_review(public.compliance_review_recipient('james'),'10000000-0000-0000-0000-000000000003','james','{"ink":"valid"}');`);
 await db.exec("insert into public.compliance_document_delivery values ('10000000-0000-0000-0000-000000000001',null,'pending')");
 expect((await db.query('select recipient from public.compliance_document_delivery')).rows).toEqual([{recipient:'account1@keanlenggroup.com'}]);
 await expect(db.exec("update public.compliance_document_delivery set recipient='supplier@example.com'")).rejects.toThrow();
 }finally{await db.close();}
},30000);
