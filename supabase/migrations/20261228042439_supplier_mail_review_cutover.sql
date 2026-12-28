-- Historical supplier backfill remains an immutable archive. Approval cutover:
-- 28 Dec 2026 12:24:38.725413 MYT. The one explicitly approved exception is
-- SIGMA's new Invoice U1-26010471, bound to both content hash and original email.
-- Read eligibility under the caller's existing RLS, not a privileged view.
create function public.supplier_mail_review_candidates(p_document_ids uuid[])
returns table(document_id uuid, source_message_id text)
language sql stable security invoker set search_path='' as $$
  select d.id, candidate.message_id
  from public.supplier_mail_documents d
  cross join lateral (
    select a.message_id
    from public.supplier_mail_attachments a
    join public.supplier_emails e on e.id=a.message_id and e.company=d.company
    where a.document_id=d.id and a.issue is null
      and (
        (d.company='sigma' and d.content_hash='dec46dd64e1022ef1fb60b88f739a4f8daeebedf2b99bca9f71e1afb1f61cb2f'
          and a.message_id='1a2baad1031b9435')
        or (
          e.received_at >= '2026-12-28T04:24:38.725413Z'::timestamptz
          and not exists (
            select 1 from public.supplier_mail_attachments old_a
            join public.supplier_emails old_e on old_e.id=old_a.message_id and old_e.company=d.company
            where old_a.document_id=d.id and old_e.received_at < '2026-12-28T04:24:38.725413Z'::timestamptz
          )
        )
      )
    order by e.received_at,a.message_id
    limit 1
  ) candidate
  where d.id=any(p_document_ids);
$$;
revoke all on function public.supplier_mail_review_candidates(uuid[]) from public,anon;
grant execute on function public.supplier_mail_review_candidates(uuid[]) to authenticated,service_role;

-- All standalone entry points (including the legacy quotation RPC) enforce the
-- same candidate before an INSERT. Existing reviews, linked compliance cycles,
-- signed originals and delivery records are untouched.
create function public.guard_supplier_mail_review_cutover()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.source='supplier_email' and new.kind in ('quotation','supplier_document') and new.cycle_id is null
    and not exists (
      select 1 from public.supplier_mail_review_candidates(array[new.supplier_document_id]) c
      where c.source_message_id=new.source_message_id
    ) then
    raise exception 'This historical supplier PDF is archive-only; no new approval is required';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_supplier_mail_review_cutover() from public,anon,authenticated;
grant execute on function public.guard_supplier_mail_review_cutover() to service_role;
create trigger supplier_mail_review_cutover_before_insert
before insert on public.compliance_cycle_documents
for each row execute function public.guard_supplier_mail_review_cutover();
