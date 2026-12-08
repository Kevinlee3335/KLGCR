-- Authorized by Kevin on 8 Dec 2026: independent Pest Control AB 18/12, CD 19/12.
-- One atomic, guarded operation. Retain the original CD cycle IDs and completion history.
-- Run once as the existing service role. A changed source aborts with no partial split.
do $$
declare r public.compliance_records; c public.compliance_cycles; actor uuid; ab uuid; ab_cycle uuid;
begin
  select id into strict actor from public.profiles
    where username='kevinlee3335' and role='admin' and is_active and deleted_at is null;
  if exists(select 1 from public.compliance_records where title in
    ('Pest Control Activity — Block AB','Pest Control Activity — Block CD')) then
    raise exception 'Block split already exists; inspect it instead of repeating this operation';
  end if;
  select * into strict r from public.compliance_records where title='Pest Control Activity' and record_type='servicing' for update;
  select * into strict c from public.compliance_cycles where record_id=r.id and status='open' for update;
  if r.provider is distinct from 'K Hotel' or r.location is not null
    or r.notes is distinct from 'Done on 03/11/2026 (C & D) – CISLIN'
    or r.last_completed_date is distinct from date '2026-11-03'
    or r.next_due_date is distinct from date '2026-12-01'
    or c.due_date is distinct from date '2026-12-01' or c.scheduled_on is distinct from date '2026-12-18'
    or c.scheduled_time is not null or c.schedule_notes is not null or c.performed_on is not null or c.requires_invoice
    or exists(select 1 from public.compliance_cycle_documents where cycle_id=c.id) then
    raise exception 'Source changed; review before splitting Pest Control';
  end if;
  perform public.save_compliance_record(actor,r.id,jsonb_build_object(
    'title','Pest Control Activity — Block CD','location','Block C & D',
    'notes',r.notes||E'\n8 Dec 2026: Kevin confirmed separate AB/CD records. Original title: Pest Control Activity; original location: unspecified. Existing C & D completion history retained here. AB created separately; original 18/12 plan assigned to AB, CD rescheduled to 19/12.'));
  perform public.schedule_compliance_cycle(actor,r.id,c.id,date '2026-12-19',null,
    'Kevin confirmed Block CD on 19/12/2026; AB is tracked independently.');
  ab:=public.save_compliance_record(actor,null,jsonb_build_object(
    'record_type',r.record_type,'title','Pest Control Activity — Block AB','location','Block A & B',
    'provider',r.provider,'frequency',r.frequency,'next_due_date',r.next_due_date,
    'required_evidence',r.required_evidence,'supplier_key',r.supplier_key,
    'contact_name',r.contact_name,'contact_phone',r.contact_phone,'contact_email',r.contact_email,
    'notes','8 Dec 2026: Split from original Pest Control Activity record '||r.id||'. Kevin confirmed independent AB/CD scheduling and completion. AB retains the original 18/12/2026 plan. No AB historical completion was supplied; the original 03/11/2026 C & D completion remains with CD.'));
  select id into strict ab_cycle from public.compliance_cycles where record_id=ab and status='open';
  perform public.schedule_compliance_cycle(actor,ab,ab_cycle,date '2026-12-18',null,
    'Original 18/12/2026 plan retained for Block AB following the confirmed split.');
end;
$$;
