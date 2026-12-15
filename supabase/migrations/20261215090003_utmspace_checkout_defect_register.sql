-- Add the current room's defect register to the existing UTMSPACE read-only timeline.
-- No base table reads are granted to viewers. No workflow, source or audit rows change.
-- Only approved operational wording is projected; editable PDF titles, metadata,
-- notes and identifiers are deliberately never returned. Unknown/private wording
-- keeps its register row and real status with an explicit withheld-title label.
create function public.utmspace_checkout_defect_title(p_description text)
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
 or title ~* '^(A/C|A/C: 2P: 1 HP / 4P: 2 HP|Fan|Room Light|Power Socket|1G Switch|2G Switch|A/C Switch|Toilet Switch|Study Table Light Switch|Toilet Basin|Two-way Tap|Bottle Trap|WC|Sink Tap|Flexible Hose|Downpipe|Room Ceiling|Room Wall|Bathroom Ceiling|Bathroom Wall|Ceiling|Wall|Window|Window Handle) · (Broken|Missing|Cannot Open / Close|Cannot Lock|Loose|Leaking|Moldy|Water Mark) · Qty [1-9][0-9]?$' then
   return title;
 end if;
 return 'Defect title withheld';
end;
$$;
revoke all on function public.utmspace_checkout_defect_title(text) from public,anon,authenticated,service_role;

-- Preserve the approved timeline RPC's identity and authorization. Existing
-- PostgREST request allowlist and clients remain compatible with the new key.
create or replace function public.utmspace_checkout_timeline(p_reference text)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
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

 -- One output row for every saved register entry, including housekeeping and
 -- UTM SPACE reference findings. Painting classification uses the same repair
 -- pattern as the canonical painting completion and progress classifiers.
 -- Do not imply every painting-looking defect was repaired by the paint task.
 with register as (
   select d.id,d.created_at,d.status,d.rectified_at,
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
     when status='rectified' or (work_scope='housekeeping' and target.status='ready_for_occupancy') then 'completed'
     else 'pending' end,
   'completed_at',case when work_scope not in ('utmspace_reference','none') and status='rectified' then rectified_at end,
   'completion_basis',case
     when work_scope in ('utmspace_reference','none') then null
     when status='rectified' then 'defect_record'
     -- Match Admin's existing housekeeping Done presentation for Ready rooms.
     -- This is room-level cleaning, not an independently rectified item/date.
     when work_scope='housekeeping' and target.status='ready_for_occupancy' then 'room_cleaning'
     else null end
 ) order by created_at,id),'[]'::jsonb) into defects from register;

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
   'events',timeline,'defects',defects
 );
end;
$$;
revoke all on function public.utmspace_checkout_timeline(text) from public,anon,authenticated,service_role;
grant execute on function public.utmspace_checkout_timeline(text) to authenticated;
