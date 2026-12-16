-- PM reinspection appends a newer report to the same current checkout room.
-- Preserve original PDF and completion evidence; recognize later exact linked
-- PDF evidence without updating business records or widening wrapper grants.
create or replace function public.utmspace_checkout_photos_private(p_reference text)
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
       and jsonb_typeof(p.utmspace_pdf_source)='object'
       and d.source='utmspace' and d.utmspace_source_id is not null
       and p.utmspace_pdf_source->>'sourceId'=d.utmspace_source_id
       and p.utmspace_pdf_source->>'label' in ('before','after','recheck')
       and case when p.utmspace_pdf_source->>'sourcePage' ~ '^[0-9]{1,3}$'
         then (p.utmspace_pdf_source->>'sourcePage')::integer between 1 and 250 else false end
       and (
         (
           -- Preserve the original source predicate for the room's initial
           -- PDF report. Its metadata remains intact after reinspection.
           target.utmspace_pdf_source->>'source'='UTMSPACE PDF'
           and p.utmspace_pdf_source->>'filename'=target.utmspace_pdf_source->>'filename'
           and (target.utmspace_pdf_source->>'importId') ~ ('^'||uuid_pattern||'$')
           and p.storage_path ~ ('^pdf-import/'||p.uploaded_by::text||'/'||
               (target.utmspace_pdf_source->>'importId')||'/'||uuid_pattern||'\.(jpg|png|webp)$')
         )
         or (
           -- Each confirmed later PM reinspection import stores the same
           -- immutable provenance on its new defect and attached image. Use
           -- that exact linked source instead of the earlier ROOM import ID.
           -- Keep earlier reinspection rounds visible as well.
           jsonb_typeof(d.utmspace_pdf_source)='object'
           and p.utmspace_pdf_source->'reinspection'='true'::jsonb
           and d.utmspace_pdf_source->'reinspection'='true'::jsonb
           and d.utmspace_source_id ~ '^PM-[0-9]{4}-[0-9]{4,8}-(ITEM|NOTE)-[1-9][0-9]{0,2}$'
           and (d.utmspace_pdf_source->>'inspectionId') ~ '^PM-[0-9]{4}-[0-9]{4,8}$'
           and split_part(d.utmspace_source_id,'-',1)||'-'||split_part(d.utmspace_source_id,'-',2)||'-'||split_part(d.utmspace_source_id,'-',3)=d.utmspace_pdf_source->>'inspectionId'
           and d.utmspace_pdf_source->>'sourceId'=d.utmspace_source_id
           and d.utmspace_source_key=target.block_code||':'||public.utmspace_room_number(target.block_code,target.room_no)||':'||d.utmspace_source_id
           and p.uploaded_by=d.created_by
           and p.created_at=d.created_at
           and length(btrim(d.utmspace_pdf_source->>'filename')) between 1 and 255
           and p.utmspace_pdf_source->>'filename'=d.utmspace_pdf_source->>'filename'
           and d.utmspace_pdf_source->>'fileHash' ~ '^[0-9a-f]{64}$'
           and p.utmspace_pdf_source->>'fileHash'=d.utmspace_pdf_source->>'fileHash'
           and d.utmspace_pdf_source->>'importId' ~ ('^'||uuid_pattern||'$')
           and p.utmspace_pdf_source->>'importId'=d.utmspace_pdf_source->>'importId'
           and d.utmspace_pdf_source->>'importedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
           and p.utmspace_pdf_source->>'importedAt'=d.utmspace_pdf_source->>'importedAt'
           and d.utmspace_pdf_source->>'priorReadyAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
           and p.utmspace_pdf_source->>'priorReadyAt'=d.utmspace_pdf_source->>'priorReadyAt'
           and case when pg_catalog.pg_input_is_valid(d.utmspace_pdf_source->>'importedAt','timestamp with time zone')
                     and pg_catalog.pg_input_is_valid(d.utmspace_pdf_source->>'priorReadyAt','timestamp with time zone')
             then (d.utmspace_pdf_source->>'importedAt')::timestamptz=p.created_at
               and (d.utmspace_pdf_source->>'priorReadyAt')::timestamptz<p.created_at
             else false end
           -- The trusted importer writes its actual reopen history event in
           -- the same transaction as the defect and extracted evidence.
           and exists(select 1 from public.checkout_history h
             where h.checkout_room_id=target.id and h.actor_id=p.uploaded_by
               and h.created_at=p.created_at and h.action='utmspace_pdf_reinspection'
               and h.from_status='ready_for_occupancy' and h.to_status='second_inspection')
           and p.storage_path ~ ('^pdf-import/'||p.uploaded_by::text||'/'||
               (d.utmspace_pdf_source->>'importId')||'/'||uuid_pattern||'\.(jpg|png|webp)$')
         )
       )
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
