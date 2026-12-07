-- Kevin confirmed 7 December 2026 MYT: odour stays OPEN for Cleaner, not Maintenance done.
-- Preserve source, evidence, completed repair/painting work and Mary assignment.
create or replace function public.checkout_derive_defect_scope(p_block text,p_room text,p_description text,p_source text,p_metadata jsonb,p_checklist jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare ownership jsonb; scope text:='maintenance';
begin
 if p_source='utmspace' and jsonb_typeof(p_metadata)='object' then
  ownership:=public.checkout_furniture_ownership(p_block,p_room,p_metadata->>'originalItem',p_metadata->'conflictingDetails');
 elsif p_source='second_inspection' then
  ownership:=public.checkout_native_furniture_ownership(p_checklist,p_block,p_room,p_description);
 end if;
 -- Only Kevin's two explicitly reviewed odour reports qualify. Ordinary odours,
 -- dampness, mould and compound findings keep the existing repair/review rules.
 if p_source='utmspace' and p_block='A'
  and p_metadata->'cleanerHandover'->>'decision'='kevin-2026-12-07-odour-cleaning'
  and p_metadata->>'originalItem'='Bau Pengudaraan'
  and ((p_room='A724' and p_metadata->>'sourceId'='DF-2026-1177' and p_description='Room bad smell')
   or (p_room='A706' and p_metadata->>'sourceId'='DF-2026-1226' and p_description='Room musty smell'))
 then scope:='housekeeping';
 elsif public.checkout_is_cleaning_only_defect(p_description) then scope:='housekeeping';
 elsif p_description ~* '^\s*no defects?[.!]?\s*$' then scope:='none';
 elsif ownership->>'status'='utmspace' and not coalesce((ownership->>'needsOwnershipReview')::boolean,false)
  and coalesce(p_description,'') ~ '[^[:space:]]' then scope:='utmspace_reference';end if;
 return jsonb_build_object('work_scope',scope,'ownership_snapshot',ownership);
end $$;


-- Apply only to the two reviewed production findings, with full audit recovery.
do $correction$
declare target record; original public.checkout_defects%rowtype; changed public.checkout_defects%rowtype;
 actor uuid; planned integer; old_room jsonb; new_room jsonb;
 reason text:='Kevin corrected 7 December 2026 MYT: A724/A706 odour is Cleaner work, not Maintenance done. Reopen only the odour findings as housekeeping; remove their administrative completion attribution. Do not create or change any Cleaner assignment. Preserve any handover made while this correction was being prepared. Original report and earlier acceptance audit retained.';
begin
 perform pg_advisory_xact_lock(hashtextextended('checkout-batch-lifecycle',0));
 lock table public.checkout_rooms,public.checkout_defects,public.checkout_paint_tasks in share row exclusive mode;
 select count(*) into planned from public.checkout_defects d join public.checkout_rooms r on r.id=d.checkout_room_id
 join public.blocks b on b.id=r.block_id where b.code='A' and r.deleted_at is null and r.batch_archived_at is null
 and ((r.room_no='A724' and d.utmspace_source_id='DF-2026-1177') or (r.room_no='A706' and d.utmspace_source_id='DF-2026-1226'));
 if planned=0 then return;end if;
 if planned<>2 then raise exception 'Reviewed odour records incomplete';end if;
 select id into actor from public.profiles where username='kevinlee3335' and role='admin' and is_active and deleted_at is null;
 if actor is null then raise exception 'Kevin audit identity required';end if;
 for target in select r.id room_id,r.room_no,r.status,r.cleaner_id,r.deleted_at,r.batch_archived_at,d.id defect_id,
 d.description,d.utmspace_source_id,b.code block_code
 from public.checkout_defects d join public.checkout_rooms r on r.id=d.checkout_room_id join public.blocks b on b.id=r.block_id
 where b.code='A' and r.deleted_at is null and r.batch_archived_at is null
 and ((r.room_no='A724' and d.utmspace_source_id='DF-2026-1177') or (r.room_no='A706' and d.utmspace_source_id='DF-2026-1226')) order by d.id
 loop
  if target.deleted_at is not null or target.batch_archived_at is not null or not ((target.status='verification' and target.cleaner_id is null) or (target.status='cleaning' and target.cleaner_id is not null))
   or target.block_code<>'A' or not
   ((target.room_no='A724' and target.utmspace_source_id='DF-2026-1177' and target.description='Room bad smell')
   or (target.room_no='A706' and target.utmspace_source_id='DF-2026-1226' and target.description='Room musty smell'))
  then raise exception 'Odour handover changed; review required';end if;
  select * into original from public.checkout_defects where id=target.defect_id for update;
  if original.work_scope='housekeeping' and original.status='open' and original.rectified_by is null and original.rectified_at is null
   and original.utmspace_pdf_source->'cleanerHandover'->>'decision'='kevin-2026-12-07-odour-cleaning' then continue;end if;
  if original.work_scope<>'maintenance' or original.status<>'rectified' then raise exception 'Unexpected odour finding state';end if;
  select to_jsonb(r) into old_room from public.checkout_rooms r where id=target.room_id;
  update public.checkout_defects set status='open',rectified_by=null,rectified_at=null,
   utmspace_pdf_source=utmspace_pdf_source||jsonb_build_object('cleanerHandover',jsonb_build_object(
    'decision','kevin-2026-12-07-odour-cleaning','confirmedBy',actor,'confirmedAt',now(),'reason',reason))
   where id=original.id returning * into changed;
  if changed.work_scope<>'housekeeping' then raise exception 'Cleaner classification not applied';end if;
  update public.checkout_rooms set inspection_notes=replace(coalesce(inspection_notes,''),
   '7 Dec 2026 — Kevin: room odour accepted as Maintenance done; Cleaner to clean. Awaiting Mary to assign Cleaner; no Cleaner assigned.',
   target.description) where id=target.room_id;
  select to_jsonb(r) into new_room from public.checkout_rooms r where id=target.room_id;
  insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
   values(target.room_id,actor,'odour_reclassified_to_housekeeping',jsonb_build_object('reason',reason,'beforeDefect',to_jsonb(original),'afterDefect',to_jsonb(changed),'beforeRoom',old_room,'afterRoom',new_room)::text,target.status,target.status);
  insert into public.super_admin_audit(actor_id,operation,entity_type,entity_id,previous_data,new_data,reason)
   values(actor,'odour_reclassified_to_housekeeping','checkout_defect',original.id,to_jsonb(original),to_jsonb(changed),reason);
 end loop;
end $correction$;
