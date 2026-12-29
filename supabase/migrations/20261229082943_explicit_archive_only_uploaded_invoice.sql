-- Archive-only exception for explicitly authorized, already verified uploaded invoices.
-- Do not treat this as James approval or queue an email. Normal invoice approval remains unchanged.
alter table public.compliance_cycle_documents drop constraint compliance_document_review_stage_check,
 add constraint compliance_document_review_stage_check CHECK ((((approval_waived_at IS NULL) AND (approval_waived_by IS NULL) AND (approval_waiver_reason IS NULL) AND (((kind = ANY (ARRAY['quotation'::text, 'invoice'::text])) AND (review_stage = ANY (ARRAY['verification'::text, 'fikri'::text, 'kevin'::text, 'james'::text, 'approved'::text]))) OR ((kind = 'service_report'::text) AND (review_stage = ANY (ARRAY['verification'::text, 'fikri'::text, 'kevin'::text, 'verified'::text]))) OR ((kind = ANY (ARRAY['certificate'::text, 'agreement'::text])) AND (review_stage = 'filed'::text)) OR ((kind = 'supplier_document'::text) AND (review_stage = ANY (ARRAY['verification'::text, 'james'::text, 'approved'::text]))))) OR ((source = 'upload'::text) AND (kind = ANY (ARRAY['quotation'::text, 'invoice'::text])) AND (review_stage = 'verified'::text) AND (approval_waived_at IS NOT NULL) AND (approval_waived_by IS NOT NULL) AND (approval_waiver_reason IS NOT NULL) AND (length(btrim(approval_waiver_reason)) > 0) AND (james_approved_at IS NULL) AND (james_approved_by IS NULL) AND ((fikri_verified_at IS NOT NULL) OR (kevin_verified_at IS NOT NULL)))));
comment on column public.compliance_cycle_documents.approval_waived_at is 'Explicit per-document authorization to close an already verified uploaded quotation or archive-only invoice without James approval; never an approval or signature.';

create function public.guard_archive_only_invoice_delivery() returns trigger
language plpgsql set search_path to '' as $$
begin
 if exists (select 1 from public.compliance_cycle_documents d where d.id=new.document_id and d.kind='invoice' and d.source='upload' and d.approval_waived_at is not null) then
   raise exception 'This invoice is archived only; email delivery is not permitted';
 end if;
 return new;
end;
$$;
revoke all on function public.guard_archive_only_invoice_delivery() from public,anon,authenticated;
create trigger archive_only_invoice_no_delivery before insert or update on public.compliance_document_delivery
 for each row execute function public.guard_archive_only_invoice_delivery();
