-- Read-only UTMSPACE current-batch projection for A/B. Keep source room rows,
-- management view, existing permissions and workflow untouched.
-- The private view derives the exact progress classification from the approved
-- checkout_room_progress (20261201163000) with only its scope predicate changed.
-- Do not grant the raw view to viewers. Future changes to the canonical progress
-- classifier must also update this projection, with a matching parity test.
create view public.utmspace_checkout_room_progress_private with (security_invoker=true) as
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
          WHERE r.deleted_at IS NULL AND r.batch_archived_at IS NULL AND b.code IN ('A','B')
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
revoke all on public.utmspace_checkout_room_progress_private from public,anon,authenticated,service_role;

-- The canonical status report already accepts AB explicitly. The function is
-- invoked by the definer (not by granting unrestricted source-table access).
-- Role, active/deleted status and AB scope are checked before any data leaves.
create function public.utmspace_checkout_snapshot()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
 day_myt date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
 status_report jsonb;
 progress jsonb;
 report_rooms jsonb;
 ready_total bigint;
begin
 if not public.is_utmspace_viewer() then
   raise exception 'UTMSPACE viewer access required' using errcode = '42501';
 end if;

 status_report := public.checkout_status_report(day_myt,'AB');
 -- No raw UUIDs, source notes, resident details, private evidence, or write paths.
 -- Reference numbers are already shown in the approved Check-out Progress Table.
 select coalesce(jsonb_agg(jsonb_build_object(
   'id', row_data->>'reference_no',
   'reference_no', row_data->>'reference_no',
   'room_no', row_data->>'room_no',
   'block', row_data->>'block',
   'status', row_data->>'status',
   'maintenance', row_data->>'maintenance',
   'assigned_to', case when row_data->>'assigned_to' is not null then row_data->>'maintenance' end,
   'cleaner', row_data->>'cleaner',
   'cleaner_id', case when row_data->>'cleaner_id' is not null then row_data->>'cleaner' end,
   'maintenance_status', row_data->>'maintenance_status',
   'cleaner_status', row_data->>'cleaner_status',
   'repair_percent', row_data->'repair_percent',
   'maintenance_today', row_data->'maintenance_today',
   'cleaner_today', row_data->'cleaner_today'
  ) order by row_data->>'block',row_data->>'room_no',row_data->>'reference_no'),'[]'::jsonb)
 into report_rooms
 from jsonb_array_elements(status_report->'rooms') as rows(row_data)
 where row_data->>'block' in ('A','B');

 select coalesce(jsonb_agg(jsonb_build_object(
   'reference_no', p.reference_no,
   'room_no', p.room_no,
   'status', p.status,
   'created_at', p.created_at,
   'block_code', p.block_code,
   'maintenance_name', p.maintenance_name,
   'cleaner_name', p.cleaner_name,
   'defect_count', p.defect_count,
   'remaining_count', p.remaining_count,
   'painting_status', p.painting_status,
   'progress_status', p.progress_status,
   'can_assign_cleaner', p.can_assign_cleaner
 ) order by p.block_code,p.sort_room_prefix,p.sort_room_number,p.reference_no,p.id),'[]'::jsonb),
 count(*) filter (where p.status='ready_for_occupancy')
 into progress,ready_total
 from public.utmspace_checkout_room_progress_private p
 where p.block_code in ('A','B');

 return jsonb_build_object('report',jsonb_build_object(
   'date',day_myt,
   'total',status_report->'total',
   'ready',ready_total,
   'ready_today',status_report->'ready_today',
   'maintenance_completed',status_report->'maintenance_completed',
   'maintenance_today',status_report->'maintenance_today',
   'pending_material',status_report->'pending_material',
   'cleaner_completed',status_report->'cleaner_completed',
   'cleaner_today',status_report->'cleaner_today',
   'cleaner_in_progress',status_report->'cleaner_in_progress',
   'rooms',report_rooms
 ),'progress',progress);
end;
$$;
revoke all on function public.utmspace_checkout_snapshot() from public,anon,authenticated,service_role;
grant execute on function public.utmspace_checkout_snapshot() to authenticated;
