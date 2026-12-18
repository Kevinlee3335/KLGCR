-- KLGCR: 18 Dec 2026 (MYT) every genuine completion date, including single-report rooms.
-- Append a read-only nullable timestamp without changing existing report history,
-- room records, progress calculations, grants, owners or access boundaries.
-- A genuine Ready transition in the latest report round is required; a current
-- occupancy exception, unknown transition, stale Ready date or pending work cannot
-- assert physical completion. Prior round dates remain in reinspection_reports.
-- Existing checkout_history_report_round_dates_idx covers these lookups.
CREATE OR REPLACE VIEW public.checkout_room_progress WITH (security_invoker = true) AS
 WITH rooms AS (
         SELECT r.id,
            r.reference_no,
            r.room_no,
            r.status,
            r.assigned_to,
            r.cleaner_id,
            r.created_at,
            r.occupancy_exception,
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
                    count(*) FILTER (WHERE checkout_defects.status = 'open'::public.checkout_defect_status) AS remaining_count,
                    COALESCE(bool_and(checkout_defects.description ~* '\mpaint(ing)?\M|\mmou?ld(y)?\M|\m(wall|ceiling)\M.*(stain|dirty|peel|damp|water[[:space:]]*mark|seepage)|(stain|dirty|peel|damp|water[[:space:]]*mark|seepage).*\m(wall|ceiling)\M'::text) FILTER (WHERE checkout_defects.status = 'open'::public.checkout_defect_status), false) AS painting_only
                   FROM public.checkout_defects
                  WHERE checkout_defects.checkout_room_id = r.id AND public.checkout_is_repair_defect(checkout_defects.description, checkout_defects.work_scope) AND (r.reinspection_started_at IS NULL OR checkout_defects.created_at >= r.reinspection_started_at OR checkout_defects.status <> 'rectified'::public.checkout_defect_status)) d
             CROSS JOIN LATERAL ( SELECT bool_or(checkout_paint_tasks.status = 'in_progress'::text) AS in_progress,
                    bool_or(checkout_paint_tasks.status = 'assigned'::text) AS assigned,
                    bool_or(checkout_paint_tasks.status = 'completed'::text) AS completed
                   FROM public.checkout_paint_tasks
                  WHERE checkout_paint_tasks.checkout_room_id = r.id AND (r.reinspection_started_at IS NULL OR checkout_paint_tasks.created_at >= r.reinspection_started_at OR (checkout_paint_tasks.status = ANY (ARRAY['assigned'::text, 'in_progress'::text])))) p
          WHERE r.deleted_at IS NULL AND r.batch_archived_at IS NULL AND ( SELECT public.is_management() AS is_management)
        ), eligible AS (
         SELECT rooms.id,
            rooms.reference_no,
            rooms.room_no,
            rooms.status,
            rooms.assigned_to,
            rooms.cleaner_id,
            rooms.created_at,
            rooms.occupancy_exception,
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
            rooms.cleaner_id IS NULL AND COALESCE(rooms.painting_status <> ALL (ARRAY['assigned'::text, 'in_progress'::text]), true) AND (rooms.status = 'verification'::public.checkout_status AND rooms.remaining_count = 0 OR rooms.status = 'second_inspection'::public.checkout_status AND rooms.defect_count = 0 AND rooms.no_defect) AS can_assign_cleaner,
            rooms.status = 'second_inspection'::public.checkout_status AND rooms.assigned_to IS NULL AND rooms.defect_count > 0 AS can_assign_maintenance
           FROM rooms
        ), classified AS (
         SELECT eligible.id,
            eligible.reference_no,
            eligible.room_no,
            eligible.status,
            eligible.assigned_to,
            eligible.cleaner_id,
            eligible.created_at,
            eligible.occupancy_exception,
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
                    WHEN eligible.status = 'ready_for_occupancy'::public.checkout_status THEN 'ready_for_occupancy'::text
                    WHEN eligible.status = 'cleaning'::public.checkout_status THEN 'cleaning'::text
                    WHEN eligible.can_assign_cleaner AND eligible.defect_count = 0 AND eligible.cleaning_only THEN 'cleaning_only_cleaner'::text
                    WHEN eligible.can_assign_cleaner AND eligible.defect_count = 0 THEN 'no_defect_cleaner'::text
                    WHEN eligible.can_assign_cleaner THEN 'repair_complete_cleaner'::text
                    WHEN eligible.status = 'verification'::public.checkout_status AND eligible.cleaner_id IS NULL AND (eligible.painting_status = ANY (ARRAY['assigned'::text, 'in_progress'::text])) THEN 'awaiting_painting'::text
                    WHEN eligible.status = 'rectification'::public.checkout_status THEN 'rectification'::text
                    WHEN eligible.can_assign_maintenance AND eligible.painting_only THEN 'painting_only'::text
                    WHEN eligible.status = 'second_inspection'::public.checkout_status AND eligible.defect_count > 0 THEN 'awaiting_maintenance'::text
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
    array_position(ARRAY['painting_only'::text, 'awaiting_maintenance'::text, 'rectification'::text, 'awaiting_painting'::text, 'no_defect_cleaner'::text, 'cleaning_only_cleaner'::text, 'repair_complete_cleaner'::text, 'cleaning'::text, 'verification'::text, 'second_inspection'::text, 'ready_for_occupancy'::text], progress_status) AS status_rank,
    occupancy_exception,
    COALESCE((
        SELECT jsonb_agg(
            jsonb_build_object('report_at', report.created_at, 'previous_ready_at',
                CASE WHEN previous_ready.action IN ('cleaning_completed',
                    'super_admin_cleaning_completed', 'room_verified_ready')
                    THEN previous_ready.created_at
                    ELSE NULL::timestamptz END)
            ORDER BY report.created_at, report.id)
        FROM (
            SELECT h.id, h.created_at,
                   lag(h.id) OVER report_order AS previous_report_id,
                   lag(h.created_at) OVER report_order AS previous_report_at
            FROM public.checkout_history h
            WHERE h.checkout_room_id = classified.id
              AND h.created_at >= classified.created_at
              AND h.action = 'utmspace_pdf_reinspection'
              AND h.from_status = 'ready_for_occupancy'
              AND h.to_status = 'second_inspection'
            WINDOW report_order AS (ORDER BY h.created_at, h.id)
        ) report
        LEFT JOIN LATERAL (
            SELECT h.action, h.created_at
            FROM public.checkout_history h
            WHERE h.checkout_room_id = classified.id
              AND h.created_at >= classified.created_at
              AND h.to_status = 'ready_for_occupancy'
              AND h.from_status IS DISTINCT FROM h.to_status
              AND (h.created_at, h.id) < (report.created_at, report.id)
              AND (report.previous_report_at IS NULL
                   OR (h.created_at, h.id) > (report.previous_report_at, report.previous_report_id))
            ORDER BY h.created_at DESC, h.id DESC
            LIMIT 1
        ) previous_ready ON true
    ), '[]'::jsonb) AS reinspection_reports,
    CASE WHEN classified.status = 'ready_for_occupancy'::public.checkout_status AND classified.occupancy_exception IS NULL THEN (
        SELECT CASE WHEN ready.action IN ('cleaning_completed', 'super_admin_cleaning_completed', 'room_verified_ready')
                    THEN ready.created_at ELSE NULL::timestamptz END
        FROM public.checkout_history ready
        WHERE ready.checkout_room_id = classified.id
          AND ready.created_at >= classified.created_at
          AND ready.to_status = 'ready_for_occupancy'
          AND ready.from_status IS DISTINCT FROM ready.to_status
          AND NOT EXISTS (
              SELECT 1 FROM public.checkout_history later_report
              WHERE later_report.checkout_room_id = classified.id
                AND later_report.created_at >= classified.created_at
                AND later_report.action = 'utmspace_pdf_reinspection'
                AND later_report.from_status = 'ready_for_occupancy'
                AND later_report.to_status = 'second_inspection'
                AND (later_report.created_at, later_report.id) > (ready.created_at, ready.id)
          )
        ORDER BY ready.created_at DESC, ready.id DESC
        LIMIT 1
    ) ELSE NULL::timestamptz END AS current_round_completed_at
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
            r.occupancy_exception,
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
                    count(*) FILTER (WHERE checkout_defects.status = 'open'::public.checkout_defect_status) AS remaining_count,
                    COALESCE(bool_and(checkout_defects.description ~* '\mpaint(ing)?\M|\mmou?ld(y)?\M|\m(wall|ceiling)\M.*(stain|dirty|peel|damp|water[[:space:]]*mark|seepage)|(stain|dirty|peel|damp|water[[:space:]]*mark|seepage).*\m(wall|ceiling)\M'::text) FILTER (WHERE checkout_defects.status = 'open'::public.checkout_defect_status), false) AS painting_only
                   FROM public.checkout_defects
                  WHERE checkout_defects.checkout_room_id = r.id AND public.checkout_is_repair_defect(checkout_defects.description, checkout_defects.work_scope) AND (r.reinspection_started_at IS NULL OR checkout_defects.created_at >= r.reinspection_started_at OR checkout_defects.status <> 'rectified'::public.checkout_defect_status)) d
             CROSS JOIN LATERAL ( SELECT bool_or(checkout_paint_tasks.status = 'in_progress'::text) AS in_progress,
                    bool_or(checkout_paint_tasks.status = 'assigned'::text) AS assigned,
                    bool_or(checkout_paint_tasks.status = 'completed'::text) AS completed
                   FROM public.checkout_paint_tasks
                  WHERE checkout_paint_tasks.checkout_room_id = r.id AND (r.reinspection_started_at IS NULL OR checkout_paint_tasks.created_at >= r.reinspection_started_at OR (checkout_paint_tasks.status = ANY (ARRAY['assigned'::text, 'in_progress'::text])))) p
          WHERE r.deleted_at IS NULL AND r.batch_archived_at IS NULL AND (b.code = ANY (ARRAY['A'::text, 'B'::text]))
        ), eligible AS (
         SELECT rooms.id,
            rooms.reference_no,
            rooms.room_no,
            rooms.status,
            rooms.assigned_to,
            rooms.cleaner_id,
            rooms.created_at,
            rooms.occupancy_exception,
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
            rooms.cleaner_id IS NULL AND COALESCE(rooms.painting_status <> ALL (ARRAY['assigned'::text, 'in_progress'::text]), true) AND (rooms.status = 'verification'::public.checkout_status AND rooms.remaining_count = 0 OR rooms.status = 'second_inspection'::public.checkout_status AND rooms.defect_count = 0 AND rooms.no_defect) AS can_assign_cleaner,
            rooms.status = 'second_inspection'::public.checkout_status AND rooms.assigned_to IS NULL AND rooms.defect_count > 0 AS can_assign_maintenance
           FROM rooms
        ), classified AS (
         SELECT eligible.id,
            eligible.reference_no,
            eligible.room_no,
            eligible.status,
            eligible.assigned_to,
            eligible.cleaner_id,
            eligible.created_at,
            eligible.occupancy_exception,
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
                    WHEN eligible.status = 'ready_for_occupancy'::public.checkout_status THEN 'ready_for_occupancy'::text
                    WHEN eligible.status = 'cleaning'::public.checkout_status THEN 'cleaning'::text
                    WHEN eligible.can_assign_cleaner AND eligible.defect_count = 0 AND eligible.cleaning_only THEN 'cleaning_only_cleaner'::text
                    WHEN eligible.can_assign_cleaner AND eligible.defect_count = 0 THEN 'no_defect_cleaner'::text
                    WHEN eligible.can_assign_cleaner THEN 'repair_complete_cleaner'::text
                    WHEN eligible.status = 'verification'::public.checkout_status AND eligible.cleaner_id IS NULL AND (eligible.painting_status = ANY (ARRAY['assigned'::text, 'in_progress'::text])) THEN 'awaiting_painting'::text
                    WHEN eligible.status = 'rectification'::public.checkout_status THEN 'rectification'::text
                    WHEN eligible.can_assign_maintenance AND eligible.painting_only THEN 'painting_only'::text
                    WHEN eligible.status = 'second_inspection'::public.checkout_status AND eligible.defect_count > 0 THEN 'awaiting_maintenance'::text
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
    array_position(ARRAY['painting_only'::text, 'awaiting_maintenance'::text, 'rectification'::text, 'awaiting_painting'::text, 'no_defect_cleaner'::text, 'cleaning_only_cleaner'::text, 'repair_complete_cleaner'::text, 'cleaning'::text, 'verification'::text, 'second_inspection'::text, 'ready_for_occupancy'::text], progress_status) AS status_rank,
    occupancy_exception,
    COALESCE((
        SELECT jsonb_agg(
            jsonb_build_object('report_at', report.created_at, 'previous_ready_at',
                CASE WHEN previous_ready.action IN ('cleaning_completed',
                    'super_admin_cleaning_completed', 'room_verified_ready')
                    THEN previous_ready.created_at
                    ELSE NULL::timestamptz END)
            ORDER BY report.created_at, report.id)
        FROM (
            SELECT h.id, h.created_at,
                   lag(h.id) OVER report_order AS previous_report_id,
                   lag(h.created_at) OVER report_order AS previous_report_at
            FROM public.checkout_history h
            WHERE h.checkout_room_id = classified.id
              AND h.created_at >= classified.created_at
              AND h.action = 'utmspace_pdf_reinspection'
              AND h.from_status = 'ready_for_occupancy'
              AND h.to_status = 'second_inspection'
            WINDOW report_order AS (ORDER BY h.created_at, h.id)
        ) report
        LEFT JOIN LATERAL (
            SELECT h.action, h.created_at
            FROM public.checkout_history h
            WHERE h.checkout_room_id = classified.id
              AND h.created_at >= classified.created_at
              AND h.to_status = 'ready_for_occupancy'
              AND h.from_status IS DISTINCT FROM h.to_status
              AND (h.created_at, h.id) < (report.created_at, report.id)
              AND (report.previous_report_at IS NULL
                   OR (h.created_at, h.id) > (report.previous_report_at, report.previous_report_id))
            ORDER BY h.created_at DESC, h.id DESC
            LIMIT 1
        ) previous_ready ON true
    ), '[]'::jsonb) AS reinspection_reports,
    CASE WHEN classified.status = 'ready_for_occupancy'::public.checkout_status AND classified.occupancy_exception IS NULL THEN (
        SELECT CASE WHEN ready.action IN ('cleaning_completed', 'super_admin_cleaning_completed', 'room_verified_ready')
                    THEN ready.created_at ELSE NULL::timestamptz END
        FROM public.checkout_history ready
        WHERE ready.checkout_room_id = classified.id
          AND ready.created_at >= classified.created_at
          AND ready.to_status = 'ready_for_occupancy'
          AND ready.from_status IS DISTINCT FROM ready.to_status
          AND NOT EXISTS (
              SELECT 1 FROM public.checkout_history later_report
              WHERE later_report.checkout_room_id = classified.id
                AND later_report.created_at >= classified.created_at
                AND later_report.action = 'utmspace_pdf_reinspection'
                AND later_report.from_status = 'ready_for_occupancy'
                AND later_report.to_status = 'second_inspection'
                AND (later_report.created_at, later_report.id) > (ready.created_at, ready.id)
          )
        ORDER BY ready.created_at DESC, ready.id DESC
        LIMIT 1
    ) ELSE NULL::timestamptz END AS current_round_completed_at
   FROM classified;

CREATE OR REPLACE FUNCTION public.utmspace_checkout_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  ) || case when row_data->>'occupancy_exception' is not null then jsonb_build_object('occupancy_exception',row_data->>'occupancy_exception') else '{}'::jsonb end
    order by row_data->>'block',row_data->>'room_no',row_data->>'reference_no'),'[]'::jsonb)
 into report_rooms
 from jsonb_array_elements(status_report->'rooms') as rows(row_data)
 where row_data->>'block' in ('A','B');

 select coalesce(jsonb_agg(jsonb_build_object(
   'reference_no', p.reference_no,
   'room_no', p.room_no,
   'status', p.status,
   'created_at', p.created_at,
   'reinspection_reports', p.reinspection_reports,
   'current_round_completed_at', p.current_round_completed_at,
   'block_code', p.block_code,
   'maintenance_name', p.maintenance_name,
   'cleaner_name', p.cleaner_name,
   'defect_count', p.defect_count,
   'remaining_count', p.remaining_count,
   'painting_status', p.painting_status,
   'progress_status', p.progress_status,
   'can_assign_cleaner', p.can_assign_cleaner
 ) || case when p.occupancy_exception is not null then jsonb_build_object('occupancy_exception',p.occupancy_exception) else '{}'::jsonb end
   order by p.block_code,p.sort_room_prefix,p.sort_room_number,p.reference_no,p.id),'[]'::jsonb),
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
 ) || case when status_report ? 'cleaner_not_performed' then jsonb_build_object('cleaner_not_performed',status_report->'cleaner_not_performed') else '{}'::jsonb end,'progress',progress);
end;
$function$;
