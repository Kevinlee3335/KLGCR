-- Confirmed 3 December 2026: include the 71 newly imported Block A rooms.
-- Preserve originals, photos, work completion and assignments except the one
-- obsolete maintenance assignment in the now cleaning-only A506 room.
do $correction$
declare actor uuid; planned integer; split_id uuid; split_parent uuid; target record;
begin
 perform pg_advisory_xact_lock(hashtextextended('checkout-batch-lifecycle',0));
 lock table public.checkout_rooms,public.checkout_defects,public.checkout_photos in share row exclusive mode;
 create temporary table cobweb_wording_plan on commit drop as
 with candidates as (
 select d.id,d.checkout_room_id,r.room_no,to_jsonb(d) old_defect,d.description old_description,
 d.utmspace_pdf_source->>'title' old_title,
 case
 when r.room_no='A610' and d.utmspace_source_id='DF-2026-1255' and not (d.utmspace_pdf_source ? 'splitFromDefectId')
  and d.utmspace_pdf_source->>'originalFinding'='Bersawang & Berlubang' then 'Ceiling hole'
 when d.description ~* '^\s*(ceiling\s+spider\s+net|cobwebs\s+on\s+ceiling|ceiling\s+cobwebs(\s+present)?|siling\s+bersawang)[.!]?\s*$' then 'Cobwebs on ceiling'
 when lower(btrim(d.utmspace_pdf_source->>'originalFinding')) in ('air slow','pressure air slow')
  and lower(d.utmspace_pdf_source->>'originalItem') in ('sinki','paip air') then 'Low water pressure'
 when d.utmspace_pdf_source->>'originalItem'='Kebersihan Dinding'
  and d.utmspace_pdf_source->>'originalFinding'='Dinding Basah' and lower(btrim(d.description))='wall damp' then 'Damp wall'
 when d.utmspace_pdf_source->>'originalItem'='Kebersihan Lantai'
  and lower(d.utmspace_pdf_source->>'originalFinding')='bersihkan' and lower(btrim(d.description))='floor dirty' then 'Floor dirty'
 when d.utmspace_pdf_source->>'originalItem'='Kipas'
  and lower(d.utmspace_pdf_source->>'originalFinding')='bersihkan' and lower(btrim(d.description))='fan dirty' then 'Fan dirty'
 end new_description
 from public.checkout_defects d join public.checkout_rooms r on r.id=d.checkout_room_id
 join public.checkout_batches batch on batch.id=r.batch_id
 where r.deleted_at is null and r.batch_archived_at is null and batch.state='active' and d.source='utmspace'
 and r.utmspace_pdf_source->>'fileHash' in
 ('7a7f7e6ae66ae1b27927ae2d5981fba69a32c445291accbe8b75226d557f40fe','f1f8dd0d68691c76f95b9709184dd657c8aefa8477839be756d4b1982eb969af')
 ) select * from candidates where new_description is not null and
 (new_description is distinct from old_description or old_defect->>'work_scope' is distinct from
  case when public.checkout_is_cleaning_only_defect(new_description) then 'housekeeping' else 'maintenance' end);
 select count(*) into planned from cobweb_wording_plan;
 if planned=0 then return;end if;
 if planned<>25 then raise exception 'Reviewed 25-finding correction changed (found %); re-audit before applying',planned;end if;
 if (select count(*) from public.checkout_rooms r join public.blocks b on b.id=r.block_id
  where r.deleted_at is null and r.batch_archived_at is null and b.code='A'
  and r.utmspace_pdf_source->>'fileHash'='7a7f7e6ae66ae1b27927ae2d5981fba69a32c445291accbe8b75226d557f40fe')<>71
 then raise exception 'Reviewed 71-room source changed';end if;
 select id into actor from public.profiles where username='kevinlee3335' and role='admin' and is_active and deleted_at is null;
 if actor is null then raise exception 'Kevin audit identity required';end if;
 if exists(select 1 from cobweb_wording_plan where old_defect->'utmspace_pdf_source'->>'description' is distinct from old_description)
 then raise exception 'Source wording diverged; re-audit before applying';end if;
 create temporary table cobweb_old_rooms on commit drop as
 select r.id,to_jsonb(r) old_room from public.checkout_rooms r where r.id in(select checkout_room_id from cobweb_wording_plan);
 create temporary table cobweb_old_photos on commit drop as
 select ph.id,ph.checkout_room_id,to_jsonb(ph) old_photo from public.checkout_photos ph join cobweb_wording_plan p
 on p.id=ph.defect_id and p.checkout_room_id=ph.checkout_room_id
 where ph.utmspace_pdf_source->>'sourceId'=p.old_defect->'utmspace_pdf_source'->>'sourceId'
 and ph.utmspace_pdf_source->>'title'=p.old_title and p.old_title=p.old_description||' '||p.room_no;

 update public.checkout_defects d set description=p.new_description,
 utmspace_pdf_source=jsonb_set(jsonb_set(d.utmspace_pdf_source,'{description}',to_jsonb(p.new_description)),
 '{title}',to_jsonb(case when p.old_title=p.old_description||' '||p.room_no then p.new_description||' '||p.room_no else p.old_title end))
 from cobweb_wording_plan p where d.id=p.id;
 update public.checkout_photos ph set utmspace_pdf_source=jsonb_set(ph.utmspace_pdf_source,'{title}',to_jsonb(p.new_description||' '||p.room_no))
 from cobweb_wording_plan p,cobweb_old_photos old where ph.id=old.id and ph.defect_id=p.id;

 -- Split the specifically reviewed compound report. Reuse its original evidence
 -- bytes via another private photo reference, never fabricate a repair completion.
 select id into split_parent from cobweb_wording_plan where room_no='A610' and new_description='Ceiling hole';
 if split_parent is null then raise exception 'Reviewed A610 compound finding missing';end if;
 insert into public.checkout_defects(checkout_room_id,description,source,status,created_by,
  utmspace_source_id,utmspace_source_key,utmspace_pdf_source)
 select checkout_room_id,'Cobwebs on ceiling','utmspace','open',actor,utmspace_source_id,
  utmspace_source_key||':cleaning',utmspace_pdf_source||jsonb_build_object(
   'title','Cobwebs on ceiling A610','description','Cobwebs on ceiling','splitFromDefectId',id,
   'splitReason','Kevin confirmed 3 December: retain ceiling hole for Maintenance and cobwebs for Cleaner.')
 from public.checkout_defects where id=split_parent returning id into split_id;
 insert into public.checkout_photos(checkout_room_id,defect_id,kind,storage_path,uploaded_by,utmspace_pdf_source)
 select checkout_room_id,split_id,kind,storage_path,uploaded_by,
  utmspace_pdf_source||jsonb_build_object('title','Cobwebs on ceiling A610','splitFromDefectId',split_parent)
 from public.checkout_photos where defect_id=split_parent;

 -- Update operational notes line-for-line; preserve unrelated/source inspection notes.
 for target in select * from cobweb_wording_plan order by id loop
 update public.checkout_rooms r set utmspace_defects=(select string_agg(
  case when ordinal=(select min(n) from regexp_split_to_table(r.utmspace_defects,E'\n') with ordinality y(value,n) where btrim(value)=target.old_description) then target.new_description||
   case when target.id=split_parent then E'\nCobwebs on ceiling' else '' end else line end,E'\n' order by ordinal)
  from regexp_split_to_table(r.utmspace_defects,E'\n') with ordinality x(line,ordinal))
 where r.id=target.checkout_room_id and target.new_description is distinct from target.old_description;
 end loop;
 -- A506 has no repair left. Preserve every completion, inventory and painting gate.
 update public.checkout_rooms r set assigned_to=null,status='second_inspection'
 where r.room_no='A506' and r.id in(select id from cobweb_old_rooms) and r.status='rectification'
 and r.cleaner_id is null and r.ready_at is null and r.assigned_to is not null
 and public.checkout_room_is_nonrepair_source(r.id)
 and not exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and d.work_scope='maintenance')
 and not exists(select 1 from public.checkout_paint_tasks p where p.checkout_room_id=r.id)
 and not exists(select 1 from public.material_requests m where m.checkout_room_id=r.id)
 and not exists(select 1 from public.inventory_issue_history i where i.checkout_room_id=r.id);

 insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
 select r.id,actor,'confirmed_wording_and_cleaner_scope',jsonb_build_object(
 'reason','Kevin confirmed 3 December 2026, including the 71 newly imported rooms. Ceiling cobwebs to Cleaner; Air slow to Low water pressure; four screenshot mappings confirmed. A610 hole retained as Maintenance.',
 'beforeRoom',old.old_room,'afterRoom',to_jsonb(r),
 'defects',(select jsonb_agg(jsonb_build_object('before',p.old_defect,'after',to_jsonb(d)) order by d.id)
  from cobweb_wording_plan p join public.checkout_defects d on d.id=p.id where p.checkout_room_id=r.id),
 'photos',coalesce((select jsonb_agg(jsonb_build_object('before',p.old_photo,'after',to_jsonb(ph)) order by ph.id)
  from cobweb_old_photos p join public.checkout_photos ph on ph.id=p.id where p.checkout_room_id=r.id),'[]'::jsonb),
 'splitCleaningDefect',(select to_jsonb(d) from public.checkout_defects d where d.id=split_id and d.checkout_room_id=r.id),
 'splitCleaningPhotos',(select jsonb_agg(to_jsonb(ph)) from public.checkout_photos ph where ph.defect_id=split_id and ph.checkout_room_id=r.id)
 )::text,(old.old_room->>'status')::public.checkout_status,r.status
 from cobweb_old_rooms old join public.checkout_rooms r on r.id=old.id;
end $correction$;
