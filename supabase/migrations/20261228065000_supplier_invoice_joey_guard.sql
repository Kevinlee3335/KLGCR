-- Supplier email invoices are payable internally: only Joey is the approved destination.
-- New queue rows are pinned at INSERT, so even the preceding website version
-- cannot send an invoice back to a supplier during a rolling release.
create function public.guard_supplier_invoice_delivery_destination()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if exists (
    select 1 from public.compliance_cycle_documents d
    where d.id=new.document_id and d.source='supplier_email'
      and (d.kind='invoice' or (d.kind='supplier_document' and d.supplier_review_folder='Invoice'))
  ) then
    if tg_op='INSERT' and new.recipient is null then
      new.recipient:='account1@keanlenggroup.com';
    end if;
    if new.recipient is distinct from 'account1@keanlenggroup.com' then
      raise exception 'Supplier invoice delivery must be addressed only to Joey';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_supplier_invoice_delivery_destination() from public,anon,authenticated;
grant execute on function public.guard_supplier_invoice_delivery_destination() to service_role;
create trigger supplier_invoice_delivery_destination_before_write
before insert or update on public.compliance_document_delivery
for each row execute function public.guard_supplier_invoice_delivery_destination();
