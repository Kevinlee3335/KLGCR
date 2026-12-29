-- Per-document, explicitly authorized exception for already verified uploaded quotations.
-- Normal invoice/quotation approval, James signature guards and supplier email flow are unchanged.
alter table public.compliance_cycle_documents
  add column approval_waived_at timestamptz,
  add column approval_waived_by uuid references public.profiles(id),
  add column approval_waiver_reason text;

alter table public.compliance_cycle_documents
  drop constraint compliance_document_review_stage_check,
  add constraint compliance_document_review_stage_check check (
    (
      approval_waived_at is null and approval_waived_by is null and approval_waiver_reason is null
      and (
        (kind in ('quotation','invoice') and review_stage in ('verification','fikri','kevin','james','approved'))
        or (kind='service_report' and review_stage in ('verification','fikri','kevin','verified'))
        or (kind in ('certificate','agreement') and review_stage='filed')
        or (kind='supplier_document' and review_stage in ('verification','james','approved'))
      )
    )
    or (
      source='upload' and kind='quotation' and review_stage='verified'
      and approval_waived_at is not null and approval_waived_by is not null
      and approval_waiver_reason is not null and length(btrim(approval_waiver_reason))>0
      and james_approved_at is null and james_approved_by is null
      and (fikri_verified_at is not null or kevin_verified_at is not null)
    )
  );

comment on column public.compliance_cycle_documents.approval_waived_at is 'Explicit authorization to close an uploaded verified quotation without James approval; never an approval or signature.';
comment on column public.compliance_cycle_documents.approval_waived_by is 'Authorizing administrator for the per-document waiver, not the James approver.';
comment on column public.compliance_cycle_documents.approval_waiver_reason is 'Reason and original filename provenance for explicit waiver.';
