-- Activate the audited report only after the matching application and workflow
-- migration. Preserve all original work, evidence, assignments and statuses.
do $$
declare
 source_file_hash text:='f1f8dd0d68691c76f95b9709184dd657c8aefa8477839be756d4b1982eb969af';
 room_count integer; finding_count integer; external_count integer; external_rooms integer;
 actor uuid; target record; original public.checkout_defects%rowtype; changed public.checkout_defects%rowtype;
 derived jsonb; changed_rooms uuid[]:=array[]::uuid[];
 reason text:='UTM SPACE-owned furniture repair/replacement is reference only under the confirmed responsibility rule. Original findings and photos are retained. Eleven approved plain dirty findings remain KLG housekeeping. No repair or cleaning completion, assignment change or room status change is recorded.';
begin
 perform pg_advisory_xact_lock(hashtextextended('checkout-batch-lifecycle',0));
 lock table public.checkout_rooms,public.checkout_defects in share row exclusive mode;
 select count(*) into room_count from public.checkout_rooms r join public.checkout_batches b on b.id=r.batch_id
 where b.state='active' and r.deleted_at is null and r.batch_archived_at is null and r.utmspace_pdf_source->>'fileHash'=source_file_hash;
 if room_count=0 then return;end if;
 select count(*),count(*) filter(where decision->>'work_scope'='utmspace_reference'),
  count(distinct r.id) filter(where decision->>'work_scope'='utmspace_reference')
 into finding_count,external_count,external_rooms
 from public.checkout_defects d join public.checkout_rooms r on r.id=d.checkout_room_id
 join public.blocks block on block.id=r.block_id join public.checkout_batches b on b.id=r.batch_id
 cross join lateral public.checkout_derive_defect_scope(block.code,r.room_no,d.description,d.source,d.utmspace_pdf_source,r.inspection_checklist) as scope(decision)
 where b.state='active' and r.deleted_at is null and r.batch_archived_at is null and r.utmspace_pdf_source->>'fileHash'=source_file_hash;
 if room_count<>50 or finding_count<>273 or external_count<>8 or external_rooms<>7 then
  raise exception 'Audited responsibility report changed: review the rooms, findings and ownership before activation';
 end if;
 select p.id into actor from public.profiles p where p.username='kevinlee3335'
  and p.role::text='admin' and p.is_active and p.deleted_at is null for share;
 if actor is null then raise exception 'Active requesting administrator required for responsibility activation';end if;

 for target in
  select d.id,block.code block_code,r.room_no,r.inspection_checklist
  from public.checkout_defects d join public.checkout_rooms r on r.id=d.checkout_room_id
  join public.blocks block on block.id=r.block_id join public.checkout_batches b on b.id=r.batch_id
  where b.state='active' and r.deleted_at is null and r.batch_archived_at is null and r.utmspace_pdf_source->>'fileHash'=source_file_hash
  order by d.id
 loop
  select * into original from public.checkout_defects where id=target.id for update;
  derived:=public.checkout_derive_defect_scope(target.block_code,target.room_no,original.description,original.source,original.utmspace_pdf_source,target.inspection_checklist);
  if original.work_scope is not distinct from derived->>'work_scope'
   and (derived->>'work_scope'<>'utmspace_reference' or original.utmspace_pdf_source->>'work_scope'='utmspace_reference') then continue;end if;
  update public.checkout_defects set work_scope=derived->>'work_scope' where id=original.id returning * into changed;
  if changed.work_scope='utmspace_reference' then
   insert into public.super_admin_audit(actor_id,operation,entity_type,entity_id,previous_data,new_data,reason)
   values(actor,'checkout_furniture_reference_classified','checkout_defect',original.id,to_jsonb(original),to_jsonb(changed),reason);
   changed_rooms:=array_append(changed_rooms,original.checkout_room_id);
  end if;
 end loop;
 for target in select r.id,count(*) findings from unnest(changed_rooms) ids(id)
  join public.checkout_rooms r on r.id=ids.id group by r.id order by r.id
 loop
  insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
  select r.id,actor,'utmspace_furniture_reference_classified',reason||' Reference findings: '||target.findings||'.',r.status,r.status
  from public.checkout_rooms r where r.id=target.id;
 end loop;
end $$;
