-- Viewer-visible photo metadata and server-only lookup of the exact authorized
-- evidence object. Keep existing raw table/storage policies and bucket sharing.
-- Google Form originals are links to the actual stored Drive file; no fetch of
-- user-defined URLs and no changes to Google Drive permissions.
create function public.utmspace_defect_photo_rows_private(
  p_kind text,p_reference text,p_context text
)
returns jsonb
language plpgsql stable security invoker set search_path=''
as $$
declare
  v_detail jsonb;
  v_rows jsonb;
begin
  -- Reuse the existing current-role, canonical-reference, Google Form source,
  -- fire inspection exclusion, same-block and list-specific context gate.
  v_detail:=public.utmspace_defect_detail(p_kind,p_reference,p_context);
  if v_detail is null then return null; end if;

  with selected_complaint as (
    select c.id,c.block_id,c.complaint_no,c.submitted_at,c.photo_url
    from public.utmspace_google_form_complaints_private c
    join public.blocks b on b.id=c.block_id and b.code=v_detail->>'block'
    where (p_kind='complaint' and c.complaint_no=p_reference)
       or (p_kind='job' and c.complaint_no=v_detail->'linked_complaint'->>'reference'
           and exists (select 1 from public.utmspace_google_form_jobs_private j
             where j.job_no=p_reference and j.complaint_id=c.id and j.block_id=c.block_id))
  ), selected_jobs as (
    select j.id,j.job_no
    from public.utmspace_google_form_jobs_private j
    join public.blocks b on b.id=j.block_id and b.code=v_detail->>'block'
    where (p_kind='job' and j.job_no=p_reference)
       or (p_kind='complaint'
         and exists (select 1 from selected_complaint c where c.id=j.complaint_id and c.block_id=j.block_id)
         and exists (select 1 from jsonb_array_elements(v_detail->'linked_jobs') linked
            where linked->>'reference'=j.job_no))
  ), originals as (
    select c.complaint_no,c.submitted_at,
      -- Only exact recognized Google Drive single-file URL forms. No query
      -- injection, credentials, alternate hosts, redirect parameters or URLs
      -- from arbitrary attachment/description fields can cross this boundary.
      coalesce(
        substring(c.photo_url from '^https://drive[.]google[.]com/open[?]id=([A-Za-z0-9_-]{20,80})$'),
        substring(c.photo_url from '^https://drive[.]google[.]com/file/d/([A-Za-z0-9_-]{20,80})/view$'),
        substring(c.photo_url from '^https://drive[.]google[.]com/file/d/([A-Za-z0-9_-]{20,80})/view[?]usp=sharing$')
      ) as drive_id
    from selected_complaint c
  ), photos as (
    select 'original-'||o.complaint_no as id,'original'::text as kind,o.complaint_no as reference,
      o.submitted_at as created_at,null::text as bucket,null::text as storage_path,
      'https://drive.google.com/open?id='||o.drive_id as external_url,0 as kind_order
    from originals o where o.drive_id is not null
    union all
    select p.id::text,'completion',j.job_no,p.created_at,'maintenance-evidence',p.storage_path,null,1
    from selected_jobs j
    join public.maintenance_job_photos p on p.job_id=j.id
    join storage.objects o on o.bucket_id='maintenance-evidence' and o.name=p.storage_path
    where (o.metadata->>'mimetype')=case
        when p.storage_path ~ '[.](jpg|jpeg)$' then 'image/jpeg'
        when p.storage_path ~ '[.]png$' then 'image/png'
        when p.storage_path ~ '[.]webp$' then 'image/webp' end
      and case when o.metadata->>'size' ~ '^[0-9]{1,8}$'
        then (o.metadata->>'size')::bigint between 12 and 10485760 else false end
      -- Only the exact job's dedicated completion file. Preserve the original
      -- timestamp-UUID filename used before the completion subdirectory.
      and (p.storage_path ~ ('^'||j.id::text||'/completion/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$')
        or p.storage_path ~ ('^'||j.id::text||'/[0-9]{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'kind',p.kind,'reference',p.reference,'created_at',p.created_at,
    'bucket',p.bucket,'storage_path',p.storage_path,'external_url',p.external_url
  ) order by p.kind_order,p.created_at,p.id),'[]'::jsonb)
  into v_rows from photos p;
  return v_rows;
end;
$$;
revoke all on function public.utmspace_defect_photo_rows_private(text,text,text) from public,anon,authenticated,service_role;

create function public.utmspace_defect_photos(
  p_kind text,p_reference text,p_context text
)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
  v_rows jsonb;
begin
  if public.is_utmspace_viewer() is not true then
    raise exception 'UTMSPACE viewer access required' using errcode='42501';
  end if;
  v_rows:=public.utmspace_defect_photo_rows_private(p_kind,p_reference,p_context);
  if v_rows is null then return null; end if;
  return (select coalesce(jsonb_agg(item-'bucket'-'storage_path'-'external_url' order by ordinal),'[]'::jsonb)
    from jsonb_array_elements(v_rows) with ordinality as rows(item,ordinal));
end;
$$;
revoke all on function public.utmspace_defect_photos(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_defect_photos(text,text,text) to authenticated;

-- The server obtains p_viewer_id from its authenticated UTMSPACE session, not
-- from request parameters. Only service_role may call this locator. Revalidate
-- profile and the exact same scoped detail gate inside this separate request.
-- The function's SET clauses ensure JWT GUCs are restored at function exit,
-- including exceptions; nothing is persisted and no other endpoint gets a
-- changed caller identity. Scope substitution is only for auth.uid() checks
-- during this read and does not expose a generic impersonation operation.
create function public.utmspace_defect_photo_locator(
  p_kind text,p_reference text,p_context text,p_photo_id text,p_viewer_id uuid
)
returns jsonb
language plpgsql stable security definer set search_path=''
set request.jwt.claim.sub=''
set request.jwt.claims=''
as $$
declare
  v_rows jsonb;
  v_row jsonb;
begin
  if p_viewer_id is null or not exists(
    select 1 from public.profiles p where p.id=p_viewer_id
      and p.role::text='utmspace_viewer' and p.is_active and p.deleted_at is null
  ) then
    raise exception 'UTMSPACE viewer access required' using errcode='42501';
  end if;
  perform set_config('request.jwt.claim.sub',p_viewer_id::text,true);
  v_rows:=public.utmspace_defect_photo_rows_private(p_kind,p_reference,p_context);
  if v_rows is null then return null; end if;
  select case when count(*)=1 then jsonb_agg(item)->0 else null end into v_row
    from jsonb_array_elements(v_rows) item where item->>'id'=p_photo_id;
  return v_row;
end;
$$;
revoke all on function public.utmspace_defect_photo_locator(text,text,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_defect_photo_locator(text,text,text,text,uuid) to service_role;
notify pgrst,'reload schema';
