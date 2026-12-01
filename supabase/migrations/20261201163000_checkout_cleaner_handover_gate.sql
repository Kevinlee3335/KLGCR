-- Confirmed 1 December 2026: Maintenance AND General Worker work must finish before Cleaner assignment.
-- No task completion or existing assignment is fabricated. Existing authorization is preserved.
CREATE OR REPLACE FUNCTION public.assign_checkout_cleaner(p_room uuid, p_cleaner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.checkout_rooms;
begin
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and (p.username in ('fikri','mary') or public.is_super_admin()) and p.is_active and p.deleted_at is null) then raise exception 'Not authorized'; end if;
 if not exists(select 1 from public.profiles p where p.id=p_cleaner and p.role='cleaner' and p.is_active and p.deleted_at is null) then raise exception 'Select an active cleaner'; end if;
 select * into r from public.checkout_rooms where id=p_room and deleted_at is null for update;
 if not found or r.cleaner_id is not null or not ((r.status='verification' and not exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_repair_defect(d.description,d.work_scope) and d.status<>'rectified')) or (r.status='second_inspection' and public.checkout_room_is_nonrepair_source(r.id) and not exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_repair_defect(d.description,d.work_scope)))) then raise exception 'This room is no longer available for assignment'; end if;
 if exists(select 1 from public.checkout_paint_tasks where checkout_room_id=r.id and status in ('assigned','in_progress')) then raise exception 'Complete General Worker painting tasks before assigning a cleaner'; end if;
 update public.checkout_rooms set cleaner_id=p_cleaner,status='cleaning' where id=r.id;
 insert into public.checkout_history(checkout_room_id,actor_id,action,from_status,to_status) values(r.id,auth.uid(),'handed_to_housekeeping',r.status,'cleaning');
 return jsonb_build_object('reference_no',r.reference_no,'room_no',r.room_no);
end $function$;


-- Preserve existing authorization, audit, locking and painting/material guards.
CREATE OR REPLACE FUNCTION public.bulk_assign_checkout_rooms(p_ids uuid[], p_assignee uuid, p_kind text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare r public.checkout_rooms; n integer:=0; has_repairs boolean; has_open boolean;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Only administrators can assign rooms.';end if;
 if p_kind is null or p_kind not in ('maintenance','cleaner') or coalesce(cardinality(p_ids),0) not between 1 and 100 or cardinality(p_ids)<>(select count(distinct id) from unnest(p_ids) id) then raise exception 'Select between 1 and 100 unique rooms.';end if;
 if not exists(select 1 from public.profiles where id=p_assignee and is_active and ((p_kind='maintenance' and role='maintenance_staff' and deleted_at is null) or (p_kind='cleaner' and role='cleaner' and deleted_at is null))) then raise exception 'Select an active worker for this assignment.';end if;
 for r in select * from public.checkout_rooms where id=any(p_ids) and deleted_at is null order by id for update loop
  select coalesce(bool_or(public.checkout_is_repair_defect(description,work_scope)),false),coalesce(bool_or(public.checkout_is_repair_defect(description,work_scope) and status<>'rectified'),false) into has_repairs,has_open from public.checkout_defects where checkout_room_id=r.id;
  if p_kind='maintenance' then
   if r.status<>'second_inspection' or r.assigned_to is not null or not has_repairs then raise exception 'A selected room is no longer awaiting maintenance assignment. Refresh and select again.';end if;
   update public.checkout_rooms set assigned_to=p_assignee,status='rectification' where id=r.id;
  else
   if r.cleaner_id is not null or not ((r.status='second_inspection' and not has_repairs and public.checkout_room_is_nonrepair_source(r.id)) or (r.status='verification' and not has_open)) then raise exception 'A selected room is not ready for cleaner assignment. Refresh and select again.';end if;
   if exists(select 1 from public.checkout_paint_tasks where checkout_room_id=r.id and status in ('assigned','in_progress')) then raise exception 'Complete General Worker painting tasks before assigning a cleaner'; end if;
   update public.checkout_rooms set cleaner_id=p_assignee,status='cleaning' where id=r.id;
  end if;
  insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status) values(r.id,auth.uid(),'bulk_assigned',p_kind||' assigned to '||p_assignee::text,r.status,case when p_kind='maintenance' then 'rectification'::public.checkout_status else 'cleaning'::public.checkout_status end);
  n:=n+1;
 end loop;
 if n<>cardinality(p_ids) then raise exception 'One or more selected rooms no longer exist.';end if;
 return n;
end;$function$;


-- Preserve existing authorization, audit, locking and painting/material guards.
CREATE OR REPLACE FUNCTION public.checkout_housekeeping_queue()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not exists (select 1 from public.profiles p where p.id=auth.uid() and (p.username in ('fikri','mary') or public.is_super_admin()) and p.is_active and p.deleted_at is null) then raise exception 'Not authorized'; end if;
 return jsonb_build_object(
  'rooms', coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'reference_no',r.reference_no,'room_no',r.room_no,'block',b.code) order by b.code,r.room_no)
    from public.checkout_rooms r join public.blocks b on b.id=r.block_id
    where r.deleted_at is null and r.batch_archived_at is null and r.cleaner_id is null
      and not exists(select 1 from public.checkout_paint_tasks where checkout_room_id=r.id and status in ('assigned','in_progress'))
      and ((r.status='verification' and not exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_repair_defect(d.description,d.work_scope) and d.status<>'rectified'))
       or (r.status='second_inspection' and public.checkout_room_is_nonrepair_source(r.id) and not exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_repair_defect(d.description,d.work_scope))))), '[]'::jsonb),
  'cleaners',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name) order by p.full_name) from public.profiles p where p.role='cleaner' and p.is_active and p.deleted_at is null),'[]'::jsonb));
end $function$;


-- Preserve existing authorization, audit, locking and painting/material guards.
create or replace view public.checkout_room_progress with (security_invoker=true) as
WITH rooms AS (
         SELECT r.id,
            r.reference_no,
            r.room_no,
            r.status,
            r.assigned_to,
            r.cleaner_id,
            r.created_at,
            b.code AS block_code,
            m.full_name AS maintenance_name,
            c.full_name AS cleaner_name,
            upper(regexp_replace(r.room_no, '[[:space:]-]+'::text, ''::text, 'g'::text)) AS room_number,
            checkout_room_is_nonrepair_source(r.id) AS no_defect,
            checkout_room_is_cleaning_only_source(r.id) OR (EXISTS ( SELECT 1
                   FROM checkout_defects cleaning
                  WHERE cleaning.checkout_room_id = r.id AND cleaning.work_scope <> 'utmspace_reference' AND checkout_is_cleaning_only_defect(cleaning.description))) AS cleaning_only,
            d.defect_count,
            d.remaining_count,
            d.painting_only,
                CASE
                    WHEN p.in_progress THEN 'in_progress'::text
                    WHEN p.assigned THEN 'assigned'::text
                    WHEN p.completed THEN 'completed'::text
                    ELSE NULL::text
                END AS painting_status
           FROM checkout_rooms r
             JOIN blocks b ON b.id = r.block_id
             LEFT JOIN profiles m ON m.id = r.assigned_to
             LEFT JOIN profiles c ON c.id = r.cleaner_id
             CROSS JOIN LATERAL ( SELECT count(*) AS defect_count,
                    count(*) FILTER (WHERE checkout_defects.status = 'open'::checkout_defect_status) AS remaining_count,
                    COALESCE(bool_and(checkout_defects.description ~* '\mpaint(ing)?\M|\mmou?ld(y)?\M|\m(wall|ceiling)\M.*(stain|dirty|peel|damp|water[[:space:]]*mark|seepage)|(stain|dirty|peel|damp|water[[:space:]]*mark|seepage).*\m(wall|ceiling)\M'::text) FILTER (WHERE checkout_defects.status = 'open'::checkout_defect_status), false) AS painting_only
                   FROM checkout_defects
                  WHERE checkout_defects.checkout_room_id = r.id AND checkout_is_repair_defect(checkout_defects.description,checkout_defects.work_scope)) d
             CROSS JOIN LATERAL ( SELECT bool_or(checkout_paint_tasks.status = 'in_progress'::text) AS in_progress,
                    bool_or(checkout_paint_tasks.status = 'assigned'::text) AS assigned,
                    bool_or(checkout_paint_tasks.status = 'completed'::text) AS completed
                   FROM checkout_paint_tasks
                  WHERE checkout_paint_tasks.checkout_room_id = r.id) p
          WHERE r.deleted_at IS NULL AND r.batch_archived_at IS NULL AND ( SELECT is_management() AS is_management)
        ), eligible AS (
         SELECT rooms.id,
            rooms.reference_no,
            rooms.room_no,
            rooms.status,
            rooms.assigned_to,
            rooms.cleaner_id,
            rooms.created_at,
            rooms.block_code,
            rooms.maintenance_name,
            rooms.cleaner_name,
            rooms.room_number,
            rooms.no_defect,
            rooms.cleaning_only,
            rooms.defect_count,
            rooms.remaining_count,
            rooms.painting_only,
            rooms.painting_status,
                CASE
                    WHEN starts_with(rooms.room_number, rooms.block_code) THEN rooms.room_number
                    ELSE rooms.block_code || rooms.room_number
                END AS full_room,
            rooms.cleaner_id IS NULL AND COALESCE(rooms.painting_status NOT IN ('assigned','in_progress'), true) AND (rooms.status = 'verification'::checkout_status AND rooms.remaining_count = 0 OR rooms.status = 'second_inspection'::checkout_status AND rooms.defect_count = 0 AND rooms.no_defect) AS can_assign_cleaner,
            rooms.status = 'second_inspection'::checkout_status AND rooms.assigned_to IS NULL AND rooms.defect_count > 0 AS can_assign_maintenance
           FROM rooms
        ), classified AS (
         SELECT eligible.id,
            eligible.reference_no,
            eligible.room_no,
            eligible.status,
            eligible.assigned_to,
            eligible.cleaner_id,
            eligible.created_at,
            eligible.block_code,
            eligible.maintenance_name,
            eligible.cleaner_name,
            eligible.room_number,
            eligible.no_defect,
            eligible.cleaning_only,
            eligible.defect_count,
            eligible.remaining_count,
            eligible.painting_only,
            eligible.painting_status,
            eligible.full_room,
            eligible.can_assign_cleaner,
            eligible.can_assign_maintenance,
                CASE
                    WHEN eligible.status = 'ready_for_occupancy'::checkout_status THEN 'ready_for_occupancy'::text
                    WHEN eligible.status = 'cleaning'::checkout_status THEN 'cleaning'::text
                    WHEN eligible.can_assign_cleaner AND eligible.defect_count = 0 AND eligible.cleaning_only THEN 'cleaning_only_cleaner'::text
                    WHEN eligible.can_assign_cleaner AND eligible.defect_count = 0 THEN 'no_defect_cleaner'::text
                    WHEN eligible.can_assign_cleaner THEN 'repair_complete_cleaner'::text
                    WHEN eligible.status = 'verification'::checkout_status AND eligible.cleaner_id IS NULL AND eligible.painting_status IN ('assigned','in_progress') THEN 'awaiting_painting'::text
                    WHEN eligible.status = 'rectification'::checkout_status THEN 'rectification'::text
                    WHEN eligible.can_assign_maintenance AND eligible.painting_only THEN 'painting_only'::text
                    WHEN eligible.status = 'second_inspection'::checkout_status AND eligible.defect_count > 0 THEN 'awaiting_maintenance'::text
                    ELSE eligible.status::text
                END AS progress_status
           FROM eligible
        )
 SELECT id,
    reference_no,
    room_no,
    status,
    assigned_to,
    cleaner_id,
    created_at,
    block_code,
    maintenance_name,
    cleaner_name,
    defect_count,
    remaining_count,
    painting_status,
    progress_status,
    can_assign_cleaner,
    can_assign_maintenance,
    can_assign_maintenance AND painting_only AND COALESCE(painting_status <> ALL (ARRAY['assigned'::text, 'in_progress'::text]), true) AS can_assign_painting,
    regexp_replace(full_room, '[^A-Z0-9]'::text, ''::text, 'g'::text) AS search_room,
    regexp_replace(room_number, '[^A-Z0-9]'::text, ''::text, 'g'::text) AS search_room_number,
    regexp_replace(room_number, '[0-9]+$'::text, ''::text) AS sort_room_prefix,
    "substring"(room_number, '[0-9]+$'::text)::numeric AS sort_room_number,
    array_position(ARRAY['painting_only'::text, 'awaiting_maintenance'::text, 'rectification'::text, 'awaiting_painting'::text, 'no_defect_cleaner'::text, 'cleaning_only_cleaner'::text, 'repair_complete_cleaner'::text, 'cleaning'::text, 'verification'::text, 'second_inspection'::text, 'ready_for_occupancy'::text], progress_status) AS status_rank
   FROM classified;


-- All room writes (including stale forms and direct API updates) enforce the same gate.
-- Painting writes already lock their parent room in validate_checkout_paint_task.
CREATE OR REPLACE FUNCTION public.checkout_cleaner_handover_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $$
begin
 if new.cleaner_id is not null and
    (new.cleaner_id is distinct from old.cleaner_id or (new.status='cleaning' and old.status<>'cleaning')) then
  if exists(select 1 from public.checkout_defects d where d.checkout_room_id=new.id
    and public.checkout_is_repair_defect(d.description,d.work_scope) and d.status<>'rectified') then
   raise exception 'Complete all Maintenance work before assigning a cleaner';
  end if;
  if exists(select 1 from public.checkout_paint_tasks t where t.checkout_room_id=new.id and t.status in ('assigned','in_progress')) then
   raise exception 'Complete General Worker painting tasks before assigning a cleaner';
  end if;
 end if;
 return new;
end $$;
REVOKE ALL ON FUNCTION public.checkout_cleaner_handover_guard() FROM public,anon,authenticated;
CREATE TRIGGER checkout_cleaner_handover_guard BEFORE UPDATE OF cleaner_id,status ON public.checkout_rooms
FOR EACH ROW EXECUTE FUNCTION public.checkout_cleaner_handover_guard();
