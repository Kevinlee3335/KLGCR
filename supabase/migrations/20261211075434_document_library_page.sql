-- Page the document archive without exposing storage paths or changing its permissions.
create function public.document_library_page(
  p_category text default '', p_block text default '', p_level text default '',
  p_format text default '', p_search text default '', p_page integer default 1, p_selection boolean default false
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with catalog as materialized (
    select d.id, d.file_name, d.size_bytes, d.created_at, d.category, n.name,
      coalesce(nullif(d.category, ''), case
        when n.name ~ 'cob-[0-9]{4}-[0-9]+|checkout.*batch|check-out.*batch' then 'Check-out Batch Reports'
        when strpos(n.name, 'approved bomba plan') > 0 then 'Bomba Approved Plans'
        when strpos(n.name, 'approved passive plan') > 0 then 'Approved Passive Plans'
        when n.name ~ 'key.*location.*layout plan|pelan pra|pengukuran' then 'Site Plans & Survey'
        when n.name ~ 'fire alarm|hydrant|hosereel|breaching|water tank.*pump|schematic.*(mrs|main panels)' then 'Fire Protection Systems'
        when n.name ~ 'legend layout|floor layout|room numbering|room type' then 'Room Layout & Information'
        when n.name ~ 'mock up|mock-up' then 'Room Photos & Mock-ups'
        when n.name ~ 'damage or loss|furniture.*charge' then 'Furniture & Damage Charges'
        when n.name ~ 'elevator|\mpma\M' then 'Lift Documents'
        when n.name ~ 'clinic' then 'Clinic Plans'
        else 'Other Documents' end) as effective_category
    from public.system_documents d
    cross join lateral (select lower(d.file_name) as name) n
    where (select public.current_role())::text in ('admin','management_viewer','maintenance_staff','cleaner')
  ), matches as materialized (
    select c.*
    from catalog c
    where (coalesce(p_category,'') = '' or c.effective_category = p_category)
      and not exists (
        select 1 from regexp_split_to_table(lower(trim(coalesce(p_search,''))), '\s+') as s(word)
        where strpos(c.name, s.word) = 0
      )
      and (coalesce(p_block,'') = '' or (p_block in ('A','B','C','D')
        and (c.name ~ 'block\s*abcd\M' or exists (select 1 from regexp_matches(c.name,'block\s*([a-d])\M','g') b where upper(b[1]) = p_block))))
      and case
        when coalesce(p_level,'') = '' then true
        when p_level = 'roof' then c.name ~ 'roof|lift motor room|\mmotor room\M'
        when p_level in ('1','2','3','4','5','6','7','8') then exists (
          select 1
          from regexp_match(c.name, '\mlevel\s+?(.+?)(?:floor|\.|roof|\(|$)') section
          left join lateral regexp_match(section[1], '([0-9]+)\s*(?:to|-)\s*(?:level\s*)?([0-9]+)') bounds on true
          where (p_level::numeric between bounds[1]::numeric and least(bounds[2]::numeric,50))
            or exists (select 1 from regexp_matches(section[1],'[0-9]+','g') digits where digits[1]::numeric = p_level::numeric)
        )
        else false end
      and (coalesce(p_format,'') = '' or p_format = case
        when c.name ~ '(^|\.)pdf$' then 'PDF'
        when c.name ~ '(^|\.)(xlsx?|csv)$' then 'Excel'
        when c.name ~ '(^|\.)(png|jpe?g|webp)$' then 'Images'
        when c.name ~ '(^|\.)docx?$' then 'Word'
        when c.name ~ '(^|\.)(dwg|dxf)$' then 'CAD'
        else 'Other' end)
  ), totals as (
    select count(*) as matched from matches
  ), page as (
    select matched, least(greatest(coalesce(p_page,1),1),greatest(1,(matched+24)/25)) as number from totals
  ), listed as (
    select id,file_name,size_bytes,created_at,category,effective_category from matches
    order by created_at desc,id limit 25 offset (select (number-1)*25 from page)
  )
  select jsonb_build_object(
    'documents', coalesce((select jsonb_agg(to_jsonb(listed) order by created_at desc,id) from listed),'[]'::jsonb),
    'counts', coalesce((select jsonb_object_agg(effective_category,qty) from
              (select effective_category,count(*) qty from catalog group by effective_category) cats),'{}'::jsonb),
    'selection', case when p_selection and (select public.current_role())::text = 'admin' and page.matched <= 1000
      then coalesce((select jsonb_agg(id) from matches), '[]'::jsonb) end,
    'total', (select count(*) from catalog), 'matched', page.matched,
    'page', page.number, 'pages', greatest(1,(page.matched+24)/25)
  ) from page;
$$;
revoke all on function public.document_library_page(text,text,text,text,text,integer,boolean) from public, anon;
grant execute on function public.document_library_page(text,text,text,text,text,integer,boolean) to authenticated;

-- An explicit selection can exceed the length of a PostgREST equality-filter URL.
-- Use a single transaction and roll it back if a selected row is no longer accessible.
create function public.set_document_library_categories(p_ids uuid[], p_category text)
returns void language plpgsql security invoker set search_path = '' as $$
declare requested integer; changed integer;
begin
  if (select public.current_role())::text is distinct from 'admin' then
    raise exception 'Administrator access required.' using errcode='42501';
  end if;
  if coalesce(cardinality(p_ids),0) not between 1 and 1000 then
    raise exception 'Select between 1 and 1,000 documents.';
  end if;
  select count(distinct id) into requested from unnest(p_ids) id;
  if requested <> cardinality(p_ids) then raise exception 'Invalid document selection.'; end if;
  update public.system_documents set category=p_category where id=any(p_ids);
  get diagnostics changed = row_count;
  if changed <> requested then raise exception 'Some documents could not be updated. Refresh and try again.'; end if;
end;
$$;
revoke all on function public.set_document_library_categories(uuid[],text) from public,anon;
grant execute on function public.set_document_library_categories(uuid[],text) to authenticated;

-- Existing management policies also match the read-only management viewer.
-- Restrict only writes to the general Documents library and its private bucket.
create policy document_library_viewer_insert_guard on public.system_documents as restrictive
  for insert to authenticated with check ((select public.current_role())::text is distinct from 'management_viewer');
create policy document_library_viewer_update_guard on public.system_documents as restrictive
  for update to authenticated using ((select public.current_role())::text is distinct from 'management_viewer')
  with check ((select public.current_role())::text is distinct from 'management_viewer');
create policy document_library_viewer_delete_guard on public.system_documents as restrictive
  for delete to authenticated using ((select public.current_role())::text is distinct from 'management_viewer');

create policy document_files_viewer_insert_guard on storage.objects as restrictive
  for insert to authenticated with check (bucket_id <> 'system-documents' or (select public.current_role())::text is distinct from 'management_viewer');
create policy document_files_viewer_update_guard on storage.objects as restrictive
  for update to authenticated using (bucket_id <> 'system-documents' or (select public.current_role())::text is distinct from 'management_viewer')
  with check (bucket_id <> 'system-documents' or (select public.current_role())::text is distinct from 'management_viewer');
create policy document_files_viewer_delete_guard on storage.objects as restrictive
  for delete to authenticated using (bucket_id <> 'system-documents' or (select public.current_role())::text is distinct from 'management_viewer');
