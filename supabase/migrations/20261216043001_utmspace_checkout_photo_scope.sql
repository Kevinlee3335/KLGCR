-- Only original imported PDF evidence and saved completion/cleaning images
-- for the same exact, current A/B checkout room. Do not change storage RLS or
-- expose the raw photo table, paths, uploader UUIDs, source metadata or notes.
-- The private projection is callable only by its owner via the two guarded RPCs.
create function public.utmspace_checkout_photos_private(p_reference text)
returns table(id uuid, bucket text, storage_path text, kind text, caption text, created_at timestamptz)
language plpgsql stable security invoker set search_path=''
as $$
declare
 target record;
 uuid_pattern constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
begin
 if p_reference is null or length(p_reference)<>18 or p_reference !~ '^KLGCR-COR-[0-9A-F]{8}$' then
   raise exception 'Invalid UTMSPACE check-out reference' using errcode='22023';
 end if;
 -- Match the existing timeline gate exactly: ambiguous references (even when
 -- the other record is out of scope) are denied; no historical/archived rooms.
 if (select count(*) from public.checkout_rooms r where r.reference_no=p_reference)<>1 then
   return;
 end if;
 select r.id,r.utmspace_pdf_source,r.room_no,b.code as block_code
 into target
 from public.checkout_rooms r
 join public.blocks b on b.id=r.block_id
 join public.checkout_batches cb on cb.id=r.batch_id and cb.state in ('active','closing')
 where r.reference_no=p_reference and b.code in ('A','B')
   and r.deleted_at is null and r.batch_archived_at is null;
 if not found or public.utmspace_room_number(target.block_code,target.room_no) is null then
   return;
 end if;

 return query
 with eligible as (
   select p.id,p.storage_path,p.kind::text as photo_kind,p.created_at,
          p.utmspace_pdf_source->>'label' as pdf_label,
          p.utmspace_pdf_source->>'sourcePage' as pdf_page,
          nullif(public.utmspace_checkout_defect_title(d.description),'Defect title withheld') as safe_title
   from public.checkout_photos p
   left join public.checkout_defects d on d.id=p.defect_id and d.checkout_room_id=target.id
   where p.checkout_room_id=target.id
   -- A linked finding must belong to this exact room, not merely the same number.
   and (p.defect_id is null or d.id is not null)
   -- Reject a malformed/ambiguous registered storage mapping even if the row
   -- appears in the current room. No caller-supplied bucket or object path.
   and not exists(select 1 from public.checkout_photos other
     where other.storage_path=p.storage_path and other.checkout_room_id<>target.id)
   and exists(select 1 from storage.objects o
     where o.bucket_id='checkout-evidence' and o.name=p.storage_path
       and coalesce(o.metadata->>'mimetype',o.metadata->>'mimeType',o.metadata->>'contentType')=
         case when p.storage_path ~* '\.(jpg|jpeg)$' then 'image/jpeg'
              when p.storage_path ~* '\.png$' then 'image/png'
              when p.storage_path ~* '\.webp$' then 'image/webp' end
       and case when o.metadata->>'size' ~ '^[0-9]{1,8}$'
         then (o.metadata->>'size')::bigint between 1 and 10485760 else false end)
   and (
     (
       p.kind='inspection'
       -- These are the original photos stored by import_checkout_pdf_room.
       -- PDF "after" and "recheck" labels are also original report evidence,
       -- never treated as a KLG completion. Include UTM-owned reference findings.
       and target.utmspace_pdf_source->>'source'='UTMSPACE PDF'
       and jsonb_typeof(p.utmspace_pdf_source)='object'
       and d.source='utmspace' and d.utmspace_source_id is not null
       and p.utmspace_pdf_source->>'sourceId'=d.utmspace_source_id
       and p.utmspace_pdf_source->>'filename'=target.utmspace_pdf_source->>'filename'
       and (target.utmspace_pdf_source->>'importId') ~ ('^'||uuid_pattern||'$')
       and p.utmspace_pdf_source->>'label' in ('before','after','recheck')
       and case when p.utmspace_pdf_source->>'sourcePage' ~ '^[0-9]{1,3}$'
         then (p.utmspace_pdf_source->>'sourcePage')::integer between 1 and 250 else false end
       and p.storage_path ~ ('^pdf-import/'||p.uploaded_by::text||'/'||
           (target.utmspace_pdf_source->>'importId')||'/'||uuid_pattern||'\.(jpg|png|webp)$')
     )
     or (
       -- Recorded room-level and per-defect operational photos. No inclusion
       -- of inspection images which were not part of the original PDF import.
       -- There is no separate painting photo table/kind in the existing model.
       p.kind in ('completion','cleaning')
       and (p.defect_id is null or d.work_scope is distinct from 'utmspace_reference')
       and p.storage_path ~* ('^'||target.id::text||'/'||p.kind::text||'/'||uuid_pattern||'\.(jpg|jpeg|png|webp)$')
     )
   )
 )
 select e.id,'checkout-evidence'::text,e.storage_path,
   case when e.photo_kind='inspection' then 'original' else e.photo_kind end,
   (case
     when e.photo_kind='inspection' then 'Original PDF photo · '||
       case e.pdf_label when 'before' then 'Before' when 'after' then 'After' else 'Recheck' end||
       ' · Page '||e.pdf_page
     when e.photo_kind='cleaning' then 'Cleaning completion photo'
     else 'Completion photo' end
   ||coalesce(' · '||e.safe_title,''))::text,
   e.created_at
 from eligible e order by e.created_at,e.id;
end;
$$;
revoke all on function public.utmspace_checkout_photos_private(text) from public,anon,authenticated,service_role;

-- Viewer can list approved photo IDs/captions only; not storage locations.
create function public.utmspace_checkout_photos(p_reference text)
returns table(id uuid,kind text,caption text,created_at timestamptz)
language plpgsql stable security definer set search_path=''
as $$
begin
 if public.is_utmspace_viewer() is not true then
   raise exception 'UTMSPACE viewer access required' using errcode='42501';
 end if;
 return query select p.id,p.kind,p.caption,p.created_at
   from public.utmspace_checkout_photos_private(p_reference) p;
end;
$$;
revoke all on function public.utmspace_checkout_photos(text) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_checkout_photos(text) to authenticated;

-- Image transport server obtains the viewer ID from the verified session,
-- checks membership via the authenticated metadata RPC, then resolves this
-- single matching photo again server-side with the service-only credential.
-- The DB independently checks that the viewer remains active and in role.
create function public.utmspace_checkout_photo_locator(p_reference text,p_photo_id uuid,p_viewer_id uuid)
returns table(bucket text,storage_path text)
language plpgsql stable security definer set search_path=''
as $$
begin
 if not exists(select 1 from public.profiles p where p.id=p_viewer_id
       and p.role::text='utmspace_viewer' and p.is_active and p.deleted_at is null) then
   raise exception 'UTMSPACE viewer access required' using errcode='42501';
 end if;
 return query select p.bucket,p.storage_path
   from public.utmspace_checkout_photos_private(p_reference) p where p.id=p_photo_id;
end;
$$;
revoke all on function public.utmspace_checkout_photo_locator(text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_checkout_photo_locator(text,uuid,uuid) to service_role;
