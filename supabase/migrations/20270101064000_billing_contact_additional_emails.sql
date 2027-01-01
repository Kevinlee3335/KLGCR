-- Preserve primary email, package recipient snapshots and all delivery keys.
alter table public.billing_payment_contacts add column additional_emails text[] not null default '{}';
alter table public.billing_payment_contacts add constraint billing_payment_contacts_additional_emails_check
  check (cardinality(additional_emails) <= 5 and array_position(additional_emails,null) is null and not lower(btrim(email))=any(additional_emails));
alter table public.billing_customer_invoice_packages add column additional_recipients text[] not null default '{}';
alter table public.billing_customer_invoice_packages add constraint billing_customer_invoice_additional_recipients_check
  check (cardinality(additional_recipients) <= 5 and array_position(additional_recipients,null) is null and not recipient=any(additional_recipients));


CREATE OR REPLACE FUNCTION public.claim_joey_payment_job(p_kind text, p_claim uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare m public.payment_mail_messages; j public.payment_joey_confirmations;
begin
 if not coalesce((select enabled from public.payment_joey_control where singleton),false) then return null; end if;
 if p_kind not in ('forward','notice') or p_claim is null then raise exception 'Invalid payment job'; end if;
 if p_kind='forward' then
   select p.* into m from public.payment_mail_messages p
     left join public.payment_joey_confirmations q on q.message_id=p.id
     where p.status in ('pending_verification','needs_review') and p.ingestion_completed_at is not null
       and p.received_at >= (select effective_from from public.payment_joey_control where singleton)
       and p.duplicate_of is null and coalesce(q.forward_state,'queued')='queued'
       and exists(select 1 from public.billing_payment_contacts c where c.kind in ('rental','utility') and (lower(btrim(c.email))=p.sender_email or p.sender_email=any(c.additional_emails)))
     order by p.received_at,p.id limit 1 for update of p skip locked;
   if not found then return null; end if;
   insert into public.payment_joey_confirmations(message_id) values(m.id) on conflict do nothing;
   update public.payment_joey_confirmations set forward_state='sending',forward_claim=p_claim,forward_attempted_at=now()
     where message_id=m.id and forward_state='queued' returning * into j;
 else
   select p.* into m from public.payment_mail_messages p join public.payment_joey_confirmations q on q.message_id=p.id
     where p.status in ('pending_verification','needs_review')
       and p.received_at >= (select effective_from from public.payment_joey_control where singleton)
       and q.bank_state='not_received' and q.notice_state='queued'
       and exists(select 1 from public.billing_payment_contacts c where c.kind in ('rental','utility') and (lower(btrim(c.email))=p.sender_email or p.sender_email=any(c.additional_emails)))
     order by q.reply_at,p.id limit 1 for update of p skip locked;
   if not found then return null; end if;
   update public.payment_joey_confirmations set notice_state='sending',notice_claim=p_claim,notice_attempted_at=now()
     where message_id=m.id and bank_state='not_received' and notice_state='queued' returning * into j;
 end if;
 if not found then return null; end if;
 return jsonb_build_object('id',m.id,'gmailId',m.gmail_message_id,'threadId',m.gmail_thread_id,'sender',m.sender_email,'subject',m.subject,'receivedAt',m.received_at,'claim',p_claim,'kind',p_kind);
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_billing_customer_invoice_package(p_package jsonb, p_pages jsonb)
 RETURNS billing_customer_invoice_packages
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare package public.billing_customer_invoice_packages;
begin
  insert into public.billing_customer_invoice_packages (
    id, period, company_name, recipient, rental_run_id, rental_line_index, rental_account_key, rental_invoice_no,
    utility_run_id, utility_line_index, utility_account_key, utility_invoice_no, file_name, page_count, created_by, additional_recipients
  ) select p.id,p.period,p.company_name,p.recipient,p.rental_run_id,p.rental_line_index,p.rental_account_key,p.rental_invoice_no,
    p.utility_run_id,p.utility_line_index,p.utility_account_key,p.utility_invoice_no,p.file_name,p.page_count,p.created_by,coalesce(p.additional_recipients,'{}'::text[])
  from jsonb_populate_record(null::public.billing_customer_invoice_packages,p_package) p returning * into package;

  insert into public.billing_customer_invoice_pages(package_id,source_hash,page_number)
  select package.id,p.source_hash,p.page_number from jsonb_to_recordset(p_pages) p(source_hash text,page_number integer);
  return package;
end $function$;

CREATE OR REPLACE FUNCTION public.claim_billing_customer_invoice_delivery(p_id uuid, p_admin uuid)
 RETURNS billing_customer_invoice_packages
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare package public.billing_customer_invoice_packages;
declare account record;
declare registered_email text;
declare registered_aliases text[];
begin
  if not exists(select 1 from public.profiles p where p.id=p_admin and p.role='admin' and p.is_active and p.deleted_at is null) then
    raise exception 'Active administrator required';
  end if;
  select * into package from public.billing_customer_invoice_packages p where p.id=p_id for update;
  if not found then raise exception 'Package not found'; end if;
  if package.status='sent' or (package.status='sending' and package.attempted_at > now()-interval '2 minutes') then
    return null;
  end if;
  for account in
    select a.kind,a.account_key from (values ('rental',package.rental_account_key),('utility',package.utility_account_key)) a(kind,account_key)
    where a.account_key is not null order by a.kind,a.account_key
  loop
    if package.status='draft' then
      insert into public.billing_payment_contacts(kind,account_key,email) values(account.kind,account.account_key,package.recipient)
      on conflict (kind,account_key) do nothing;
    end if;
    select lower(btrim(c.email)), c.additional_emails into registered_email, registered_aliases from public.billing_payment_contacts c
    where c.kind=account.kind and c.account_key=account.account_key for update;
    if registered_email is distinct from package.recipient then raise exception 'Registered customer email changed'; end if;
    -- Draft recipients must exactly match the currently registered aliases. Already attempted
    -- deliveries keep their immutable snapshot, even if new aliases were added later.
    if package.status='draft' and (not registered_aliases @> package.additional_recipients or not package.additional_recipients @> registered_aliases) then
      raise exception 'Registered customer email changed';
    end if;
    if package.status<>'draft' and not registered_aliases @> package.additional_recipients then raise exception 'Registered customer email changed'; end if;
  end loop;
  update public.billing_customer_invoice_packages p set status='sending',attempted_at=now(),
    confirmed_by=coalesce(confirmed_by,p_admin),confirmed_at=coalesce(confirmed_at,now()),delivery_error=null
  where p.id=p_id returning * into package;
  return package;
end $function$;

CREATE OR REPLACE FUNCTION public.record_billing_payment(p_id uuid, p_actor uuid, p_kind text, p_account text, p_date date, p_email text, p_proof text, p_reference text, p_allocations jsonb)
 RETURNS official_receipts
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare a jsonb; r public.billing_preview_runs; line jsonb; idx integer; v numeric; used numeric; total numeric:=0; payer text; description text:=''; result public.official_receipts;
begin
 if not exists(select 1 from public.profiles where id=p_actor and role='admin' and is_active and deleted_at is null) then raise exception 'Admin permission required'; end if;
 if p_kind not in ('rental','utility') or p_date is null or p_date>(now() at time zone 'Asia/Kuala_Lumpur')::date or p_email!~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' or p_proof not like 'payments/'||p_id::text||'/%' then raise exception 'Invalid payment'; end if;
 perform pg_advisory_xact_lock(hashtextextended('billing:'||p_kind||':'||p_account,0));
 select * into result from public.official_receipts where source_key='billing:'||p_id::text;
 if found then return result; end if;
 if jsonb_typeof(p_allocations)<>'array' or jsonb_array_length(p_allocations) not between 1 and 120 then raise exception 'Select payment months'; end if;
 if exists(select 1 from jsonb_array_elements(p_allocations) x group by x->>'run_id',x->>'line_index' having count(*)>1) then raise exception 'Duplicate invoice'; end if;
 for a in select * from jsonb_array_elements(p_allocations) loop
  idx:=(a->>'line_index')::integer;v:=(a->>'amount')::numeric;
  select * into r from public.billing_preview_runs where id=(a->>'run_id')::uuid and kind=p_kind;
  if not found or (r.historical_balance is null and not exists(select 1 from public.billing_run_approvals where run_id=r.id)) then raise exception 'Only approved invoices can receive payments'; end if;
  line:=r.snapshot->'lines'->idx;
  if idx<0 or line is null or line->>'accountId' is distinct from p_account or v is null or v<=0 or v<>round(v,2) then raise exception 'Invalid invoice allocation'; end if;
  select coalesce(sum(amount),0) into used from public.billing_payment_allocations where run_id=r.id and line_index=idx;
  if used+v>(line->>'amount')::numeric then raise exception 'Payment exceeds invoice balance. Refresh before confirming'; end if;
  payer:=line->>'name';total:=total+v;
  description:=description||case when description='' then '' else '; ' end||r.period||' - '||(line->>'billNo')||' RM '||v::text;
 end loop;
 result:=public.issue_official_receipt('billing:'||p_id::text,p_kind,p_date,payer,p_email,total,description,p_proof,p_reference,p_actor);
 insert into public.billing_payment_allocations(receipt_id,run_id,line_index,amount) select result.id,(x->>'run_id')::uuid,(x->>'line_index')::integer,(x->>'amount')::numeric from jsonb_array_elements(p_allocations) x;
 insert into public.billing_payment_contacts(kind,account_key,email) values(p_kind,p_account,p_email)
 on conflict(kind,account_key) do update set email=case when lower(btrim(excluded.email))=any(billing_payment_contacts.additional_emails) then billing_payment_contacts.email else excluded.email end;
 return result;
end $function$;