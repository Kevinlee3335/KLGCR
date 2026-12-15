-- UTMSPACE timeline for one exact currently visible A/B check-out record.
-- No changes to workflow, data, role policies, notifications or business records.
-- Source status and repair counts come from the same private progress view.
create function public.utmspace_checkout_timeline(p_reference text)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
 target record;
 safe_room text;
 pending_material boolean;
 timeline jsonb;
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
 select p.*,r.ready_at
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

 -- Only selected structured operational events. Never return free-text history,
 -- original photo/source paths, private evidence, user UUIDs, or actor notes.
 -- Distinct completed tasks and prior reopen/assignment events remain visible.
 with history as materialized (
   select action,from_status,to_status,created_at
   from public.checkout_history where checkout_room_id=target.id
 ), mapped as (
   select case
     when action='ab_inspection_submitted' then 'Room inspection submitted'
     when action='inspection_completed' then 'Inspection completed'
     when action='maintenance_assigned' or (action='bulk_assigned' and to_status='rectification') then 'Maintenance assigned'
     when action='task_transferred' then 'Maintenance reassigned'
     when action='rectification_progress' then 'Repair progress recorded'
     when action='rectification_completed' then 'Repair work completed'
     when action='maintenance_accepted_pending_cleaner' then 'Maintenance accepted for cleaning'
     when action='material_requested' then 'Materials requested'
     when action='painting_completed' and not exists(
       select 1 from public.checkout_paint_tasks paint where paint.checkout_room_id=target.id
       and paint.status='completed' and paint.completed_at is not null
       and abs(extract(epoch from paint.completed_at-history.created_at))<=1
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
   end as label,created_at as at
   from history
 ), ready_history as (
   select created_at as at from history
   where to_status='ready_for_occupancy' and from_status is distinct from to_status
     and action in ('cleaning_completed','super_admin_cleaning_completed','room_verified_ready')
 ), repairs as (
   select count(*) as total,count(*) filter(where status='rectified') as done,
     count(rectified_at) filter(where status='rectified') as dated,
     max(rectified_at) filter(where status='rectified') as completed_at
   from public.checkout_defects
   where checkout_room_id=target.id and public.checkout_is_repair_defect(description,work_scope)
 ), events as (
   select 'Check-out record created'::text as label,target.created_at as at
   union all select label,at from mapped where label is not null
   union all select 'Maintenance assigned',created_at from history
   where action='inspection_completed' and to_status='rectification'
   union all
   select 'Painting assigned',p.created_at from public.checkout_paint_tasks p where p.checkout_room_id=target.id
   union all
   select 'Painting completed',p.completed_at from public.checkout_paint_tasks p
   where p.checkout_room_id=target.id and p.status='completed'
     and (p.completed_at is not null or not exists(select 1 from history where action='painting_completed'))
   union all
   -- If all actual repair timestamps exist but no completion history survived,
   -- use the last actual recorded repair date; never derive this from Ready.
   select 'Repair work completed',case when dated=total then completed_at end
   from repairs
   where total>0 and done=total and not exists(
     select 1 from history where action='rectification_completed'
       and (completed_at is null or created_at>=completed_at)
   )
   union all
   -- Historical readiness transitions (including those later reopened).
   -- For today's current readiness, prefer the exact stored ready_at timestamp
   -- instead of showing a duplicate audit row from the same final transition.
   select 'Ready for Occupancy',at from ready_history
   where not (target.status='ready_for_occupancy' and target.ready_at is not null and abs(extract(epoch from target.ready_at-at))<=1)
   union all select 'Ready for Occupancy',target.ready_at
   where target.status='ready_for_occupancy'
     and (target.ready_at is not null or not exists(select 1 from ready_history))
 )
 select coalesce(jsonb_agg(jsonb_build_object('label',label,'at',at) order by at asc nulls last,label),'[]'::jsonb)
 into timeline
 from (select distinct label,at from events) unique_events;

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
       and exists(select 1 from public.checkout_history where checkout_room_id=target.id and action='cleaning_completed') then 'Completed'
     when target.status='verification' and target.cleaner_id is not null then 'Awaiting verification'
     when target.can_assign_cleaner then 'Awaiting assignment'
     else 'Not handed to cleaning' end,
   'painting_status',target.painting_status,
   'ready',target.status='ready_for_occupancy',
   'ready_at',case when target.status='ready_for_occupancy' then target.ready_at end,
   'events',timeline
 );
end;
$$;
revoke all on function public.utmspace_checkout_timeline(text) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_checkout_timeline(text) to authenticated;
