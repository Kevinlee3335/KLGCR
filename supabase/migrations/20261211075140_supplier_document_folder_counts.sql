-- Count archived originals in the database, before the API's per-request row limit.
create function public.supplier_document_folder_counts(p_companies text[])
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_object_agg(by_company.company, by_company.folders), '{}'::jsonb)
  from (
    select by_folder.company, jsonb_object_agg(by_folder.folder, by_folder.document_count) as folders
    from (
      select d.company, d.folder, count(*) as document_count
      from public.supplier_mail_documents d
      where d.company = any(p_companies)
      group by d.company, d.folder
    ) by_folder
    group by by_folder.company
  ) by_company;
$$;

revoke all on function public.supplier_document_folder_counts(text[]) from public, anon, authenticated, service_role;
grant execute on function public.supplier_document_folder_counts(text[]) to authenticated;
