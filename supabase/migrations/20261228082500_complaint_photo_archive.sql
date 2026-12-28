-- Private copies of exact enrolled Google Form photo files; original complaint URLs stay unchanged.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('complaint-original-photos','complaint-original-photos',false,26214400,array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
-- Existing unrelated permissive storage policies must never expose this new bucket.
create policy complaint_original_archive_private on storage.objects as restrictive
  for all to anon,authenticated
  using (bucket_id<>'complaint-original-photos') with check (bucket_id<>'complaint-original-photos');

create table public.complaint_photo_imports (
  complaint_id uuid not null references public.complaints(id) on delete cascade,
  drive_id text not null check (drive_id ~ '^[A-Za-z0-9_-]{20,80}$'),
  status text not null check (status in ('failed','archived')),
  attempts integer not null default 0 check (attempts>=0),
  retry_at timestamptz,
  last_error text check (last_error in ('drive_unavailable','unsupported_image','too_large','upload_failed','verification_failed','network_error')),
  mime_type text check (mime_type in ('image/jpeg','image/png','image/webp')),
  byte_size integer check (byte_size between 12 and 26214400),
  sha256 text check (sha256 ~ '^[a-f0-9]{64}$'),
  storage_path text,
  archived_at timestamptz,
  primary key(complaint_id,drive_id),
  check ((status='archived' and mime_type is not null and byte_size is not null and sha256 is not null and storage_path is not null and
          storage_path=complaint_id::text||'/'||drive_id||'/'||sha256||case mime_type when 'image/jpeg' then '.jpg' when 'image/png' then '.png' when 'image/webp' then '.webp' end
          and archived_at is not null and retry_at is null and last_error is null) or
         (status='failed' and mime_type is null and byte_size is null and sha256 is null and storage_path is null and archived_at is null and retry_at is not null and last_error is not null))
);
alter table public.complaint_photo_imports enable row level security;
revoke all on public.complaint_photo_imports from public,anon,authenticated;
grant select,insert,update on public.complaint_photo_imports to service_role;

-- Return only exact enrolled IDs, never free-form URLs or other Drive files.
create function public.complaint_drive_photo_ids(p_url text)
returns setof text language sql immutable security invoker set search_path='' as $$
  select distinct coalesce(
    substring(btrim(piece) from '^https://drive\.google\.com/open\?id=([A-Za-z0-9_-]{20,80})$'),
    substring(btrim(piece) from '^https://drive\.google\.com/file/d/([A-Za-z0-9_-]{20,80})/view$')
  )
  from regexp_split_to_table(coalesce(p_url,''), '[,\n\r]+') piece
  where btrim(piece) ~ '^https://drive\.google\.com/(open\?id=[A-Za-z0-9_-]{20,80}|file/d/[A-Za-z0-9_-]{20,80}/view)$';
$$;
revoke all on function public.complaint_drive_photo_ids(text) from public,anon,authenticated;
grant execute on function public.complaint_drive_photo_ids(text) to service_role;

create function public.pending_complaint_drive_photos(p_limit integer default 20)
returns table(complaint_id uuid,drive_id text)
language sql stable security invoker set search_path='' as $$
  select c.id, p.file_id from public.complaints c
  cross join lateral public.complaint_drive_photo_ids(c.photo_url) p(file_id)
  left join public.complaint_photo_imports i on i.complaint_id=c.id and i.drive_id=p.file_id
  where c.source='google_form' and (i.status is null or (i.status='failed' and i.retry_at<=now()))
  order by c.submitted_at desc,c.id,p.file_id
  limit greatest(1,least(coalesce(p_limit,20),30));
$$;
revoke all on function public.pending_complaint_drive_photos(integer) from public,anon,authenticated;
grant execute on function public.pending_complaint_drive_photos(integer) to service_role;

create function public.record_complaint_photo_failure(p_complaint_id uuid,p_drive_id text,p_error text)
returns void language sql security invoker set search_path='' as $$
  insert into public.complaint_photo_imports as i (complaint_id,drive_id,status,attempts,retry_at,last_error)
  select c.id,p_drive_id,'failed',1,now()+interval '15 minutes',p_error from public.complaints c
  where c.id=p_complaint_id and c.source='google_form' and exists(select 1 from public.complaint_drive_photo_ids(c.photo_url) f where f=p_drive_id)
  on conflict (complaint_id,drive_id) do update set
  attempts=i.attempts+1,retry_at=now()+case when i.attempts>=3 then interval '1 day' else interval '15 minutes' end,last_error=excluded.last_error
  where i.status='failed';
$$;
revoke all on function public.record_complaint_photo_failure(uuid,text,text) from public,anon,authenticated;
grant execute on function public.record_complaint_photo_failure(uuid,text,text) to service_role;


-- Concurrent or retried finish requests cannot replace an already archived original.
create function public.finish_complaint_photo_archive(p_complaint_id uuid,p_drive_id text,p_mime text,p_size integer,p_sha text,p_path text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select 1 from public.complaints c where c.id=p_complaint_id and c.source='google_form'
      and exists(select 1 from public.complaint_drive_photo_ids(c.photo_url) f where f=p_drive_id)) then return false; end if;
  insert into public.complaint_photo_imports as i (complaint_id,drive_id,status,mime_type,byte_size,sha256,storage_path,archived_at,retry_at,last_error)
  values(p_complaint_id,p_drive_id,'archived',p_mime,p_size,p_sha,p_path,now(),null,null)
  on conflict (complaint_id,drive_id) do update set status='archived',mime_type=excluded.mime_type,byte_size=excluded.byte_size,
     sha256=excluded.sha256,storage_path=excluded.storage_path,archived_at=excluded.archived_at,retry_at=null,last_error=null
  where i.status='failed';
  return exists(select 1 from public.complaint_photo_imports where complaint_id=p_complaint_id and drive_id=p_drive_id and status='archived');
end;
$$;
revoke all on function public.finish_complaint_photo_archive(uuid,text,text,integer,text,text) from public,anon,authenticated;
grant execute on function public.finish_complaint_photo_archive(uuid,text,text,integer,text,text) to service_role;
