-- Kevin explicitly directed the exact A723 floor belongings finding to Cleaner on 2026-12-18 MYT.
-- Preserve existing rules, A706/A714/A809/A816 decisions, access controls and all original evidence.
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
 elsif p_metadata->'cleanerHandover'->>'decision'='kevin-2026-12-18-a723-floor-belongings-cleaning' then
  if p_source='utmspace' and p_block='A' and p_room='A723'
   and p_metadata->'cleanerHandover'=jsonb_build_object('decision','kevin-2026-12-18-a723-floor-belongings-cleaning','approvedBy','Kevin','confirmedDate','2026-12-18')
   and p_metadata->>'sourceId'='PM-2026-0447-ITEM-1' and p_metadata->>'inspectionId'='PM-2026-0447'
   and p_metadata->>'reportedDate'='2026-12-15' and p_metadata->>'sourceStatus'='Not OK'
   and p_metadata->>'pmSourceResponsibility'='K-Hotel' and p_metadata->>'originalAction'='Tanggungjawab (PM): K-Hotel'
   and p_metadata->>'originalItem'='Kebersihan Lantai' and p_metadata->>'originalFinding'='banyak barang'
   and p_metadata->'pmCorrectionReference'->>'sourceId'='DF-2026-1656'
   and p_metadata->'pmCorrectionReference'->>'reportedDate'='2026-12-15'
   and p_metadata->'pmCorrectionReference'->>'sourceStatus'='Baru' and p_metadata->'pmCorrectionReference'->>'pic'='K-Hotel'
   and p_description='Kebersihan Lantai — banyak barang'
  then scope:='housekeeping';
  else raise exception 'The A723 decision does not match its exact existing source finding.';end if;
 elsif p_metadata->'cleanerHandover'->>'decision'='kevin-2026-12-18-a809-cobweb-cleaning' then
  if p_source='utmspace' and p_block='A' and p_room='A809'
   and p_metadata->'cleanerHandover'=jsonb_build_object('decision','kevin-2026-12-18-a809-cobweb-cleaning','approvedBy','Kevin','confirmedDate','2026-12-18')
   and p_metadata->>'sourceId'='PM-2026-0428-ITEM-2' and p_metadata->>'inspectionId'='PM-2026-0428'
   and p_metadata->>'reportedDate'='2026-12-15' and p_metadata->>'sourceStatus'='Not OK'
   and p_metadata->>'pmSourceResponsibility'='K-Hotel' and p_metadata->>'originalAction'='Tanggungjawab (PM): K-Hotel'
   and p_metadata->>'originalItem'='Kebersihan Dinding' and p_metadata->>'originalFinding'='bersawang'
   and p_metadata->'pmCorrectionReference'->>'sourceId'='DF-2026-1635'
   and p_metadata->'pmCorrectionReference'->>'reportedDate'='2026-12-15'
   and p_metadata->'pmCorrectionReference'->>'sourceStatus'='Baru' and p_metadata->'pmCorrectionReference'->>'pic'='K-Hotel'
   and p_description='Kebersihan Dinding — bersawang'
  then scope:='housekeeping';
  else raise exception 'The A809 decision does not match its exact existing source finding.';end if;
 elsif p_metadata->'cleanerHandover'->>'decision'='kevin-2026-12-18-a714-odour-cleaning' then
  if p_source='utmspace' and p_block='A' and p_room='A714'
   and p_metadata->'cleanerHandover'=jsonb_build_object('decision','kevin-2026-12-18-a714-odour-cleaning','approvedBy','Kevin','confirmedDate','2026-12-18')
   and p_metadata->>'sourceId'='PM-2026-0437-ITEM-4' and p_metadata->>'inspectionId'='PM-2026-0437'
   and p_metadata->>'reportedDate'='2026-12-15' and p_metadata->>'sourceStatus'='Not OK'
   and p_metadata->>'pmSourceResponsibility'='K-Hotel' and p_metadata->>'originalAction'='Tanggungjawab (PM): K-Hotel'
   and p_metadata->>'originalItem'='Bau Pengudaraan' and p_metadata->>'originalFinding'='Bilik berbau'
   and p_metadata->'pmCorrectionReference'->>'sourceId'='DF-2026-1642'
   and p_metadata->'pmCorrectionReference'->>'reportedDate'='2026-12-15'
   and p_metadata->'pmCorrectionReference'->>'sourceStatus'='Baru' and p_metadata->'pmCorrectionReference'->>'pic'='K-Hotel'
   and p_description='Room bad smell'
  then scope:='housekeeping';
  else raise exception 'The A714 decision does not match its exact existing source finding.';end if;
 elsif p_metadata->'cleanerHandover'->>'decision'='kevin-2026-12-18-a816-cleaning' then
  if p_source='utmspace' and p_block='A' and p_room='A816'
   and p_metadata->'cleanerHandover'=jsonb_build_object('decision','kevin-2026-12-18-a816-cleaning','approvedBy','Kevin','confirmedDate','2026-12-18')
   and p_metadata->>'inspectionId'='PM-2026-0427' and p_metadata->>'reportedDate'='2026-12-15'
   and p_metadata->>'sourceStatus'='Not OK' and p_metadata->>'pmSourceResponsibility'='K-Hotel'
   and p_metadata->>'originalAction'='Tanggungjawab (PM): K-Hotel'
   and p_metadata->'pmCorrectionReference'->>'reportedDate'='2026-12-15'
   and p_metadata->'pmCorrectionReference'->>'sourceStatus'='Baru'
   and p_metadata->'pmCorrectionReference'->>'pic'='K-Hotel'
   and ((p_metadata->>'sourceId'='PM-2026-0427-ITEM-4'
         and p_metadata->>'originalItem'='Bau Pengudaraan' and p_metadata->>'originalFinding'='Busuk'
         and p_metadata->'pmCorrectionReference'->>'sourceId'='DF-2026-1627'
         and p_description='Bau Pengudaraan — Busuk')
        or (p_metadata->>'sourceId'='PM-2026-0427-ITEM-15'
         and p_metadata->>'originalItem'='Tandas' and p_metadata->>'originalFinding'='Kotor Dan Ada barang'
         and p_metadata->'pmCorrectionReference'->>'sourceId'='DF-2026-1628'
         and p_description='Toilet dirty with belongings left behind'))
  then scope:='housekeeping';
  else raise exception 'The A816 decision does not match its exact existing source finding.';end if;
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
 if new.utmspace_pdf_source->'cleanerHandover'->>'decision'='kevin-2026-12-18-a723-floor-belongings-cleaning' then
  if tg_op<>'UPDATE' or new.id is distinct from old.id
     or new.checkout_room_id is distinct from old.checkout_room_id
     or new.utmspace_source_id is distinct from old.utmspace_source_id
     or new.utmspace_source_key is distinct from old.utmspace_source_key
     or new.utmspace_source_id is distinct from 'PM-2026-0447-ITEM-1'
     or new.utmspace_source_key is distinct from 'A:A723:PM-2026-0447-ITEM-1'
     or new.utmspace_pdf_source->>'sourceId' is distinct from new.utmspace_source_id then
   raise exception 'The A723 decision applies only to the exact saved source finding.';
  end if;
 end if;
 if new.utmspace_pdf_source->'cleanerHandover'->>'decision'='kevin-2026-12-18-a809-cobweb-cleaning' then
  if tg_op<>'UPDATE' or new.id is distinct from old.id
     or new.checkout_room_id is distinct from old.checkout_room_id
     or new.utmspace_source_id is distinct from old.utmspace_source_id
     or new.utmspace_source_key is distinct from old.utmspace_source_key
     or new.utmspace_source_id is distinct from 'PM-2026-0428-ITEM-2'
     or new.utmspace_source_key is distinct from 'A:A809:PM-2026-0428-ITEM-2'
     or new.utmspace_pdf_source->>'sourceId' is distinct from new.utmspace_source_id then
   raise exception 'The A809 decision applies only to the exact saved source finding.';
  end if;
 end if;
 if new.utmspace_pdf_source->'cleanerHandover'->>'decision'='kevin-2026-12-18-a714-odour-cleaning' then
  if tg_op<>'UPDATE' or new.id is distinct from old.id
     or new.checkout_room_id is distinct from old.checkout_room_id
     or new.utmspace_source_id is distinct from old.utmspace_source_id
     or new.utmspace_source_key is distinct from old.utmspace_source_key
     or new.utmspace_source_id is distinct from 'PM-2026-0437-ITEM-4'
     or new.utmspace_source_key is distinct from 'A:A714:PM-2026-0437-ITEM-4'
     or new.utmspace_pdf_source->>'sourceId' is distinct from new.utmspace_source_id then
   raise exception 'The A714 decision applies only to the exact saved source finding.';
  end if;
 end if;
 if new.utmspace_pdf_source->'cleanerHandover'->>'decision'='kevin-2026-12-18-a816-cleaning' then
  if tg_op<>'UPDATE' or new.id is distinct from old.id
     or new.checkout_room_id is distinct from old.checkout_room_id
     or new.utmspace_source_id is distinct from old.utmspace_source_id
     or new.utmspace_source_key is distinct from old.utmspace_source_key
     or new.utmspace_source_id not in ('PM-2026-0427-ITEM-4','PM-2026-0427-ITEM-15')
     or new.utmspace_source_key is distinct from ('A:A816:'||new.utmspace_source_id)
     or new.utmspace_pdf_source->>'sourceId' is distinct from new.utmspace_source_id then
   raise exception 'The A816 decision applies only to the exact saved source finding.';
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
 if new.utmspace_pdf_source->'cleanerHandover'->>'decision'='kevin-2026-12-18-a723-floor-belongings-cleaning'
    and room.reference_no is distinct from 'KLGCR-COR-A9A339C4' then
  raise exception 'The A723 decision applies only to the reviewed check-out record.';
 end if;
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

-- Apply this explicit decision only to the exact reviewed live room; an empty
-- development database or archived historical record needs no business mutation.
DO $correction$
DECLARE
  room public.checkout_rooms%rowtype;
  target public.checkout_defects%rowtype;
  corrected public.checkout_defects%rowtype;
  actor uuid;
  approval jsonb := jsonb_build_object('decision','kevin-2026-12-18-a723-floor-belongings-cleaning','approvedBy','Kevin','confirmedDate','2026-12-18');
  approved_metadata jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('checkout-batch-lifecycle',0));
  SELECT r.* INTO room
  FROM public.checkout_rooms r JOIN public.blocks b ON b.id=r.block_id
  WHERE b.code='A' AND r.room_no='A723' AND r.reference_no='KLGCR-COR-A9A339C4'
    AND r.deleted_at IS NULL AND r.batch_archived_at IS NULL
  FOR UPDATE OF r;
  IF NOT FOUND THEN
    RAISE NOTICE 'Reviewed A723 active record absent; no business data changed.';
    RETURN;
  END IF;
  -- Lock the exact room's existing work records before checking completion.
  PERFORM 1 FROM public.checkout_defects d WHERE d.checkout_room_id=room.id FOR UPDATE;
  PERFORM 1 FROM public.checkout_paint_tasks p WHERE p.checkout_room_id=room.id FOR UPDATE;
  SELECT d.* INTO STRICT target FROM public.checkout_defects d
  WHERE d.checkout_room_id=room.id
    AND d.utmspace_source_id='PM-2026-0447-ITEM-1'
    AND d.utmspace_source_key='A:A723:PM-2026-0447-ITEM-1';
  IF target.work_scope='housekeeping' AND target.utmspace_pdf_source->'cleanerHandover'=approval THEN
    -- Already corrected: never reset a subsequent assignment or status.
    RETURN;
  END IF;
  IF target.status<>'open' OR target.rectified_at IS NOT NULL OR target.rectified_by IS NOT NULL
     OR target.work_scope<>'maintenance' OR target.source<>'utmspace'
     OR target.utmspace_pdf_source ? 'cleanerHandover'
     OR room.status<>'rectification' OR room.cleaner_id IS NOT NULL OR room.assigned_to IS NULL
     OR room.ready_at IS NOT NULL OR room.reinspection_started_at IS NOT NULL
     OR room.occupancy_exception IS NOT NULL
     OR (SELECT state FROM public.checkout_batches WHERE id=room.batch_id) IS DISTINCT FROM 'active'
     OR (SELECT count(*) FROM public.checkout_defects d WHERE d.checkout_room_id=room.id)<>4
     OR (SELECT count(*) FROM public.checkout_defects d WHERE d.checkout_room_id=room.id
            AND d.status='rectified' AND d.rectified_at IS NOT NULL
            AND public.checkout_is_repair_defect(d.description,d.work_scope)
            AND d.utmspace_source_id IN ('PM-2026-0447-ITEM-2','PM-2026-0447-ITEM-14'))<>2
     OR NOT EXISTS (SELECT 1 FROM public.checkout_defects d WHERE d.checkout_room_id=room.id
            AND d.utmspace_source_id='PM-2026-0447-ITEM-15'
            AND d.status='open' AND d.work_scope='housekeeping')
     OR EXISTS (SELECT 1 FROM public.checkout_defects d WHERE d.checkout_room_id=room.id
            AND d.id<>target.id AND d.status<>'rectified'
            AND public.checkout_is_repair_defect(d.description,d.work_scope))
     OR NOT EXISTS (SELECT 1 FROM public.checkout_paint_tasks p WHERE p.checkout_room_id=room.id
            AND p.status='completed' AND p.completed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.checkout_paint_tasks p WHERE p.checkout_room_id=room.id
            AND p.status IN ('assigned','in_progress'))
     OR EXISTS (SELECT 1 FROM public.material_requests m WHERE m.checkout_room_id=room.id)
  THEN RAISE EXCEPTION 'A723 reviewed state has changed; no correction has been applied.';
  END IF;
  approved_metadata:=target.utmspace_pdf_source||jsonb_build_object('cleanerHandover',approval);
  IF public.checkout_derive_defect_scope('A','A723',target.description,target.source,approved_metadata,room.inspection_checklist)->>'work_scope'
       IS DISTINCT FROM 'housekeeping' THEN
    RAISE EXCEPTION 'A723 confirmed source failed exact responsibility validation.';
  END IF;
  SELECT p.id INTO STRICT actor FROM public.profiles p
   WHERE p.username='kevinlee3335' AND p.role='admin' AND p.is_active AND p.deleted_at IS NULL;
  UPDATE public.checkout_defects d SET utmspace_pdf_source=approved_metadata
    WHERE d.id=target.id AND d.checkout_room_id=room.id
    RETURNING * INTO STRICT corrected;
  IF corrected.work_scope IS DISTINCT FROM 'housekeeping'
     OR (to_jsonb(corrected)-'utmspace_pdf_source'-'work_scope') IS DISTINCT FROM (to_jsonb(target)-'utmspace_pdf_source'-'work_scope')
     OR (corrected.utmspace_pdf_source-'cleanerHandover'-'work_scope') IS DISTINCT FROM (target.utmspace_pdf_source-'cleanerHandover'-'work_scope')
     OR EXISTS (SELECT 1 FROM public.checkout_defects d WHERE d.checkout_room_id=room.id
            AND d.status<>'rectified' AND public.checkout_is_repair_defect(d.description,d.work_scope))
     OR EXISTS (SELECT 1 FROM public.checkout_paint_tasks p WHERE p.checkout_room_id=room.id AND p.status IN ('assigned','in_progress'))
  THEN RAISE EXCEPTION 'A723 correction failed retained evidence or cleaner handover gate.';
  END IF;
  UPDATE public.checkout_rooms r SET status='verification'
    WHERE r.id=room.id AND r.status='rectification' AND r.cleaner_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'A723 reviewed room changed; rolled back scope correction.'; END IF;
  INSERT INTO public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
  VALUES(room.id,actor,'defect_scope_correction',
    'Kevin confirmed on 18 December 2026 MYT: transfer Kebersihan Lantai — banyak barang A723 (floor with belongings) from Pending Repair to Pending Cleaning. The existing PM-2026-0447-ITEM-1 / DF-2026-1656 finding remains open; no physical repair or cleaning completed. Original source, photos, completed Wall stain and Curtain detached repairs, Painting and existing maintenance assignment retained; Cleaner still unassigned.',
    'rectification','verification');
END
$correction$;

