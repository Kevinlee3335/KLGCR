-- Kevin confirmed these exact outstanding 15 December 2026 PM source findings
-- on 17 December; original item, finding, responsibility and evidence remain
-- immutable provenance. No general cleaning rule or UTM ownership rule changes.
CREATE OR REPLACE FUNCTION public.checkout_confirmed_pm_finding(p_block text, p_room text, p_metadata jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT jsonb_build_object('scope', v.scope, 'description', v.description, 'expectedPhotos', v.photos)
  FROM (VALUES
    ('A108','PM-2026-0492-ITEM-1','Kebersihan Lantai','Kotor','Not OK','K-Hotel',null,'housekeeping','Floor dirty',0),
    ('A108','PM-2026-0492-NOTE-1','Tingkap','Holder tingkap tiada','Catatan [Semakan pembetulan]',null,null,'maintenance','Window handle missing',0),
    ('A220','PM-2026-0491-ITEM-24','Rak Buku','Berhabuk','Not OK','UTMSPACE','DF-2026-1667','housekeeping','Bookshelf dusty',0),
    ('A430','PM-2026-0471-ITEM-1','Kebersihan Lantai','Masih kotor & ada rambut','Not OK','K-Hotel',null,'housekeeping','Floor dirty with hair',0),
    ('A430','PM-2026-0471-NOTE-1','Lampu belajar','Lampu belajar tak menyala','Catatan [Semakan pembetulan]',null,null,'maintenance','Study table light not working',0),
    ('A524','PM-2026-0466-ITEM-7','Meja','pintu terkopak','Not OK','UTMSPACE',null,'maintenance','Door broken',1),
    ('A714','PM-2026-0437-ITEM-24','Rak Buku','Kotor','Not OK','UTMSPACE','DF-2026-1647','housekeeping','Bookshelf dirty',1),
    ('A809','PM-2026-0428-ITEM-24','Rak Buku','tingal barang','Not OK','UTMSPACE','DF-2026-1638','housekeeping','Bookshelf belongings left behind',1),
    ('A816','PM-2026-0427-ITEM-21','Almari','Ada barang','Not OK','UTMSPACE','DF-2026-1630','housekeeping','Wardrobe belongings left behind',1),
    ('A816','PM-2026-0427-ITEM-25','Katil','Ada bulu mata','Not OK','UTMSPACE','DF-2026-1632','housekeeping','Bed with eyelashes',1),
    ('A816','PM-2026-0427-ITEM-26','Tilam','Ada barang','Not OK','UTMSPACE','DF-2026-1633','housekeeping','Mattress belongings left behind',1)
  ) v(room_no,source_id,item,finding,source_status,owner,correction_id,scope,description,photos)
  WHERE p_block='A'
    AND regexp_replace(upper(p_room),'[^A-Z0-9]','','g') IN (v.room_no,substr(v.room_no,2))
    AND p_metadata->>'sourceId'=v.source_id
    AND p_metadata->>'inspectionId'=split_part(v.source_id,'-',1)||'-'||split_part(v.source_id,'-',2)||'-'||split_part(v.source_id,'-',3)
    AND p_metadata->>'reportedDate'='2026-12-15'
    AND lower(btrim(regexp_replace(replace(p_metadata->>'originalItem',chr(160),' '),'[[:space:]]+',' ','g')))=lower(v.item)
    AND lower(btrim(regexp_replace(replace(p_metadata->>'originalFinding',chr(160),' '),'[[:space:]]+',' ','g')))=lower(v.finding)
    AND p_metadata->>'sourceStatus'=v.source_status
    AND p_metadata->>'pmSourceResponsibility' IS NOT DISTINCT FROM v.owner
    AND p_metadata->'pmCorrectionReference'->>'sourceId' IS NOT DISTINCT FROM v.correction_id
    AND lower(btrim(regexp_replace(replace(coalesce(p_metadata->>'originalAction',''),chr(160),' '),'[[:space:]]+',' ','g')))
      =lower(coalesce('Tanggungjawab (PM): '||v.owner,''))
    AND (v.correction_id IS NOT NULL OR NOT(p_metadata ? 'pmCorrectionReference'))
    AND (v.correction_id IS NULL
         OR (p_metadata->'pmCorrectionReference'->>'reportedDate'='2026-12-15'
             AND p_metadata->'pmCorrectionReference'->>'sourceStatus'='Baru'
             AND p_metadata->'pmCorrectionReference'->>'pic' IS NULL))
    AND p_metadata->'confirmedResponsibility' = jsonb_build_object(
      'decision','kevin-2026-12-17-pending-pm','scope',v.scope,'approvedBy','Kevin',
      'confirmedDate','2026-12-17','originalResponsibility',v.owner);
$function$;
REVOKE ALL ON FUNCTION public.checkout_confirmed_pm_finding(text,text,jsonb) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.checkout_confirmed_pm_finding(text,text,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.checkout_derive_defect_scope(p_block text, p_room text, p_description text, p_source text, p_metadata jsonb, p_checklist jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare ownership jsonb; approved jsonb; scope text:='maintenance';
begin
 if p_source='utmspace' and jsonb_typeof(p_metadata)='object' then
  ownership:=public.checkout_furniture_ownership(p_block,p_room,p_metadata->>'originalItem',p_metadata->'conflictingDetails');
 elsif p_source='second_inspection' then
  ownership:=public.checkout_native_furniture_ownership(p_checklist,p_block,p_room,p_description);
 end if;
 approved:=case when p_source='utmspace' then public.checkout_confirmed_pm_finding(p_block,p_room,p_metadata) end;
 -- Reject forged or mismatched approval markers rather than quietly repartitioning work.
 if p_source='utmspace' and p_metadata->'confirmedResponsibility'->>'decision'='kevin-2026-12-17-pending-pm' and approved is null
  then raise exception 'The confirmed PM finding does not match the original source.';end if;
 -- Only Kevin's two explicitly reviewed odour reports qualify. Ordinary odours,
 -- dampness, mould and compound findings keep the existing repair/review rules.
 if approved is not null then
  if p_description is distinct from approved->>'description' then raise exception 'Keep the approved wording for this exact confirmed PM source.';end if;
  scope:=approved->>'scope';
 elsif p_source='utmspace' and p_block='A' and p_room='A706'
  and p_metadata->'cleanerHandover'->>'decision'='kevin-2026-12-17-a706-odour-cleaning'
  and p_metadata->'cleanerHandover'->>'approvedBy'='Kevin'
  and p_metadata->'cleanerHandover'->>'confirmedDate'='2026-12-17'
  and p_metadata->>'sourceId'='PM-2026-0436-ITEM-4' and p_metadata->>'inspectionId'='PM-2026-0436'
  and p_metadata->>'reportedDate'='2026-12-15' and p_metadata->>'sourceStatus'='Not OK'
  and p_metadata->>'pmSourceResponsibility'='K-Hotel' and p_metadata->>'originalItem'='Bau Pengudaraan'
  and p_metadata->>'originalFinding'='masih hapak' and p_description='Room still smells musty'
 then scope:='housekeeping';
 elsif p_metadata->'cleanerHandover'->>'decision'='kevin-2026-12-17-a706-odour-cleaning' then
  raise exception 'The A706 decision does not match its exact existing source finding.';
 elsif p_source='utmspace' and p_block='A'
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
end $function$;

CREATE OR REPLACE FUNCTION public.set_checkout_defect_work_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare room public.checkout_rooms%rowtype; block_code text; derived jsonb; metadata jsonb;
 trusted_editor boolean:=coalesce(public.is_admin(),false) or (auth.uid() is null and current_user in ('postgres','supabase_admin'));
begin
 if not trusted_editor then
  if tg_op='INSERT' and (new.source='utmspace' or (new.utmspace_pdf_source is not null and jsonb_typeof(new.utmspace_pdf_source)<>'null')) then
   raise exception 'Administrator access required for PDF defect provenance';
  elsif tg_op='UPDATE' and (new.checkout_room_id is distinct from old.checkout_room_id or new.source is distinct from old.source
   or new.utmspace_pdf_source is distinct from old.utmspace_pdf_source) then
   raise exception 'Administrator access required to change original defect provenance';
  end if;
 end if;
 if new.utmspace_pdf_source->'cleanerHandover'->>'decision'='kevin-2026-12-17-a706-odour-cleaning' then
  if tg_op<>'UPDATE' or new.id is distinct from '464ef5a7-8cca-4609-8c1f-195915c0e8d9'::uuid
     or new.checkout_room_id is distinct from 'a9920ef3-9477-414c-b59b-bb3df0628475'::uuid
     or new.utmspace_source_id is distinct from 'PM-2026-0436-ITEM-4'
     or new.utmspace_source_key is distinct from 'A:A706:PM-2026-0436-ITEM-4' then
   raise exception 'The A706 decision applies only to the exact saved source finding.';
  end if;
 end if;
 select * into room from public.checkout_rooms r where r.id=new.checkout_room_id;
 if not found then raise exception 'Check-out room required for responsibility classification';end if;
 select b.code into block_code from public.blocks b where b.id=room.block_id;
 derived:=public.checkout_derive_defect_scope(block_code,room.room_no,new.description,new.source,new.utmspace_pdf_source,room.inspection_checklist);
 if not trusted_editor and tg_op='UPDATE' and (derived->>'work_scope' is distinct from old.work_scope or new.work_scope is distinct from old.work_scope) then
  raise exception 'Administrator access required to change defect responsibility';
 end if;
 new.work_scope:=derived->>'work_scope';
 metadata:=new.utmspace_pdf_source;
 if jsonb_typeof(metadata)='object' and (tg_op='INSERT' or new.work_scope='utmspace_reference' or metadata ? 'work_scope' or metadata ? 'ownership_snapshot') then
  metadata:=metadata||jsonb_build_object('work_scope',new.work_scope);
  if derived->'ownership_snapshot' is distinct from 'null'::jsonb then metadata:=metadata||jsonb_build_object('ownership_snapshot',derived->'ownership_snapshot');
  else metadata:=metadata-'ownership_snapshot';end if;
  new.utmspace_pdf_source:=metadata;
 elsif tg_op='INSERT' and derived->'ownership_snapshot' is distinct from 'null'::jsonb then
  new.utmspace_pdf_source:=jsonb_build_object('work_scope',new.work_scope,'ownership_snapshot',derived->'ownership_snapshot');
 end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.import_checkout_pdf_room(p_room jsonb, p_import_id uuid, p_photos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 actor uuid:=auth.uid(); room_id uuid; existing_id uuid; defect_id uuid;
 v_block_id integer; block_code text; v_room_no text; room_key text;
 defect_count integer; photo_count integer:=0; existing_count integer;
 d jsonb; photo jsonb; meta jsonb; source_ids text[]; source_keys text[]; source_id text;
 photo_index integer; source_page integer; photo_size bigint; photo_type text;
 storage_name text; prefix text; batch_state text; source_file text; source_hash text;
 normalized_defects jsonb:='[]'::jsonb; previous_description text; normalized_description text;
 description_key text; title_key text; previous_generated_title text; next_title text; title_suffix text;
 expected_room_id uuid; expected_ready_at timestamptz; prior_room public.checkout_rooms%rowtype;
 pm_ref text; pm_date date; matching_room_count integer; source_metadata jsonb:='{}'::jsonb;
 append_room_id uuid; approved jsonb; confirmed_ids text[]:='{}'; prior_source_ids text[]; pending_source_ids text[];
 append_ref text; append_target uuid; saved_family_ids text[];

begin
 if actor is null or not public.is_admin() then raise exception 'Administrator access required';end if;
 if p_import_id is null or jsonb_typeof(p_room) is distinct from 'object'
  or jsonb_typeof(p_photos) is distinct from 'array' then raise exception 'Invalid PDF import request';end if;
 if jsonb_typeof(p_room->'defects') is distinct from 'array' then raise exception 'PDF room needs defect entries';end if;
 defect_count:=jsonb_array_length(p_room->'defects');
 if defect_count<1 or defect_count>50 then raise exception 'Import between 1 and 50 defects per room';end if;
 v_block_id:=(p_room->>'blockId')::integer;block_code:=p_room->>'blockCode';v_room_no:=upper(btrim(p_room->>'roomNo'));
 source_file:=btrim(p_room->>'filename');source_hash:=p_room->>'fileHash';
 if block_code is null or block_code not in ('A','B') or v_room_no is null
  or v_room_no !~ ('^'||block_code||'[0-9]{1,6}$')
  or not exists(select 1 from public.blocks b where b.id=v_block_id and upper(b.code)=block_code)
  then raise exception 'Choose a valid Block A or B room';end if;
 if coalesce(length(source_file),0)<1 or length(source_file)>255 or source_hash is null
  or source_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid source PDF filename or fingerprint';end if;
 for d in select value from jsonb_array_elements(p_room->'defects') loop
  source_id:=d->>'sourceId';
  if jsonb_typeof(d) is distinct from 'object' or source_id is null or source_id !~ '^(DF-[0-9]{4}-[0-9]{4,8}|PM-[0-9]{4}-[0-9]{4,8}-(ITEM|NOTE)-[1-9][0-9]{0,2})$'
   or coalesce(length(btrim(d->>'description')),0)<1 or length(d->>'description')>2000
   or coalesce(length(btrim(d->>'title')),0)<1 or length(d->>'title')>1000
   or coalesce(length(btrim(d->>'originalItem')),0)<1 or length(d->>'originalItem')>1000
   or coalesce(length(btrim(d->>'originalFinding')),0)<1 or length(d->>'originalFinding')>4000
   or coalesce(length(d->>'originalAction'),0)>4000
   or coalesce(length(d->>'sourceStatus'),0)>100
   or jsonb_typeof(d->'photos') is distinct from 'array'
   or coalesce(d->>'pageNumber','') !~ '^[0-9]{1,3}$'
   or (d->>'pageNumber')::integer not between 1 and 250 then raise exception 'Invalid PDF defect entry';end if;
  if d ? 'inspectionId' and d->>'inspectionId' is not null and d->>'inspectionId' !~ '^PM-[0-9]{4}-[0-9]{4,8}$'
   then raise exception 'Invalid inspection reference';end if;
  -- Match the PM reference from the source report; the ordinal identifies a real
  -- printed checklist item, or an explicitly reviewed source note.
  if source_id like 'PM-%' and (d->>'inspectionId' is null
   or split_part(source_id,'-',1)||'-'||split_part(source_id,'-',2)||'-'||split_part(source_id,'-',3)<>d->>'inspectionId')
   then raise exception 'The PM finding reference must match its inspection reference.';end if;
  if d ? 'reportedDate' and d->>'reportedDate' is not null then
   if d->>'reportedDate' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or to_char((d->>'reportedDate')::date,'YYYY-MM-DD')<>d->>'reportedDate'
    then raise exception 'Invalid PDF reported date';end if;
  end if;
  approved:=public.checkout_confirmed_pm_finding(block_code,v_room_no,d);
  if source_id in ('PM-2026-0492-ITEM-1','PM-2026-0492-NOTE-1','PM-2026-0491-ITEM-24',
    'PM-2026-0471-ITEM-1','PM-2026-0471-NOTE-1','PM-2026-0466-ITEM-7','PM-2026-0437-ITEM-24','PM-2026-0428-ITEM-24',
    'PM-2026-0427-ITEM-21','PM-2026-0427-ITEM-25','PM-2026-0427-ITEM-26')
    or d->'confirmedResponsibility'->>'decision'='kevin-2026-12-17-pending-pm' then
   if approved is null or d->>'description' is distinct from approved->>'description'
    or jsonb_array_length(d->'photos')<>(approved->>'expectedPhotos')::integer
    or exists(select 1 from jsonb_array_elements(d->'photos') p where p->>'label' is distinct from 'before')
    then raise exception 'The confirmed PM finding, wording or original evidence does not match the approved source.';end if;
   confirmed_ids:=array_append(confirmed_ids,source_id);
  end if;
  if d->'cleanerHandover'->>'decision'='kevin-2026-12-17-a706-odour-cleaning' then
   raise exception 'The A706 decision applies only to its existing saved defect.';end if;
  photo_count:=photo_count+jsonb_array_length(d->'photos');
 end loop;

 -- Reapply only Kevin's two confirmed English corrections at the direct RPC
 -- boundary, after the existing entry validation. Keep all original Malay,
 -- evidence, compound wording and meaningful custom titles unchanged.
 title_suffix:=' '||v_room_no;
 for d in select value from jsonb_array_elements(p_room->'defects') loop
  previous_description:=d->>'description';
  description_key:=btrim(regexp_replace(replace(previous_description,chr(160),' '),'\s+',' ','g'));
  normalized_description:=case
   when description_key ~* '^ceiling dirty[.!]?$' then 'Ceiling moldy'
   when description_key ~* '^wall dirty[.!]?$' then 'Wall stain'
   when description_key ~* '^(ceiling spider net|cobwebs on ceiling|ceiling cobwebs( present)?|siling bersawang)[.!]?$' then 'Cobwebs on ceiling'
   when description_key ~* '^(air slow|low water pressure)[.!]?$' then 'Low water pressure'
   else previous_description end;
  title_key:=btrim(regexp_replace(replace(d->>'title',chr(160),' '),'\s+',' ','g'));
  previous_generated_title:=btrim(left(description_key,greatest(0,240-length(title_suffix))))||title_suffix;
  if title_key ~* '^English\s+translation\s+required(\s+[AB]\s*-?\s*[0-9]{3,4})?[.!]?$'
   or (normalized_description is distinct from previous_description and lower(title_key)=lower(previous_generated_title)) then
   next_title:=btrim(regexp_replace(replace(normalized_description,chr(160),' '),'\s+',' ','g'));
   -- The shared generator omits an already present same-room suffix.
   next_title:=btrim(regexp_replace(next_title,'(^|\s)'||block_code||'\s*-?\s*'||substr(v_room_no,2)||'$','','i'));
   next_title:=btrim(left(next_title,greatest(0,240-length(title_suffix))))||title_suffix;
   d:=jsonb_set(d,'{title}',to_jsonb(next_title));
  end if;
  if normalized_description is distinct from previous_description then
   d:=jsonb_set(d,'{description}',to_jsonb(normalized_description));
  end if;
  normalized_defects:=normalized_defects||jsonb_build_array(d);
 end loop;
 p_room:=jsonb_set(p_room,'{defects}',normalized_defects);
 -- No implicit reopening: a dated single PM report needs both exact values
 -- captured during preview. A regular PDF import still uses the old guard.
 if p_room ? 'reinspectRoomId' or p_room ? 'reinspectReadyAt' then
  if coalesce(p_room->>'reinspectRoomId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or coalesce(p_room->>'reinspectReadyAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'
    then raise exception 'Choose the exact reviewed Ready room and ready timestamp.';end if;
  expected_room_id:=(p_room->>'reinspectRoomId')::uuid;
  expected_ready_at:=(p_room->>'reinspectReadyAt')::timestamptz;
  pm_ref:=p_room->'defects'->0->>'inspectionId';
  pm_date:=(p_room->'defects'->0->>'reportedDate')::date;
  if pm_ref is null or pm_date is null or exists(
    select 1 from jsonb_array_elements(p_room->'defects') v
    where coalesce(v->>'sourceId','') not like pm_ref||'-%'
       or v->>'inspectionId' is distinct from pm_ref
       or (v->>'reportedDate')::date is distinct from pm_date)
   then raise exception 'Reinspection requires one actual dated PM inspection, not mixed reports.';end if;
 end if;


 select array_agg(value->>'sourceId') into source_ids from jsonb_array_elements(p_room->'defects');
 select array_agg(block_code||':'||v_room_no||':'||x) into source_keys from unnest(source_ids) x;
 if (select count(distinct x) from unnest(source_ids) x)<>defect_count then raise exception 'Duplicate source defect in PDF room';end if;
 if p_room ? 'appendRoomId' then
  if expected_room_id is not null or coalesce(p_room->>'appendRoomId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   then raise exception 'Choose the exact reviewed existing room; appending and reopening are separate.';end if;
  append_room_id:=(p_room->>'appendRoomId')::uuid;
  select v.target::uuid,v.inspection,v.prior_items,v.pending_items into append_target,append_ref,prior_source_ids,pending_source_ids
  from (VALUES
   ('A220','e006c29b-c3ba-4e9a-8172-85097b6c9f48','PM-2026-0491',array['1','5','6','14','15'],array['24']),
   ('A714','e05fb736-395d-410b-8413-d168cbc80ea1','PM-2026-0437',array['1','2','3','4','6','10','15','16'],array['24']),
   ('A809','5ded628f-1e04-4d3f-8498-355c53743bc1','PM-2026-0428',array['1','2','3','12'],array['24']),
   ('A816','8766341f-d715-4694-87e3-2939de3519ed','PM-2026-0427',array['1','2','4','15','16','23'],array['21','25','26'])
  ) v(room,target,inspection,prior_items,pending_items) where v.room=v_room_no and block_code='A';
  if append_target is null or append_target is distinct from append_room_id
   then raise exception 'This room is not approved for a pending PM append.';end if;
  select array_agg(append_ref||'-ITEM-'||x) into prior_source_ids from unnest(prior_source_ids) x;
  select array_agg(append_ref||'-ITEM-'||x) into pending_source_ids from unnest(pending_source_ids) x;
  if not(source_ids @> pending_source_ids and source_ids <@ pending_source_ids
    and confirmed_ids @> pending_source_ids and confirmed_ids <@ pending_source_ids)
   then raise exception 'Only the complete exact confirmed pending source set may be appended.';end if;
 elsif cardinality(confirmed_ids)>0 then
  -- The six approved append items cannot create or reopen a room instead.
  if v_room_no in ('A220','A714','A809','A816') then
   raise exception 'These pending PM findings must be appended to their existing reviewed room.';
  end if;
  -- The three approved Ready re-inspections require the complete source set and the
  -- original exact room identity, not new room creation or partial inspection.
  if expected_room_id is null or
     (v_room_no='A108' and (expected_room_id<>'cf0577e8-a8dc-4353-8682-49b1e7f1016e'::uuid
      or not(source_ids @> array['PM-2026-0492-ITEM-1','PM-2026-0492-NOTE-1'] and cardinality(source_ids)=2 and cardinality(confirmed_ids)=2)))
     or (v_room_no='A430' and (expected_room_id<>'8c2b1dcc-c362-45ff-bba1-96e5ea640fd0'::uuid
      or not(source_ids @> array['PM-2026-0471-ITEM-1','PM-2026-0471-NOTE-1'] and cardinality(source_ids)=2 and cardinality(confirmed_ids)=2)))
     or (v_room_no='A524' and (expected_room_id<>'fd4aba1f-4cec-41d9-aa9e-7b1eaa808b64'::uuid
      or not(source_ids @> array['PM-2026-0466-ITEM-7'] and cardinality(source_ids)=1 and cardinality(confirmed_ids)=1)))
   then raise exception 'Confirm the complete reviewed Ready room source set for reinspection.';end if;
 end if;
 if photo_count>20 or jsonb_array_length(p_photos)<>photo_count then raise exception 'Attach every extracted photo, up to 20 per room';end if;
 if (select count(distinct value->>'path') from jsonb_array_elements(p_photos))<>photo_count
  or (select count(distinct ((value->>'sourceId')||':'||(value->>'photoIndex'))) from jsonb_array_elements(p_photos))<>photo_count
  then raise exception 'Duplicate or invalid photo mapping';end if;

 -- The same lock as End Batch prevents an import joining a closing batch.
 perform pg_advisory_xact_lock(hashtextextended('checkout-batch-lifecycle',0));
 select state into batch_state from public.checkout_batches where state in ('active','closing');
 if batch_state='closing' then raise exception 'Batch reports are being generated. Retry after End Batch finishes.';end if;
 select count(*),min(checkout_room_id::text)::uuid into existing_count,existing_id
  from public.checkout_defects where utmspace_source_key=any(source_keys);
 if existing_count>0 then
  if existing_count=defect_count and (select count(distinct checkout_room_id) from public.checkout_defects where utmspace_source_key=any(source_keys))=1
     and (expected_room_id is null or existing_id=expected_room_id)
     and (append_room_id is null or existing_id=append_room_id) then
   if append_room_id is not null then
    if not exists(select 1 from public.checkout_rooms r join public.checkout_batches b on b.id=r.batch_id
      where r.id=append_room_id and r.deleted_at is null and r.batch_archived_at is null
      and r.batch_id='0df540af-aa11-4e3d-bc56-3ff55b2327aa'::uuid and b.state='active')
      then raise exception 'Saved PM references are not in the reviewed current batch.';end if;
    select array_agg(x.utmspace_source_id) into saved_family_ids from public.checkout_defects x
      where x.checkout_room_id=append_room_id and x.source='utmspace'
        and x.utmspace_pdf_source->>'inspectionId'=append_ref
        and x.utmspace_pdf_source->>'reportedDate'='2026-12-15'
        and x.utmspace_source_key=block_code||':'||v_room_no||':'||x.utmspace_source_id;
    if saved_family_ids is null or not(saved_family_ids @> (prior_source_ids||pending_source_ids)
      and saved_family_ids <@ (prior_source_ids||pending_source_ids)
      and cardinality(saved_family_ids)=cardinality(prior_source_ids||pending_source_ids))
      then raise exception 'The previously saved source family changed. Review the original report.';end if;
    return jsonb_build_object('created',false,'roomId',existing_id,'alreadySavedSourceIds',to_jsonb(saved_family_ids),
      'reason','These confirmed PM finding references were already appended. Existing records were retained.');
   end if;
   return jsonb_build_object('created',false,'roomId',existing_id,'reason','These UTMSPACE defect references were already imported. Existing records were retained.');
  end if;
  raise exception 'Some UTMSPACE defect references already exist. Review the existing rooms before importing.';
 end if;
 room_key:=substr(v_room_no,2);
 select r.id into existing_id from public.checkout_rooms r
  where r.block_id=v_block_id and r.deleted_at is null and r.batch_archived_at is null
  and regexp_replace(regexp_replace(upper(r.room_no),'[^A-Z0-9]','','g'),'^'||block_code,'')=room_key
  order by r.created_at limit 1;
 if append_room_id is not null then
  select count(*) into matching_room_count from public.checkout_rooms r
   where r.block_id=v_block_id and r.deleted_at is null and r.batch_archived_at is null
   and regexp_replace(regexp_replace(upper(r.room_no),'[^A-Z0-9]','','g'),'^'||block_code,'')=room_key;
  if matching_room_count<>1 or existing_id is distinct from append_room_id
   then raise exception 'The approved current room changed or has duplicate records.';end if;
  select r.* into prior_room from public.checkout_rooms r where r.id=append_room_id for update;
  if not found or prior_room.deleted_at is not null or prior_room.batch_archived_at is not null
     or prior_room.batch_id is distinct from '0df540af-aa11-4e3d-bc56-3ff55b2327aa'::uuid
     or prior_room.status::text not in ('rectification','second_inspection') or prior_room.cleaner_id is not null
     or prior_room.ready_at is not null
     or not exists(select 1 from public.checkout_batches b where b.id=prior_room.batch_id and b.state='active')
   then raise exception 'The approved room is no longer in the reviewed pre-cleaning stage of the current batch.';end if;
  select array_agg(x.utmspace_source_id) into saved_family_ids from public.checkout_defects x
    where x.checkout_room_id=prior_room.id and x.source='utmspace'
     and x.utmspace_pdf_source->>'inspectionId'=append_ref
     and x.utmspace_pdf_source->>'reportedDate'='2026-12-15'
     and x.utmspace_source_key=block_code||':'||v_room_no||':'||x.utmspace_source_id;
  if saved_family_ids is null or not(saved_family_ids @> prior_source_ids and saved_family_ids <@ prior_source_ids
      and cardinality(saved_family_ids)=cardinality(prior_source_ids))
   then raise exception 'Previously imported source family changed. Review before appending.';end if;
  if exists(select 1 from public.checkout_defects x
    join jsonb_array_elements(p_room->'defects') new_d on
     (x.utmspace_source_id=new_d->'pmCorrectionReference'->>'sourceId'
      or x.utmspace_pdf_source->'pmCorrectionReference'->>'sourceId'=new_d->'pmCorrectionReference'->>'sourceId'))
   then raise exception 'An original DF action register reference already exists; no duplicate work was appended.';end if;
  source_metadata:=jsonb_build_object('fileHash',source_hash,'importId',p_import_id,'importedAt',now(),
    'confirmedPendingAppend',true,'existingRoomId',append_room_id);
 elsif expected_room_id is null then
  if existing_id is not null then
   return jsonb_build_object('created',false,'roomId',existing_id,'reason','This room already exists in the current batch. Existing defects and assignments were retained.');
  end if;
 else
  -- Require exactly one canonical current room under the batch lifecycle lock, then
  -- lock its row and compare the timestamp/status in the original preview.
  select count(*) into matching_room_count from public.checkout_rooms r
   where r.block_id=v_block_id and r.deleted_at is null and r.batch_archived_at is null
   and regexp_replace(regexp_replace(upper(r.room_no),'[^A-Z0-9]','','g'),'^'||block_code,'')=room_key;
  if matching_room_count<>1 or existing_id is distinct from expected_room_id
   then raise exception 'The reviewed room changed or has duplicate current records. Refresh the PDF preview.';end if;
  select r.* into prior_room from public.checkout_rooms r
   where r.id=expected_room_id and r.block_id=v_block_id and r.deleted_at is null and r.batch_archived_at is null
   and regexp_replace(regexp_replace(upper(r.room_no),'[^A-Z0-9]','','g'),'^'||block_code,'')=room_key for update;
  if not found or prior_room.status is distinct from 'ready_for_occupancy'
     or prior_room.ready_at is distinct from expected_ready_at
     or not exists(select 1 from public.checkout_batches b where b.id=prior_room.batch_id and b.state='active')
    then raise exception 'The reviewed Ready room changed. Refresh and confirm reinspection again.';end if;
  if pm_date <= (prior_room.ready_at at time zone 'Asia/Kuala_Lumpur')::date
    or pm_date > (now() at time zone 'Asia/Kuala_Lumpur')::date
   then raise exception 'The PM inspection date must be after the previous Ready date and not in the future.';end if;
  if exists(select 1 from public.checkout_defects x where x.checkout_room_id=prior_room.id
            and x.utmspace_pdf_source->>'inspectionId'=pm_ref)
   then raise exception 'This PM inspection already has findings recorded. Review its existing records.';end if;
  if exists(select 1 from public.checkout_defects x where x.checkout_room_id=prior_room.id
             and x.status<>'rectified' and public.checkout_is_repair_defect(x.description,x.work_scope))
    or exists(select 1 from public.checkout_paint_tasks t where t.checkout_room_id=prior_room.id and t.status in ('assigned','in_progress'))
   then raise exception 'Existing repair or General Worker painting is still outstanding. Review the room before reopening.';end if;
  source_metadata:=jsonb_build_object('fileHash',source_hash,'importId',p_import_id,'importedAt',now(),'reinspection',true,
    'priorReadyAt',prior_room.ready_at);
 end if;

 prefix:='pdf-import/'||actor::text||'/'||p_import_id::text||'/';
 for photo in select value from jsonb_array_elements(p_photos) loop
  storage_name:=photo->>'path';source_id:=photo->>'sourceId';
  if jsonb_typeof(photo) is distinct from 'object' or jsonb_typeof(photo->'photoIndex') is distinct from 'number'
   or coalesce(photo->>'photoIndex','') !~ '^[0-9]{1,2}$'
   or not(source_id=any(source_ids)) or storage_name is null
   or storage_name !~ ('^'||prefix||'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
   then raise exception 'Invalid PDF photo path or source mapping';end if;
  photo_index:=(photo->>'photoIndex')::integer;
  select value into d from jsonb_array_elements(p_room->'defects') where value->>'sourceId'=source_id;
  if photo_index<0 or photo_index>=jsonb_array_length(d->'photos') then raise exception 'Invalid PDF photo index';end if;
  meta:=d->'photos'->photo_index;photo_type:=meta->>'type';
  if jsonb_typeof(meta) is distinct from 'object' or meta->>'label' is null or meta->>'label' not in ('before','after','recheck')
   or coalesce(meta->>'sourcePage','') !~ '^[0-9]{1,3}$' or (meta->>'sourcePage')::integer not between 1 and 250
   or coalesce(meta->>'size','') !~ '^[0-9]{1,8}$' or (meta->>'size')::bigint not between 1 and 10485760
   or photo_type is null or photo_type not in ('image/jpeg','image/png','image/webp')
   or right(storage_name,4)<>(case photo_type when 'image/jpeg' then '.jpg' when 'image/png' then '.png' else 'webp' end)
   then raise exception 'Invalid PDF photo metadata';end if;
  photo_size:=(meta->>'size')::bigint;source_page:=(meta->>'sourcePage')::integer;
  if not exists(select 1 from storage.objects o where o.bucket_id='checkout-evidence' and o.name=storage_name
   and coalesce((o.metadata->>'size')::bigint,0)=photo_size
   and coalesce(o.metadata->>'mimetype',o.metadata->>'mimeType',o.metadata->>'contentType')=photo_type)
   then raise exception 'Photo upload is incomplete or differs from the extracted PDF photo. Retry before creating this room.';end if;
  if exists(select 1 from public.checkout_photos where storage_path=storage_name) then raise exception 'PDF photo is already registered';end if;
 end loop;

 if append_room_id is not null then
  -- Preserve assignment, room status, prior Ready history, maintenance and painting.
  -- Only append the new canonical source descriptions to the original source summary.
  update public.checkout_rooms r set utmspace_defects=concat_ws(E'\n',nullif(prior_room.utmspace_defects,''),
      (select string_agg(value->>'description',E'\n') from jsonb_array_elements(p_room->'defects')))
   where r.id=append_room_id returning r.id into room_id;
  if room_id is null then raise exception 'Approved current room changed.';end if;
 elsif expected_room_id is null then
  insert into public.checkout_rooms(block_id,room_no,utmspace_defects,created_by,utmspace_pdf_source)
  values(v_block_id,v_room_no,(select string_agg(value->>'description',E'\n') from jsonb_array_elements(p_room->'defects')),actor,
   jsonb_build_object('filename',source_file,'fileHash',source_hash,'importId',p_import_id,'importedAt',now(),'source','UTMSPACE PDF')) returning id into room_id;
 else
  -- Old completed repairs, inspection photos, materials, painting tasks, source
  -- records and history are never removed, rewritten or re-completed.
  update public.checkout_rooms r set status='second_inspection',assigned_to=null,cleaner_id=null,ready_at=null,
    reinspection_started_at=now(),prior_ready_at=prior_room.ready_at,
    utmspace_defects=concat_ws(E'\n',nullif(prior_room.utmspace_defects,''),
      (select string_agg(value->>'description',E'\n') from jsonb_array_elements(p_room->'defects')))
   where r.id=prior_room.id and r.status='ready_for_occupancy' and r.ready_at=expected_ready_at returning r.id into room_id;
  if room_id is null then raise exception 'Ready room changed. Retry with a fresh preview.';end if;
 end if;
 for d in select value from jsonb_array_elements(p_room->'defects') loop
  insert into public.checkout_defects(checkout_room_id,description,source,status,created_by,utmspace_source_id,utmspace_source_key,utmspace_pdf_source)
  values(room_id,d->>'description','utmspace','open',actor,d->>'sourceId',block_code||':'||v_room_no||':'||(d->>'sourceId'),(d-'photos')||jsonb_build_object('filename',source_file)||source_metadata) returning id into defect_id;
  for photo in select value from jsonb_array_elements(p_photos) where value->>'sourceId'=d->>'sourceId' loop
   meta:=d->'photos'->((photo->>'photoIndex')::integer);
   insert into public.checkout_photos(checkout_room_id,defect_id,kind,storage_path,uploaded_by,utmspace_pdf_source)
   values(room_id,defect_id,'inspection',photo->>'path',actor,
    jsonb_build_object('sourceId',d->>'sourceId','title',d->>'title','label',meta->>'label','sourcePage',meta->'sourcePage','filename',source_file)||source_metadata);
  end loop;
 end loop;
 if append_room_id is not null then
  insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
  values(room_id,actor,'utmspace_pdf_confirmed_pending_append',
    'Kevin confirmed housekeeping on 17 December 2026; original PM '||append_ref||' '||source_file||'. '||
    defect_count||' pending source finding(s), '||photo_count||' original evidence photo(s). Existing repair, assignment and status retained.',
    prior_room.status,prior_room.status);
 elsif expected_room_id is null then
  insert into public.checkout_history(checkout_room_id,actor_id,action,notes,to_status)
  values(room_id,actor,'record_created','UTMSPACE PDF imported: '||source_file||'. '||defect_count||' defect(s), '||photo_count||' original evidence photo(s). Awaiting maintenance assignment.','second_inspection');
 else
  insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
  values(room_id,actor,'utmspace_pdf_reinspection',
   'UTMSPACE PM '||pm_ref||' reinspection report: '||source_file||'. '||defect_count||' new finding(s), '||photo_count||
   ' new original evidence photo(s). Previous Ready at '||to_char(prior_room.ready_at at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD HH24:MI:SS.US')||
   ' MYT; original findings, evidence and completed work retained. Awaiting assignment.',
   'ready_for_occupancy','second_inspection');
 end if;
 if append_room_id is not null then
  return jsonb_build_object('created',true,'roomId',room_id,'reopened',false,'appended',true,
    'alreadySavedSourceIds',to_jsonb(prior_source_ids||pending_source_ids));
 end if;
 return jsonb_build_object('created',true,'roomId',room_id,'reopened',expected_room_id is not null);
end $function$;

REVOKE ALL ON FUNCTION public.import_checkout_pdf_room(jsonb,uuid,jsonb) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.import_checkout_pdf_room(jsonb,uuid,jsonb) TO authenticated;

-- A706 is a real cleaning finding, not a no-defect room. Keep every other
-- progress label and all repair/painting/cleaner assignment gates unchanged.
CREATE OR REPLACE FUNCTION public.checkout_room_is_cleaning_only_source(p_room uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with lines as (
  select public.checkout_work_note_description(line) description
  from regexp_split_to_table(coalesce(public.checkout_room_operational_notes(p_room),''),E'[\r\n]+') as source(line)
  where line !~ '^[[:space:]]*$'
 )
 select case when exists(select 1 from public.checkout_rooms r where r.id=p_room and r.reinspection_started_at is not null) then
   public.checkout_room_is_nonrepair_source(p_room) and exists(
     select 1 from public.checkout_defects d join public.checkout_rooms r on r.id=d.checkout_room_id
     where r.id=p_room and d.created_at>=r.reinspection_started_at
       and ( (d.work_scope='housekeeping' and d.id='464ef5a7-8cca-4609-8c1f-195915c0e8d9'::uuid
         and d.utmspace_pdf_source->'cleanerHandover'->>'decision'='kevin-2026-12-17-a706-odour-cleaning')
         or (d.work_scope<>'utmspace_reference' and public.checkout_is_cleaning_only_defect(d.description))))
 else count(*)>0 and coalesce(bool_and(not public.checkout_is_repair_defect(description)),false)
  and coalesce(bool_or(public.checkout_is_cleaning_only_defect(description)),false) end from lines
$function$;
