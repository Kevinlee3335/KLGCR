-- Reinspection retains the original room, defect rows, evidence and history.
-- The latest work round has its own progress. No historic repair status or timestamp is rewritten.
-- Depends on checkout_pm_reinspection migration (reinspection_started_at / prior_ready_at).

CREATE OR REPLACE FUNCTION public.checkout_room_is_nonrepair_source(p_room uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with room_source as (
  select r.utmspace_defects original_notes,public.checkout_room_operational_notes(r.id) operational
  from public.checkout_rooms r where r.id=p_room
 ), lines as (
  select public.checkout_work_note_description(line) description
  from room_source cross join lateral regexp_split_to_table(coalesce(operational,''),E'[\r\n]+') as source(line)
  where line !~ '^[[:space:]]*$'
 )
 select case when exists(select 1 from public.checkout_rooms r where r.id=p_room and r.reinspection_started_at is not null) then
   exists(select 1 from public.checkout_defects d join public.checkout_rooms r on r.id=d.checkout_room_id
     where r.id=p_room and d.created_at>=r.reinspection_started_at)
   and not exists(select 1 from public.checkout_defects d join public.checkout_rooms r on r.id=d.checkout_room_id
     where r.id=p_room and public.checkout_is_repair_defect(d.description,d.work_scope)
     and (d.created_at>=r.reinspection_started_at or d.status<>'rectified'))
 else coalesce((select coalesce(original_notes,'') !~ '^[[:space:]]*$'
   and not exists(select 1 from lines where public.checkout_is_repair_defect(description))
   from room_source),false) end
$function$;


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
       and d.work_scope<>'utmspace_reference' and public.checkout_is_cleaning_only_defect(d.description))
 else count(*)>0 and coalesce(bool_and(not public.checkout_is_repair_defect(description)),false)
  and coalesce(bool_or(public.checkout_is_cleaning_only_defect(description)),false) end from lines
$function$;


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
 if not found or r.cleaner_id is not null or not ((r.status='verification' and not exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_repair_defect(d.description,d.work_scope) and d.status<>'rectified')) or (r.status='second_inspection' and public.checkout_room_is_nonrepair_source(r.id) and not exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_repair_defect(d.description,d.work_scope)
     and (r.reinspection_started_at is null or d.created_at>=r.reinspection_started_at or d.status<>'rectified')))) then raise exception 'This room is no longer available for assignment'; end if;
 if exists(select 1 from public.checkout_paint_tasks where checkout_room_id=r.id and status in ('assigned','in_progress')) then raise exception 'Complete General Worker painting tasks before assigning a cleaner'; end if;
 update public.checkout_rooms set cleaner_id=p_cleaner,status='cleaning' where id=r.id;
 insert into public.checkout_history(checkout_room_id,actor_id,action,from_status,to_status) values(r.id,auth.uid(),'handed_to_housekeeping',r.status,'cleaning');
 return jsonb_build_object('reference_no',r.reference_no,'room_no',r.room_no);
end $function$;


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
  select coalesce(bool_or(public.checkout_is_repair_defect(description,work_scope) and
    (r.reinspection_started_at is null or created_at>=r.reinspection_started_at or status<>'rectified')),false),coalesce(bool_or(public.checkout_is_repair_defect(description,work_scope) and status<>'rectified'),false) into has_repairs,has_open from public.checkout_defects where checkout_room_id=r.id;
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
       or (r.status='second_inspection' and public.checkout_room_is_nonrepair_source(r.id) and not exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_repair_defect(d.description,d.work_scope)
         and (r.reinspection_started_at is null or d.created_at>=r.reinspection_started_at or d.status<>'rectified'))))), '[]'::jsonb),
  'cleaners',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name) order by p.full_name) from public.profiles p where p.role='cleaner' and p.is_active and p.deleted_at is null),'[]'::jsonb));
end $function$;


CREATE OR REPLACE FUNCTION public.validate_checkout_paint_task()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 perform 1 from public.checkout_rooms where id=new.checkout_room_id and deleted_at is null and status<>'ready_for_occupancy' for update;
 if not found then raise exception 'Room is unavailable or already ready for occupancy'; end if;
 if tg_op='INSERT' and not public.checkout_room_needs_painting(new.checkout_room_id) then raise exception 'Room has no open painting defect'; end if;
 if tg_op='UPDATE' then
  if new.checkout_room_id<>old.checkout_room_id or new.created_by<>old.created_by or new.created_at is distinct from old.created_at then raise exception 'Task source cannot be changed'; end if;
  if exists(select 1 from public.checkout_rooms where id=old.checkout_room_id
    and reinspection_started_at is not null and old.created_at<reinspection_started_at) then
   raise exception 'Previous inspection painting tasks are historical and cannot be changed';
  end if;
 end if;
 new.completed_at:=case when new.status='completed' then coalesce(new.completed_at,now()) else null end;
 return new;
end $function$;


CREATE OR REPLACE VIEW public.checkout_room_progress WITH (security_invoker = true) AS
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
            public.checkout_room_is_nonrepair_source(r.id) AS no_defect,
            public.checkout_room_is_cleaning_only_source(r.id) OR (EXISTS ( SELECT 1
                   FROM public.checkout_defects cleaning
                  WHERE cleaning.checkout_room_id = r.id AND (r.reinspection_started_at IS NULL OR cleaning.created_at >= r.reinspection_started_at) AND cleaning.work_scope <> 'utmspace_reference'::text AND public.checkout_is_cleaning_only_defect(cleaning.description))) AS cleaning_only,
            d.defect_count,
            d.remaining_count,
            d.painting_only,
                CASE
                    WHEN p.in_progress THEN 'in_progress'::text
                    WHEN p.assigned THEN 'assigned'::text
                    WHEN p.completed THEN 'completed'::text
                    ELSE NULL::text
                END AS painting_status
           FROM public.checkout_rooms r
             JOIN public.blocks b ON b.id = r.block_id
             LEFT JOIN public.profiles m ON m.id = r.assigned_to
             LEFT JOIN public.profiles c ON c.id = r.cleaner_id
             CROSS JOIN LATERAL ( SELECT count(*) AS defect_count,
                    count(*) FILTER (WHERE checkout_defects.status = 'open'::checkout_defect_status) AS remaining_count,
                    COALESCE(bool_and(checkout_defects.description ~* '\mpaint(ing)?\M|\mmou?ld(y)?\M|\m(wall|ceiling)\M.*(stain|dirty|peel|damp|water[[:space:]]*mark|seepage)|(stain|dirty|peel|damp|water[[:space:]]*mark|seepage).*\m(wall|ceiling)\M'::text) FILTER (WHERE checkout_defects.status = 'open'::checkout_defect_status), false) AS painting_only
                   FROM public.checkout_defects
                  WHERE checkout_defects.checkout_room_id = r.id AND public.checkout_is_repair_defect(checkout_defects.description, checkout_defects.work_scope)
                    AND (r.reinspection_started_at IS NULL OR checkout_defects.created_at >= r.reinspection_started_at OR checkout_defects.status <> 'rectified')) d
             CROSS JOIN LATERAL ( SELECT bool_or(checkout_paint_tasks.status = 'in_progress'::text) AS in_progress,
                    bool_or(checkout_paint_tasks.status = 'assigned'::text) AS assigned,
                    bool_or(checkout_paint_tasks.status = 'completed'::text) AS completed
                   FROM public.checkout_paint_tasks
                  WHERE checkout_paint_tasks.checkout_room_id = r.id AND (r.reinspection_started_at IS NULL OR checkout_paint_tasks.created_at >= r.reinspection_started_at OR checkout_paint_tasks.status IN ('assigned','in_progress'))) p
          WHERE r.deleted_at IS NULL AND r.batch_archived_at IS NULL AND ( SELECT public.is_management() AS is_management)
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
            rooms.cleaner_id IS NULL AND COALESCE(rooms.painting_status <> ALL (ARRAY['assigned'::text, 'in_progress'::text]), true) AND (rooms.status = 'verification'::checkout_status AND rooms.remaining_count = 0 OR rooms.status = 'second_inspection'::checkout_status AND rooms.defect_count = 0 AND rooms.no_defect) AS can_assign_cleaner,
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
                    WHEN eligible.status = 'verification'::checkout_status AND eligible.cleaner_id IS NULL AND (eligible.painting_status = ANY (ARRAY['assigned'::text, 'in_progress'::text])) THEN 'awaiting_painting'::text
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


CREATE OR REPLACE VIEW public.utmspace_checkout_room_progress_private WITH (security_invoker = true) AS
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
            public.checkout_room_is_nonrepair_source(r.id) AS no_defect,
            public.checkout_room_is_cleaning_only_source(r.id) OR (EXISTS ( SELECT 1
                   FROM public.checkout_defects cleaning
                  WHERE cleaning.checkout_room_id = r.id AND (r.reinspection_started_at IS NULL OR cleaning.created_at >= r.reinspection_started_at) AND cleaning.work_scope <> 'utmspace_reference'::text AND public.checkout_is_cleaning_only_defect(cleaning.description))) AS cleaning_only,
            d.defect_count,
            d.remaining_count,
            d.painting_only,
                CASE
                    WHEN p.in_progress THEN 'in_progress'::text
                    WHEN p.assigned THEN 'assigned'::text
                    WHEN p.completed THEN 'completed'::text
                    ELSE NULL::text
                END AS painting_status
           FROM public.checkout_rooms r
             JOIN public.blocks b ON b.id = r.block_id
             LEFT JOIN public.profiles m ON m.id = r.assigned_to
             LEFT JOIN public.profiles c ON c.id = r.cleaner_id
             CROSS JOIN LATERAL ( SELECT count(*) AS defect_count,
                    count(*) FILTER (WHERE checkout_defects.status = 'open'::checkout_defect_status) AS remaining_count,
                    COALESCE(bool_and(checkout_defects.description ~* '\mpaint(ing)?\M|\mmou?ld(y)?\M|\m(wall|ceiling)\M.*(stain|dirty|peel|damp|water[[:space:]]*mark|seepage)|(stain|dirty|peel|damp|water[[:space:]]*mark|seepage).*\m(wall|ceiling)\M'::text) FILTER (WHERE checkout_defects.status = 'open'::checkout_defect_status), false) AS painting_only
                   FROM public.checkout_defects
                  WHERE checkout_defects.checkout_room_id = r.id AND public.checkout_is_repair_defect(checkout_defects.description, checkout_defects.work_scope)
                    AND (r.reinspection_started_at IS NULL OR checkout_defects.created_at >= r.reinspection_started_at OR checkout_defects.status <> 'rectified')) d
             CROSS JOIN LATERAL ( SELECT bool_or(checkout_paint_tasks.status = 'in_progress'::text) AS in_progress,
                    bool_or(checkout_paint_tasks.status = 'assigned'::text) AS assigned,
                    bool_or(checkout_paint_tasks.status = 'completed'::text) AS completed
                   FROM public.checkout_paint_tasks
                  WHERE checkout_paint_tasks.checkout_room_id = r.id AND (r.reinspection_started_at IS NULL OR checkout_paint_tasks.created_at >= r.reinspection_started_at OR checkout_paint_tasks.status IN ('assigned','in_progress'))) p
          WHERE r.deleted_at IS NULL AND r.batch_archived_at IS NULL AND (b.code = ANY (ARRAY['A'::text, 'B'::text]))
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
            rooms.cleaner_id IS NULL AND COALESCE(rooms.painting_status <> ALL (ARRAY['assigned'::text, 'in_progress'::text]), true) AND (rooms.status = 'verification'::checkout_status AND rooms.remaining_count = 0 OR rooms.status = 'second_inspection'::checkout_status AND rooms.defect_count = 0 AND rooms.no_defect) AS can_assign_cleaner,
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
                    WHEN eligible.status = 'verification'::checkout_status AND eligible.cleaner_id IS NULL AND (eligible.painting_status = ANY (ARRAY['assigned'::text, 'in_progress'::text])) THEN 'awaiting_painting'::text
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


CREATE OR REPLACE FUNCTION public.checkout_status_report(p_date date, p_group text DEFAULT 'ALL'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with defect_counts as materialized (
 select cd.checkout_room_id,count(*) filter(where public.checkout_is_repair_defect(description,work_scope)) total,
 count(*) filter(where public.checkout_is_repair_defect(description,work_scope) and cd.status='open') remaining,
 count(*) filter(where work_scope<>'utmspace_reference' and public.checkout_is_cleaning_only_defect(description)) cleaning_total,
 count(*) filter(where work_scope='utmspace_reference') reference_total,
 max(rectified_at) filter(where cd.status='rectified' and public.checkout_is_repair_defect(description,work_scope)) repaired_at from public.checkout_defects cd join public.checkout_rooms round_room on round_room.id=cd.checkout_room_id
 where round_room.reinspection_started_at is null or cd.created_at>=round_room.reinspection_started_at
   or (public.checkout_is_repair_defect(description,work_scope) and cd.status<>'rectified')
 group by cd.checkout_room_id
), history as materialized (
 select ch.checkout_room_id,max(ch.created_at) filter(where action='rectification_completed') repaired_at,
 max(ch.created_at) filter(where action='cleaning_completed') cleaned_at from public.checkout_history ch
 join public.checkout_rooms round_room on round_room.id=ch.checkout_room_id
 where round_room.reinspection_started_at is null or ch.created_at>=round_room.reinspection_started_at group by ch.checkout_room_id
), rows as materialized (
 select r.id,r.reference_no,r.room_no,b.code block,r.status,r.assigned_to,r.cleaner_id,
 coalesce(m.full_name,'Unassigned') maintenance,coalesce(c.full_name,'Unassigned') cleaner,
 case when coalesce(d.total,0)=0 and public.checkout_room_is_nonrepair_source(r.id)
   and (coalesce(d.cleaning_total,0)>0 or public.checkout_room_is_cleaning_only_source(r.id) or coalesce(d.reference_total,0)>0) then 'Not required'
 when r.status='second_inspection' then 'Awaiting inspection' when coalesce(d.remaining,0)=0 then 'Completed'
 when exists(select 1 from public.material_requests mr where mr.checkout_room_id=r.id and mr.status in ('pending','approved')) then 'Pending Material' else 'In Progress' end maintenance_status,
 case when r.status in ('second_inspection','rectification') or (r.status='verification' and r.cleaner_id is null) then 'Not handed to cleaning' when r.status='cleaning' then 'In Progress' when h.cleaned_at is not null or r.status='ready_for_occupancy' then 'Completed' else 'Awaiting assignment' end cleaner_status,
 coalesce(h.repaired_at,d.repaired_at) repaired_at,case when r.status in ('second_inspection','rectification','cleaning') or (r.status='verification' and r.cleaner_id is null) then null when r.status='ready_for_occupancy' then coalesce(r.ready_at,h.cleaned_at) else h.cleaned_at end cleaned_at,
 case when coalesce(d.total,0)=0 then 100 else round((d.total-d.remaining)*100.0/d.total) end repair_percent,
 (r.ready_at at time zone 'Asia/Kuala_Lumpur')::date=p_date ready_today
 from public.checkout_rooms r join public.blocks b on b.id=r.block_id
 left join public.profiles m on m.id=r.assigned_to left join public.profiles c on c.id=r.cleaner_id
 left join defect_counts d on d.checkout_room_id=r.id left join history h on h.checkout_room_id=r.id
 where r.deleted_at is null and r.batch_archived_at is null and (r.created_at at time zone 'Asia/Kuala_Lumpur')::date<=p_date
 and (p_group='ALL' or (p_group='AB' and b.code in ('A','B')) or (p_group='CD' and b.code in ('C','D')))
), enriched as materialized (
 select *,maintenance_status='Completed' and (repaired_at at time zone 'Asia/Kuala_Lumpur')::date=p_date maintenance_today,
 cleaner_status='Completed' and (cleaned_at at time zone 'Asia/Kuala_Lumpur')::date=p_date cleaner_today from rows
)
select jsonb_build_object('date',p_date,'total',count(*),'ready',count(*) filter(where status='ready_for_occupancy'),
 'ready_today',count(*) filter(where ready_today),'maintenance_completed',count(*) filter(where maintenance_status='Completed'),
 'maintenance_today',count(*) filter(where maintenance_today),'pending_material',count(*) filter(where maintenance_status='Pending Material'),
 'cleaner_total',count(*) filter(where cleaner_status<>'Not handed to cleaning'),'cleaner_completed',count(*) filter(where cleaner_status='Completed'),'cleaner_today',count(*) filter(where cleaner_today),
 'cleaner_in_progress',count(*) filter(where cleaner_status='In Progress'),
 'rooms',coalesce(jsonb_agg(to_jsonb(enriched) order by block,room_no),'[]'::jsonb)) from enriched
$function$;


-- Preserve the viewer's bounded defect vocabulary and add only reviewed PM titles.
create or replace function public.utmspace_checkout_defect_title(p_description text)
returns text language plpgsql immutable security invoker set search_path=''
as $$
declare title text;
begin
 if p_description is null or length(p_description)>240 or p_description ~ '[[:cntrl:]]' then
   return 'Defect title withheld';
 end if;
 title:=btrim(regexp_replace(replace(p_description,chr(160),' '),'[[:space:]]+',' ','g'));
 -- Standard structured entries from the approved room defect picker.
 if title ~* '^(Room|Bathroom|Common Area) · (Door Handle|Door Closer|Door Lock / Key|Ceiling Fan|Air Conditioning|Lighting|Divan|Headboard|Mattress|Study Table|Utility Table|Bookshelf|Wardrobe|Chair|Curtain|Curtain Hook / Holder|Floor|Wall|Ceiling|Door Knob|Water Tap / Sink Tap|Shower Valve|Toilet Seat|Flexible Hose|Water Leakage) · (Loose|Broken|Missing|Rusty|Key Missing|Noisy|No Power|Shaking|Not Cool|Leaking|Remote Malfunction|Not Working|Bloated|Dirty|Water Mark|Vinyl Tiles Broken|Water Seepage|Mouldy|Near Window|Near Door|Near Bathroom|Moldy|Cannot Open|Slow Pressure)$'
 -- Simple asset/finding wording from imported inspection and operational register.
 -- This is a positive bounded vocabulary, not a PII blacklist.
 or title ~* '^(Bed|Bookshelf|Ceiling|Ceiling Fan|Chair|Curtain|Curtain Hook|Divan|Door|Door Handle|Door Knob|Door Lock|Door Closer|Fan|Floor|Floor Trap|Flexible Hose|Headboard|Light|Lighting|Mattress|Room|Shower|Shower Valve|Sink|Sink Tap|Study Light|Study Table|Table|Toilet|Toilet Seat|Utility Table|Wall|Wardrobe|Water Tap|WC|WC Cover|Window|Window Handle|Air Conditioning|Power Socket|Switch|Wiring|Water Leakage) (dirty|broken|cracked|loose|missing|rusty|noisy|slow|shaking|leaking|clogged|blocked|moldy|mouldy|stain|stained|damp|hole|water mark|water seepage|peeling|bloated|not working|not cool|no power|cannot open|slow pressure|remote malfunction|bad smell|musty smell|kotor|dirty and moldy|moldy and paint peeling|paint peeling|surface peeling|dusty|dirty and dusty|slightly dusty|dust and hair present|moldy with water present|moldy [(]both[)]|dirty with belongings left behind|moldy with belongings left behind|belongings left behind|clothes and rubbish left behind|hair present|cobwebs present|detached|hole present|untidy|minor damage|mold starting to appear|severely moldy|mold starting to appear at the back|low water pressure|exposed wire|cover chipped|difficult to close|different curtain fitted)[.!]?$'
 -- Existing reviewed wording exceptions and ordinary canonical findings.
 or title ~* '^(1 Chair missing|4 Feet Light Broken|ceiling leaing from lvl 3|Damp Wall|Cobwebs on ceiling|Ceiling Spider Net|Ceiling Cobwebs( Present)?|Siling Bersawang|Low Water Pressure|No Water Supply|Odour & Ventilation|Poor Ventilation|Skim Wall|Touch up Door Paint|Water Leakage Leaking|Water hose not in proper condition|Toilet running continuously|Study table light not working|Light outside toilet not working; switch controls toilet and outside lights|No Defects?)[.!]?$'
 -- Bounded quantities, only in recognized approved structured formats; no
 -- arbitrary numeric strings and no free-text remarks can cross the boundary.
 or title ~* '^(Divan|Mattress|Chair|Wardrobe|Bookshelf|Bed|Table) missing [(]Qty [1-9][0-9]?; expected [1-9][0-9]?, present [0-9][0-9]?[)]$'
 or title ~* '^(Divan|Mattress|Chair|Wardrobe|Bookshelf) · (KLGCR|UTMSPACE) · ((Broken|Missing) · Qty [1-9][0-9]?)(; (Broken|Missing) · Qty [1-9][0-9]?)*$'
 or title ~* '^(A/C|A/C: 2P: 1 HP / 4P: 2 HP|Fan|Room Light|Power Socket|1G Switch|2G Switch|A/C Switch|Toilet Switch|Study Table Light Switch|Toilet Basin|Two-way Tap|Bottle Trap|WC|Sink Tap|Flexible Hose|Downpipe|Room Ceiling|Room Wall|Bathroom Ceiling|Bathroom Wall|Ceiling|Wall|Window|Window Handle) · (Broken|Missing|Cannot Open / Close|Cannot Lock|Loose|Leaking|Moldy|Water Mark) · Qty [1-9][0-9]?$'
 -- Additional exact reviewed PM reinspection findings (16 Dec 2026).
 or title ~* '^(Wall still moldy|Toilet light not working|Floor wet / leaking|Ceiling wet)[.!]?$' then
   return title;
 end if;
 return 'Defect title withheld';
end;
$$;
revoke all on function public.utmspace_checkout_defect_title(text) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.utmspace_checkout_timeline(p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 target record;
 safe_room text;
 pending_material boolean;
 timeline jsonb;
 defects jsonb;
begin
 if public.is_utmspace_viewer() is not true then
   raise exception 'UTMSPACE viewer access required' using errcode='42501';
 end if;
 if p_reference is null or length(p_reference)<>18 or p_reference !~ '^KLGCR-COR-[0-9A-F]{8}$' then
   raise exception 'Invalid UTMSPACE check-out reference' using errcode='22023';
 end if;
 -- Fail closed on duplicate references even if the other record is out of scope.
 if (select count(*) from public.checkout_rooms where reference_no=p_reference)<>1 then
   return null;
 end if;
 select p.*,r.ready_at,r.created_by,r.reinspection_started_at,r.prior_ready_at
 into target
 from public.utmspace_checkout_room_progress_private p
 join public.checkout_rooms r on r.id=p.id
 join public.checkout_batches b on b.id=r.batch_id and b.state in ('active','closing')
 where p.reference_no=p_reference and p.block_code in ('A','B')
   and r.deleted_at is null and r.batch_archived_at is null;
 if not found then return null; end if;
 safe_room:=public.utmspace_room_number(target.block_code,target.room_no);
 if safe_room is null then return null; end if;

 -- Exact Pending Material rule used by checkout_status_report for today's
 -- progress-table override: a real open repair, eligible stage and open request.
 pending_material:=target.status<>'second_inspection' and target.remaining_count>0
   and target.created_at<(((now() at time zone 'Asia/Kuala_Lumpur')::date+1)::timestamp at time zone 'Asia/Kuala_Lumpur')
   and exists(select 1 from public.material_requests m where m.checkout_room_id=target.id and m.status in ('pending','approved'));

 -- Operational history stays the same as the approved timeline. Project only
 -- validated staff display names from event-specific records; never raw notes,
 -- arbitrary worker text, resident details, actor IDs, or transfer reasons.
 with history as materialized (
   select h.id,h.action,h.actor_id,h.notes,h.from_status,h.to_status,h.created_at,
     public.utmspace_timeline_staff_name(a.full_name,a.role::text) actor_name,
     case
       when h.action='bulk_assigned' and h.to_status='rectification' then 'maintenance_staff'
       when h.action='bulk_assigned' and h.to_status='cleaning' then 'cleaner'
       when h.action='task_transferred' then 'maintenance_staff'
       when h.action='cleaner_task_transferred' then 'cleaner'
       when h.action in ('maintenance_assigned','inspection_completed') and h.to_status='rectification' then 'maintenance_staff'
       when h.action='handed_to_housekeeping' and h.to_status='cleaning' then 'cleaner'
     end as assignee_role,
     case
       when h.action in ('maintenance_assigned','inspection_completed') and h.to_status='rectification'
         then 'New check-out room for rectification'
       when h.action='handed_to_housekeeping' and h.to_status='cleaning'
         then 'New check-out room for cleaning'
     end as assignment_notification_title
   from public.checkout_history h left join public.profiles a on a.id=h.actor_id
   where h.checkout_room_id=target.id
 ), with_names as (
   select h.*,coalesce(bulk.name,transfer.name,notified.name) as assigned_to_name,
     transfer.previous_name as previous_assignee_name,
     -- Painting completion audit text is generated by the existing completion
     -- RPC. Only the known team label or an exact staff profile may be shown.
     case when h.action='painting_completed' and h.notes='Painting completed by General Worker: GW'
       then 'GW'
       when h.action='painting_completed' then worker.name end as performed_by_name
   from history h
   -- The bulk assignment RPC stores an exact role + recipient UUID note.
   left join lateral (
     select public.utmspace_timeline_staff_name(p.full_name,p.role::text) name
     from public.profiles p
     where h.action='bulk_assigned' and p.role::text=h.assignee_role
       and h.notes=(case h.assignee_role when 'maintenance_staff' then 'maintenance' else 'cleaner' end)
         ||' assigned to '||p.id::text
   ) bulk on true
   -- Transfer RPCs write exact old/new display names then the user's reason.
   -- Match both names to the appropriate staff role and never return the reason.
   left join lateral (
     select case when count(*)=1 then max(public.utmspace_timeline_staff_name(dest.full_name,dest.role::text)) end as name,
       case when count(*)=1 then max(public.utmspace_timeline_staff_name(old.full_name,old.role::text)) end as previous_name
     from public.profiles old cross join public.profiles dest
     where h.action in ('task_transferred','cleaner_task_transferred') and old.role::text=h.assignee_role
       and dest.role::text=h.assignee_role and old.id<>dest.id
       and starts_with(h.notes,coalesce(old.full_name,old.id::text)||' → '||dest.full_name||'. Reason: ')
   ) transfer on true
   -- Single assignment actions do not store the recipient ID in their audit
   -- row. Their own structured bell entry stores that ID and is recorded by the
   -- same assignment workflow at the same instant. Require room identity,
   -- exact event title, expected role and a unique reciprocal <=1s match.
   -- Never fall back to today's room.assigned_to or room.cleaner_id.
   left join lateral (
     select case when count(distinct p.id)=1 then max(public.utmspace_timeline_staff_name(p.full_name,p.role::text)) end name
     from public.app_notifications n join public.profiles p on p.id=n.recipient_id
     where h.assignment_notification_title is not null and n.entity_id=target.id
       and n.type='checkout_assigned' and n.title=h.assignment_notification_title
       and p.role::text=h.assignee_role and abs(extract(epoch from n.created_at-h.created_at))<=1
       and not exists(select 1 from history other where other.id<>h.id
         and other.assignment_notification_title=h.assignment_notification_title
         and abs(extract(epoch from n.created_at-other.created_at))<=1)
   ) notified on true
   left join lateral (
     select case when count(*)=1 then max(public.utmspace_timeline_staff_name(p.full_name,p.role::text)) end name
     from public.profiles p
     where h.action='painting_completed' and p.role::text in ('maintenance_staff','cleaner','admin')
       and h.notes='Painting completed by General Worker: '||p.full_name
   ) worker on true
 ), mapped as (
   select case
     when action='ab_inspection_submitted' then 'Room inspection submitted'
     when action='inspection_completed' then 'Inspection completed'
     when action='utmspace_pdf_reinspection' and from_status='ready_for_occupancy' and to_status='second_inspection' then 'PM reinspection imported'
     when action='maintenance_assigned' or (action='bulk_assigned' and to_status='rectification') then 'Maintenance assigned'
     when action='task_transferred' then 'Maintenance reassigned'
     when action='rectification_progress' then 'Repair progress recorded'
     when action='rectification_completed' then 'Repair work completed'
     when action='maintenance_accepted_pending_cleaner' then 'Maintenance accepted for cleaning'
     when action='material_requested' then 'Materials requested'
     when action='painting_completed' and not exists(
       select 1 from public.checkout_paint_tasks paint where paint.checkout_room_id=target.id
       and paint.status='completed' and paint.completed_at is not null
       and abs(extract(epoch from paint.completed_at-with_names.created_at))<=1
     ) then 'Painting completed'
     when action='painting_defects_rectified' then 'Painting defects rectified'
     when action='handed_to_housekeeping' or (action='bulk_assigned' and to_status='cleaning') then 'Cleaner assigned'
     when action='cleaner_task_transferred' then 'Cleaner reassigned'
     when action='cleaner_defects_reported' then 'Additional defects reported by Cleaner'
     when action in ('cleaning_completed','super_admin_cleaning_completed') then 'Cleaning completed'
     when action='super_admin_cleaning_reopened' then 'Cleaning reopened'
     when action='premature_cleaner_handover_corrected' then 'Returned for verification'
     when action in ('assignment_reset_requested','cleaning_only_reclassified','confirmed_wording_and_cleaner_scope')
          and to_status='second_inspection' and from_status is distinct from to_status then 'Returned for inspection'
   end as label,created_at as at,actor_name,
     -- Inspection itself is distinct from the accompanying assignment event.
     case when action<>'inspection_completed' then assigned_to_name end assigned_to_name,
     previous_assignee_name,performed_by_name
   from with_names
 ), ready_history as (
   select id,created_at as at,actor_name from history
   where to_status='ready_for_occupancy' and from_status is distinct from to_status
     and action in ('cleaning_completed','super_admin_cleaning_completed','room_verified_ready')
 ), repairs as (
   select count(*) as total,count(*) filter(where status='rectified') as done,
     count(rectified_at) filter(where status='rectified') as dated,
     max(rectified_at) filter(where status='rectified') as completed_at
   from public.checkout_defects
   where checkout_room_id=target.id and public.checkout_is_repair_defect(description,work_scope)
     and (target.reinspection_started_at is null or created_at>=target.reinspection_started_at or status<>'rectified')
 ), events as (
   select 'Check-out record created'::text as label,target.created_at as at,
     coalesce(public.utmspace_timeline_staff_name(creator.full_name,creator.role::text),created.actor_name) as actor_name,
     null::text assigned_to_name,null::text previous_assignee_name,null::text performed_by_name
   from (select 1) singleton
   left join public.profiles creator on creator.id=target.created_by
   left join lateral (
     select case when count(*)=1 then max(h.actor_name) end actor_name from history h
     where h.action='record_created' and abs(extract(epoch from h.created_at-target.created_at))<=1
   ) created on true
   union all select label,at,actor_name,assigned_to_name,previous_assignee_name,performed_by_name
     from mapped where label is not null
   union all select 'Maintenance assigned',created_at,actor_name,assigned_to_name,null,null from with_names
     where action='inspection_completed' and to_status='rectification'
   union all
   -- Task creator is persisted. Worker name can be edited later and is not
   -- evidence of who was originally assigned, so do not infer a past recipient.
   select 'Painting assigned',p.created_at,
     public.utmspace_timeline_staff_name(a.full_name,a.role::text),null,null,null
   from public.checkout_paint_tasks p left join public.profiles a on a.id=p.created_by
   where p.checkout_room_id=target.id
   union all
   select 'Painting completed',p.completed_at,completed.actor_name,null,null,completed.performed_by_name
   from public.checkout_paint_tasks p
   left join lateral (
     select case when count(*)=1 then max(h.actor_name) end actor_name,
       case when count(*)=1 then max(h.performed_by_name) end performed_by_name
     from with_names h
     where h.action='painting_completed' and p.completed_at is not null
       and abs(extract(epoch from p.completed_at-h.created_at))<=1
       and not exists(select 1 from public.checkout_paint_tasks other
         where other.checkout_room_id=target.id and other.id<>p.id
           and other.status='completed' and other.completed_at is not null
           and abs(extract(epoch from other.completed_at-h.created_at))<=1)
   ) completed on true
   where p.checkout_room_id=target.id and p.status='completed'
     and (p.completed_at is not null or not exists(select 1 from history where action='painting_completed'))
   union all
   -- Existing real repair-date fallback. Attribute it only when every final
   -- timestamped repair agrees on its actual recorded rectified_by identity.
   select 'Repair work completed',case when dated=total then completed_at end,
     case when dated=total then repaired.actor_name end,null,null,null
   from repairs
   left join lateral (
     select case when count(*)>0 and count(*)=count(d.rectified_by)
       and count(distinct d.rectified_by)=1 then max(public.utmspace_timeline_staff_name(a.full_name,a.role::text)) end actor_name
     from public.checkout_defects d left join public.profiles a on a.id=d.rectified_by
     where d.checkout_room_id=target.id and public.checkout_is_repair_defect(d.description,d.work_scope)
       and d.status='rectified' and d.rectified_at=repairs.completed_at
   ) repaired on true
   where total>0 and done=total and not exists(
     select 1 from history where action='rectification_completed'
       and (completed_at is null or created_at>=completed_at)
   )
   union all
   select 'Ready for Occupancy',at,actor_name,null,null,null from ready_history
   where not (target.status='ready_for_occupancy' and target.ready_at is not null and abs(extract(epoch from target.ready_at-at))<=1)
   -- A previous Ready may originally have been proved only by the saved
   -- room.ready_at. Preserve that actual timestamp without inventing an actor,
   -- but do not duplicate the matching explicit Ready history event.
   union all select 'Ready for Occupancy',target.prior_ready_at,null,null,null,null
   where target.reinspection_started_at is not null and target.prior_ready_at is not null
     and not exists(select 1 from ready_history h where abs(extract(epoch from target.prior_ready_at-h.at))<=1)
   union all select 'Ready for Occupancy',target.ready_at,ready_actor.actor_name,null,null,null
   from (select 1) singleton
   left join lateral (
     select case when count(*)=1 then max(h.actor_name) end as actor_name
     from ready_history h where target.ready_at is not null
       and abs(extract(epoch from target.ready_at-h.at))<=1
   ) ready_actor on true
   where target.status='ready_for_occupancy'
     and (target.ready_at is not null or not exists(select 1 from ready_history))
 )
 select coalesce(jsonb_agg(jsonb_build_object('label',label,'at',at,
   'actor_name',actor_name,'assigned_to_name',assigned_to_name,
   'previous_assignee_name',previous_assignee_name,'performed_by_name',performed_by_name)
   order by at asc nulls last,label,actor_name nulls last,assigned_to_name nulls last,
     previous_assignee_name nulls last,performed_by_name nulls last),'[]'::jsonb)
 into timeline
 from (select distinct label,at,actor_name,assigned_to_name,previous_assignee_name,performed_by_name from events) unique_events;

 -- One output row for every saved register entry, including housekeeping and
 -- UTM SPACE reference findings. Painting classification uses the same repair
 -- pattern as the canonical painting completion and progress classifiers.
 -- Do not imply every painting-looking defect was repaired by the paint task.
 with register as (
   select d.id,d.created_at,d.status,d.rectified_at,
     (target.reinspection_started_at is null or d.created_at>=target.reinspection_started_at
       or (public.checkout_is_repair_defect(d.description,d.work_scope) and d.status<>'rectified')) as current_round,
     public.utmspace_checkout_defect_title(d.description) as description,
     case
       when d.work_scope='utmspace_reference' then 'utmspace_reference'
       when public.checkout_is_repair_defect(d.description,d.work_scope) then
         case when d.description ~* '\mpaint(ing)?\M|\mmou?ld(y)?\M|\m(wall|ceiling)\M.*(stain|dirty|peel|damp|water[[:space:]]*mark|seepage)|(stain|dirty|peel|damp|water[[:space:]]*mark|seepage).*\m(wall|ceiling)\M'
           then 'painting' else 'maintenance' end
       when d.work_scope='none' or btrim(d.description) ~* '^no defects?[.!]?$' then 'none'
       else 'housekeeping' end as work_scope
   from public.checkout_defects d where d.checkout_room_id=target.id
 )
 select coalesce(jsonb_agg(jsonb_build_object(
   'description',description,
   'work_scope',work_scope,
   'status',case
     when work_scope='utmspace_reference' then 'reference_only'
     when work_scope='none' then 'not_required'
     when status='rectified' or (work_scope='housekeeping' and (target.status='ready_for_occupancy'
       or (not current_round and target.prior_ready_at is not null and created_at<=target.prior_ready_at))) then 'completed'
     else 'pending' end,
   'completed_at',case when work_scope not in ('utmspace_reference','none') and status='rectified' then rectified_at end,
   'completion_basis',case
     when work_scope in ('utmspace_reference','none') then null
     when status='rectified' then 'defect_record'
     -- Match Admin's existing housekeeping Done presentation for Ready rooms.
     -- This is room-level cleaning, not an independently rectified item/date.
     when work_scope='housekeeping' and not current_round and target.prior_ready_at is not null and created_at<=target.prior_ready_at then 'prior_room_cleaning'
     when work_scope='housekeeping' and target.status='ready_for_occupancy' then 'room_cleaning'
     else null end
 ) || case when target.reinspection_started_at is not null then jsonb_build_object('current_round',current_round) else '{}'::jsonb end
 order by created_at,id),'[]'::jsonb) into defects from register;

 return jsonb_build_object(
   'reference',target.reference_no,'block',target.block_code,'room',safe_room,
   'current_status',case when pending_material then 'pending_material' else target.progress_status end,
   'repair_count',target.defect_count,'remaining_count',target.remaining_count,
   'maintenance_status',case
     when target.defect_count=0 then 'No repair defects recorded'
     when target.remaining_count=0 then 'Completed'
     when pending_material then 'Pending Material'
     when target.assigned_to is null then 'Awaiting assignment'
     when target.status='second_inspection' then 'Awaiting inspection'
     else 'In Progress' end,
   'cleaning_status',case
     when target.status='ready_for_occupancy' then 'Completed'
     when target.status='cleaning' then 'In Progress'
     when target.status='verification' and target.cleaner_id is not null
       and exists(select 1 from public.checkout_history where checkout_room_id=target.id and action='cleaning_completed'
         and (target.reinspection_started_at is null or created_at>=target.reinspection_started_at)) then 'Completed'
     when target.status='verification' and target.cleaner_id is not null then 'Awaiting verification'
     when target.can_assign_cleaner then 'Awaiting assignment'
     else 'Not handed to cleaning' end,
   'painting_status',target.painting_status,
   'ready',target.status='ready_for_occupancy',
   'ready_at',case when target.status='ready_for_occupancy' then target.ready_at end,
   'events',timeline,'defects',defects
 );
end;
$function$;

