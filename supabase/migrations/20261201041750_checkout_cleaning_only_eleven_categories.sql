-- Confirmed 1 December 2026: add Curtain, Floor trap, Table, Door, Wardrobe and
-- Bed dirty to the existing five complete cleaning-only descriptions. This
-- supersedes the earlier eight-item decision before it was applied. Wall/Ceiling dirty,
-- unknown wording and compound repairs are deliberately outside this list.
-- Existing helper callers, RPC permissions, locks and completion guards remain.
create or replace function public.checkout_is_cleaning_only_defect(p_description text)
returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(p_description ~* '^\s*(fan|toilet|floor|wc|sink|curtain|floor\s+trap|table|door|wardrobe|bed)\s+dirty[.!]?\s*$',false)
$$;

-- Retain the existing authenticated-only helper privilege.
revoke all on function public.checkout_is_cleaning_only_defect(text) from public,anon;
grant execute on function public.checkout_is_cleaning_only_defect(text) to authenticated;

-- Three already assigned records contain only cleaning work under the new rule.
-- Resolve the audited business rooms within their source report and active batch;
-- generated row/profile identities are deliberately not embedded in this migration.
-- This removes an obsolete maintenance assignment, never records completed work,
-- and leaves cleaner selection, original findings, provenance and photos intact.
do $$
declare
 target record;
 original public.checkout_rooms%rowtype;
 changed public.checkout_rooms%rowtype;
 requesting_admin uuid;
 source_file_hash text := 'f1f8dd0d68691c76f95b9709184dd657c8aefa8477839be756d4b1982eb969af';
 reason text := '1 December 2026 latest confirmed eleven-category cleaning-only policy: Door, Wardrobe and Bed dirty also join Fan, Toilet, Floor, WC, Sink, Curtain, Floor trap and Table dirty, superseding the earlier eight-item decision. Obsolete maintenance assignment removed; awaiting an explicit cleaner assignment. No repair or cleaning completion recorded.';
begin
 perform pg_advisory_xact_lock(hashtextextended('checkout-batch-lifecycle',0));

 -- A duplicate physical room in this exact report is ambiguous. Reject the
 -- correction instead of selecting one record based on an arbitrary row ID.
 if exists(
  select regexp_replace(upper(regexp_replace(r.room_no,'[[:space:]-]+','','g')),'^B','')
  from public.checkout_rooms r
  join public.blocks b on b.id=r.block_id
  join public.checkout_batches batch on batch.id=r.batch_id
  where b.code='B' and batch.state='active'
   and r.batch_archived_at is null and r.deleted_at is null
   and r.utmspace_pdf_source->>'fileHash'=source_file_hash
   and upper(regexp_replace(r.room_no,'[[:space:]-]+','','g')) in ('B419','419','B711','711','B712','712')
  group by regexp_replace(upper(regexp_replace(r.room_no,'[[:space:]-]+','','g')),'^B','')
  having count(*)>1
 ) then raise exception 'Ambiguous active room records in the audited cleaning-only source report';end if;

 for target in
  select * from (values
   ('B419'),('B711'),('B712')
  ) as targets(room_no) order by room_no
 loop
  select r.* into original
  from public.checkout_rooms r
  join public.blocks b on b.id=r.block_id
  join public.checkout_batches batch on batch.id=r.batch_id
  join public.profiles assignee on assignee.id=r.assigned_to
   and assignee.username='abdullah' and assignee.role::text='maintenance_staff'
   and assignee.is_active and assignee.deleted_at is null
  where b.code='B'
   and upper(regexp_replace(r.room_no,'[[:space:]-]+','','g')) in (target.room_no,substring(target.room_no from 2))
   and batch.state='active' and r.batch_archived_at is null and r.deleted_at is null
   and r.utmspace_pdf_source->>'fileHash'=source_file_hash
   and r.status='rectification'
   and r.cleaner_id is null and r.ready_at is null
   and public.checkout_is_cleaning_only_source(r.utmspace_defects)
   and exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_cleaning_only_defect(d.description))
   and not exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_repair_defect(d.description))
   and not exists(select 1 from public.checkout_paint_tasks p where p.checkout_room_id=r.id)
   and not exists(select 1 from public.material_requests m where m.checkout_room_id=r.id)
   and not exists(select 1 from public.inventory_issue_history i where i.checkout_room_id=r.id)
   and not exists(select 1 from public.checkout_history h where h.checkout_room_id=r.id and h.action in ('rectification_completed','painting_completed','cleaning_completed','super_admin_cleaning_completed'))
  for update of r for share of assignee;

  if not found then continue;end if;

  -- Resolve the requesting account by its protected identity, not a new ID.
  if requesting_admin is null then
   select p.id into requesting_admin from public.profiles p
   where p.username='kevinlee3335' and p.role::text='admin'
    and p.is_active and p.deleted_at is null for share;
   if requesting_admin is null then raise exception 'Active requesting administrator not found for cleaning-only reclassification';end if;
  end if;

  update public.checkout_rooms set status='second_inspection',assigned_to=null
  where id=original.id returning * into changed;

  insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
  values(original.id,requesting_admin,'cleaning_only_reclassified',reason||' Previous assignee: '||original.assigned_to::text||'.','rectification','second_inspection');

  insert into public.super_admin_audit(actor_id,operation,entity_type,entity_id,previous_data,new_data,reason)
  values(requesting_admin,'checkout_cleaning_policy_reclassified','checkout_room',original.id,to_jsonb(original),to_jsonb(changed),reason);
 end loop;
end $$;
