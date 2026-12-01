-- Kevin's 1 December reviewed wording for the existing UTMSPACE PDF batch.
-- This changes English wording only; original Malay, evidence and work state survive.
do $repair$
declare
  actor uuid;
  planned integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('checkout-batch-lifecycle',0));
  -- Serialize this short audited correction with all checkout writes.
  lock table public.checkout_rooms, public.checkout_defects, public.checkout_photos
    in share row exclusive mode;

  create temporary table checkout_wording_plan on commit drop as
  select d.id, d.checkout_room_id, r.room_no, to_jsonb(d) old_defect,
    case lower(btrim(d.description)) when 'ceiling dirty' then 'Ceiling moldy' else 'Wall stain' end new_description,
    d.description old_description,
    d.utmspace_pdf_source->>'title' old_title,
    r.utmspace_defects old_notes
  from public.checkout_defects d join public.checkout_rooms r on r.id=d.checkout_room_id
  where r.deleted_at is null and r.batch_archived_at is null
    and r.utmspace_pdf_source->>'importId'='54c85318-2f44-456f-9864-a8e5ffde3809'
    and r.utmspace_pdf_source->>'fileHash'='f1f8dd0d68691c76f95b9709184dd657c8aefa8477839be756d4b1982eb969af'
    and lower(btrim(d.description)) in ('ceiling dirty','wall dirty');
  select count(*) into planned from checkout_wording_plan;
  if planned=0 then return; end if;
  if planned<>32
    or (select count(*) from checkout_wording_plan where new_description='Ceiling moldy')<>19
    or (select count(*) from checkout_wording_plan where new_description='Wall stain')<>13
    or (select count(distinct checkout_room_id) from checkout_wording_plan)<>22 then
    raise exception 'Reviewed wording plan changed; re-audit the active PDF batch before correcting';
  end if;
  if exists(select 1 from checkout_wording_plan p join public.checkout_rooms r on r.id=p.checkout_room_id
    left join public.checkout_batches b on b.id=r.batch_id where b.state is distinct from 'active') then
    raise exception 'Reviewed wording correction requires an active batch';
  end if;
  if exists(select 1 from checkout_wording_plan p join public.checkout_defects d on d.id=p.id
    where d.source is distinct from 'utmspace'
      or d.utmspace_pdf_source->>'description' is distinct from p.old_description
      or lower(d.utmspace_pdf_source->>'originalItem') is distinct from
        case p.new_description when 'Ceiling moldy' then 'kebersihan siling' else 'kebersihan dinding' end
      or lower(d.utmspace_pdf_source->>'originalFinding') is distinct from 'kotor') then
    raise exception 'Reviewed wording source changed; original findings require re-audit';
  end if;
  select id into actor from public.profiles where username='kevinlee3335'
    and role='admin' and is_active and deleted_at is null;
  if actor is null then raise exception 'Reviewed wording correction requires Kevin audit identity'; end if;

  create temporary table checkout_wording_old_photos on commit drop as
    select p.id,p.checkout_room_id,to_jsonb(p) old_photo from public.checkout_photos p
    join checkout_wording_plan d on d.id=p.defect_id and d.checkout_room_id=p.checkout_room_id
    where p.utmspace_pdf_source->>'sourceId'=d.old_defect->'utmspace_pdf_source'->>'sourceId'
      and p.utmspace_pdf_source->>'title'=d.old_title
      and d.old_title=d.old_description || ' ' || d.room_no;

  update public.checkout_defects d set description=p.new_description,
    utmspace_pdf_source=case when p.old_title=p.old_description || ' ' || p.room_no
      then jsonb_set(jsonb_set(d.utmspace_pdf_source,'{description}',to_jsonb(p.new_description)),
        '{title}',to_jsonb(p.new_description || ' ' || p.room_no))
      else jsonb_set(d.utmspace_pdf_source,'{description}',to_jsonb(p.new_description)) end
  from checkout_wording_plan p where d.id=p.id;

  update public.checkout_photos p set utmspace_pdf_source=jsonb_set(p.utmspace_pdf_source,'{title}',
    to_jsonb(d.new_description || ' ' || d.room_no))
  from checkout_wording_plan d,checkout_wording_old_photos old
  where p.id=old.id and p.defect_id=d.id;

  update public.checkout_rooms r set utmspace_defects=
    regexp_replace(regexp_replace(r.utmspace_defects,
      '(^|\n)[ \t]*ceiling[ \t]+dirty[ \t]*(\r?)(?=\n|$)',E'\\1Ceiling moldy\\2','gim'),
      '(^|\n)[ \t]*wall[ \t]+dirty[ \t]*(\r?)(?=\n|$)',E'\\1Wall stain\\2','gim')
  where r.id in(select checkout_room_id from checkout_wording_plan);

  insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
  select r.id,actor,'pdf_wording_corrected',jsonb_build_object(
    'reason','Kevin confirmed Ceiling dirty = Ceiling moldy and Wall dirty = Wall stain; both remain Maintenance.',
    'oldRoomNotes',min(p.old_notes),'newRoomNotes',r.utmspace_defects,
    'defects',jsonb_agg(jsonb_build_object('before',p.old_defect,'after',to_jsonb(d)) order by d.id),
    'photos',coalesce((select jsonb_agg(jsonb_build_object('before',old.old_photo,'after',to_jsonb(ph)) order by ph.id)
      from checkout_wording_old_photos old join public.checkout_photos ph on ph.id=old.id
      where old.checkout_room_id=r.id),'[]'::jsonb))::text,r.status,r.status
  from public.checkout_rooms r join checkout_wording_plan p on p.checkout_room_id=r.id
  join public.checkout_defects d on d.id=p.id group by r.id;
end;
$repair$;
