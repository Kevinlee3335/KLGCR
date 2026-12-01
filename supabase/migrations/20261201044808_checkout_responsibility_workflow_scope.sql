-- UTM SPACE-owned furniture repairs stay in the source register but are outside
-- KLG maintenance work. Keep the legacy one-argument classifier unchanged.
create or replace function public.checkout_is_repair_defect(p_description text,p_work_scope text)
returns boolean language sql immutable security invoker set search_path='' as $$
 select case when p_work_scope in ('housekeeping','utmspace_reference','none') then false
   else public.checkout_is_repair_defect(p_description) end
$$;

-- Match the shared note projection: trim, collapse whitespace (including PDF
-- nonbreaking spaces), and strip a single list prefix without changing storage.
create or replace function public.checkout_work_note_description(p_description text)
returns text language sql immutable security invoker set search_path='' as $$
 select regexp_replace(btrim(regexp_replace(replace(coalesce(p_description,''),chr(160),' '),
   '[[:space:]]+',' ','g')),'^(?:[-•] *|[0-9]+[.)] *)','','')
$$;

-- Project only exact reference-only source lines. An operational duplicate or
-- unmatched line stays visible and continues to block automatic cleaner routing.
create or replace function public.checkout_room_operational_notes(p_room uuid)
returns text language sql stable security invoker set search_path='' as $$
 with findings as (
  select work_scope,lower(public.checkout_work_note_description(description)) note_key
  from public.checkout_defects where checkout_room_id=p_room
 ), lines as (
  select line,ordinality,lower(public.checkout_work_note_description(line)) note_key
  from public.checkout_rooms r cross join lateral
    regexp_split_to_table(coalesce(r.utmspace_defects,''),E'[\\r\\n]+') with ordinality as source(line,ordinality)
  where r.id=p_room
 )
 select nullif(btrim(string_agg(line,E'\n' order by ordinality)),'') from lines l
 where not exists(select 1 from findings d where d.work_scope='utmspace_reference' and d.note_key=l.note_key)
   or exists(select 1 from findings d where d.work_scope is distinct from 'utmspace_reference' and d.note_key=l.note_key)
$$;

create or replace function public.checkout_room_is_nonrepair_source(p_room uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 with room_source as (
  select r.utmspace_defects original_notes,public.checkout_room_operational_notes(r.id) operational
  from public.checkout_rooms r where r.id=p_room
 ), lines as (
  select public.checkout_work_note_description(line) description
  from room_source cross join lateral regexp_split_to_table(coalesce(operational,''),E'[\r\n]+') as source(line)
  where line !~ '^[[:space:]]*$'
 )
 select coalesce((select coalesce(original_notes,'') !~ '^[[:space:]]*$'
   and not exists(select 1 from lines where public.checkout_is_repair_defect(description))
   from room_source),false)
$$;

create or replace function public.checkout_room_is_cleaning_only_source(p_room uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 with lines as (
  select public.checkout_work_note_description(line) description
  from regexp_split_to_table(coalesce(public.checkout_room_operational_notes(p_room),''),E'[\r\n]+') as source(line)
  where line !~ '^[[:space:]]*$'
 )
 select count(*)>0 and coalesce(bool_and(not public.checkout_is_repair_defect(description)),false)
  and coalesce(bool_or(public.checkout_is_cleaning_only_defect(description)),false) from lines
$$;

revoke all on function public.checkout_work_note_description(text),public.checkout_is_repair_defect(text,text),
 public.checkout_room_operational_notes(uuid),public.checkout_room_is_nonrepair_source(uuid),
 public.checkout_room_is_cleaning_only_source(uuid) from public,anon;
grant execute on function public.checkout_work_note_description(text),public.checkout_is_repair_defect(text,text),
 public.checkout_room_operational_notes(uuid),public.checkout_room_is_nonrepair_source(uuid),
 public.checkout_room_is_cleaning_only_source(uuid) to authenticated;


-- Preserve existing authorization, audit, locking and painting/material guards.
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
    where r.deleted_at is null and r.cleaner_id is null
      and ((r.status='verification' and not exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_repair_defect(d.description,d.work_scope) and d.status<>'rectified'))
       or (r.status='second_inspection' and public.checkout_room_is_nonrepair_source(r.id) and not exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_repair_defect(d.description,d.work_scope))))), '[]'::jsonb),
  'cleaners',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name) order by p.full_name) from public.profiles p where p.role='cleaner' and p.is_active and p.deleted_at is null),'[]'::jsonb));
end $function$;


-- Preserve existing authorization, audit, locking and painting/material guards.
CREATE OR REPLACE FUNCTION public.checkout_status_report(p_date date, p_group text DEFAULT 'ALL'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with defect_counts as (
 select checkout_room_id,count(*) filter(where public.checkout_is_repair_defect(description,work_scope)) total,
 count(*) filter(where public.checkout_is_repair_defect(description,work_scope) and status='open') remaining,
 count(*) filter(where work_scope<>'utmspace_reference' and public.checkout_is_cleaning_only_defect(description)) cleaning_total,
 count(*) filter(where work_scope='utmspace_reference') reference_total,
 max(rectified_at) filter(where status='rectified' and public.checkout_is_repair_defect(description,work_scope)) repaired_at from public.checkout_defects group by checkout_room_id
), history as (
 select checkout_room_id,max(created_at) filter(where action='rectification_completed') repaired_at,
 max(created_at) filter(where action='cleaning_completed') cleaned_at from public.checkout_history group by checkout_room_id
), rows as (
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
), enriched as (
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


-- Preserve existing authorization, audit, locking and painting/material guards.
CREATE OR REPLACE FUNCTION public.complete_checkout_cleaning(p_room uuid, p_notes text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.checkout_rooms;
begin
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='cleaner' and p.is_active and p.deleted_at is null) then raise exception 'Not authorized'; end if;
 if length(coalesce(p_notes,''))>4000 then raise exception 'Notes are too long'; end if;
 select * into r from public.checkout_rooms where id=p_room and cleaner_id=auth.uid() and status='cleaning' and deleted_at is null for update;
 if not found then raise exception 'This room is no longer assigned to you for cleaning'; end if;
 if exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id and public.checkout_is_repair_defect(d.description,d.work_scope) and d.status<>'rectified') then raise exception 'Room has unfinished defects'; end if;
 update public.checkout_rooms set status='ready_for_occupancy',ready_at=now() where id=r.id;
 insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status) values(r.id,auth.uid(),'cleaning_completed',nullif(p_notes,''),'cleaning','ready_for_occupancy');
 return jsonb_build_object('reference_no',r.reference_no,'room_no',r.room_no);
end $function$;


-- Preserve existing authorization, audit, locking and painting/material guards.
CREATE OR REPLACE FUNCTION public.prepare_checkout_batch_close(p_batch_id uuid, p_close_unissued boolean DEFAULT false, p_note text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.checkout_batches; li record; snap jsonb;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Administrator access required';end if;
 if p_note is null or length(p_note)>2000 then raise exception 'Closing note is too long';end if;
 perform pg_advisory_xact_lock(hashtextextended('checkout-batch-lifecycle',0));
 select * into b from public.checkout_batches where id=p_batch_id for update;
 if not found then raise exception 'Batch not found';end if;
 if b.state in ('closing','closed') then return b.snapshot;end if;
 if not exists(select 1 from public.checkout_rooms where batch_id=b.id and deleted_at is null) then raise exception 'There are no rooms in this batch';end if;
 if exists(select 1 from public.checkout_rooms where batch_id=b.id and deleted_at is null and status<>'ready_for_occupancy') then raise exception 'Complete all rooms before ending this batch';end if;
 if exists(select 1 from public.checkout_defects d join public.checkout_rooms r on r.id=d.checkout_room_id where r.batch_id=b.id and r.deleted_at is null and d.status='open' and public.checkout_is_repair_defect(d.description,d.work_scope)) then raise exception 'Complete all repair defects before ending this batch';end if;
 if exists(select 1 from public.checkout_paint_tasks t join public.checkout_rooms r on r.id=t.checkout_room_id where r.batch_id=b.id and r.deleted_at is null and t.status in ('assigned','in_progress')) then raise exception 'Complete all painting work before ending this batch';end if;
 if exists(select 1 from public.material_requests q join public.checkout_rooms r on r.id=q.checkout_room_id where r.batch_id=b.id and q.status in ('pending','approved')) then
  if not p_close_unissued then raise exception 'Review and confirm closure of unissued material requests first';end if;
  for li in select i.*,q.status request_status from public.material_request_items i join public.material_requests q on q.id=i.request_id join public.checkout_rooms r on r.id=q.checkout_room_id where r.batch_id=b.id and q.status in ('pending','approved') and i.line_status='active' and coalesce(i.issued_qty,0)=0 loop
   perform public.amend_material_request_item(li.request_id,li.id,case when coalesce(li.approved_qty,0)>0 then 'cancel' else 'reject' end,'Unissued balance closed with batch '||b.batch_no,li.inventory_item_id,li.requested_qty,li.approved_qty);
  end loop;
  if exists(select 1 from public.material_requests q join public.checkout_rooms r on r.id=q.checkout_room_id where r.batch_id=b.id and q.status in ('pending','approved')) then raise exception 'A partially issued request needs review before closing';end if;
 end if;
 update public.checkout_batches set state='closing',closed_at=now(),closed_by=auth.uid(),closing_note=nullif(trim(p_note),'') where id=b.id;
 snap:=public.checkout_batch_snapshot(b.id);
 update public.checkout_batches set snapshot=snap where id=b.id;
 return snap;
end $function$;


-- Preserve existing authorization, audit, locking and painting/material guards.
CREATE OR REPLACE FUNCTION public.super_admin_manage_checkout(p_room uuid, p_operation text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.checkout_rooms%rowtype; updated public.checkout_rooms%rowtype; note text;
begin
 if not public.is_super_admin() then raise exception 'Super Admin access required.'; end if;
 note := trim(coalesce(p_reason,''));
 if length(note)<3 or length(note)>2000 then raise exception 'Reason must be 3–2000 characters.'; end if;

 select * into r from public.checkout_rooms where id=p_room for update;
 if not found then raise exception 'Check-out room not found.'; end if;

 if p_operation='complete_cleaning' then
   if r.deleted_at is not null or r.status<>'cleaning' or r.cleaner_id is null then
     raise exception 'Room is not an active assigned cleaning task.';
   end if;
   if exists(select 1 from public.checkout_defects d where d.checkout_room_id=r.id
     and public.checkout_is_repair_defect(d.description,d.work_scope) and d.status<>'rectified') then
     raise exception 'Room has unfinished repair defects.';
   end if;
   update public.checkout_rooms set status='ready_for_occupancy',ready_at=now()
     where id=p_room returning * into updated;
   insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
     values(p_room,auth.uid(),'super_admin_cleaning_completed',note,'cleaning','ready_for_occupancy');
 elsif p_operation='reopen_cleaning' then
   if r.deleted_at is not null or r.status<>'ready_for_occupancy' or r.cleaner_id is null then
     raise exception 'Only a completed room with a cleaner may be reopened.';
   end if;
   update public.checkout_rooms set status='cleaning',ready_at=null
     where id=p_room returning * into updated;
   insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
     values(p_room,auth.uid(),'super_admin_cleaning_reopened',note,'ready_for_occupancy','cleaning');
 elsif p_operation='archive_duplicate' then
   if r.deleted_at is not null then raise exception 'Room is already archived.'; end if;
   update public.checkout_rooms set deleted_at=now(),deletion_reason=note
     where id=p_room returning * into updated;
   insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
     values(p_room,auth.uid(),'super_admin_duplicate_archived',note,r.status,r.status);
 elsif p_operation='restore_archived' then
   if r.deleted_at is null then raise exception 'Room is not archived.'; end if;
   update public.checkout_rooms set deleted_at=null,deletion_reason=null
     where id=p_room returning * into updated;
   insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
     values(p_room,auth.uid(),'super_admin_record_restored',note,r.status,r.status);
 else raise exception 'Unsupported Super Admin operation.'; end if;

 insert into public.super_admin_audit(actor_id,operation,entity_type,entity_id,previous_data,new_data,reason)
 values(auth.uid(),p_operation,'checkout_room',p_room,to_jsonb(r),to_jsonb(updated),note);

 return jsonb_build_object('reference_no',r.reference_no,'room_no',r.room_no,'operation',p_operation);
end;
$function$;


-- Preserve existing authorization, audit, locking and painting/material guards.
CREATE OR REPLACE FUNCTION public.sync_completed_painting_defects(p_task uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare t public.checkout_paint_tasks%rowtype; n integer; previous public.checkout_status;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Administrator access required'; end if;
 select * into t from public.checkout_paint_tasks where id=p_task and status='completed';
 if not found then raise exception 'Completed painting task required'; end if;
 select status into previous from public.checkout_rooms where id=t.checkout_room_id and deleted_at is null for update;
 if not found then return 0; end if;
 update public.checkout_defects set status='rectified',rectified_by=auth.uid(),rectified_at=t.completed_at
 where checkout_room_id=t.checkout_room_id and status='open' and created_at<=t.completed_at
 and public.checkout_is_repair_defect(description,work_scope) and description ~* '\mpaint(ing)?\M|\mmou?ld(y)?\M|\m(wall|ceiling)\M.*(stain|dirty|peel|damp|water[[:space:]]*mark|seepage)|(stain|dirty|peel|damp|water[[:space:]]*mark|seepage).*\m(wall|ceiling)\M';
 get diagnostics n=row_count;
 if n>0 then
 insert into public.checkout_history(checkout_room_id,actor_id,action,notes)
 values(t.checkout_room_id,auth.uid(),'painting_defects_rectified','Painting task '||t.id||' ('||t.worker_name||'): '||n||' matching defects rectified.');
 if previous='rectification' and not exists(select 1 from public.checkout_defects where checkout_room_id=t.checkout_room_id and status='open' and public.checkout_is_repair_defect(description,work_scope))
 and not exists(select 1 from public.checkout_paint_tasks where checkout_room_id=t.checkout_room_id and status in ('assigned','in_progress')) then
 update public.checkout_rooms set status='verification' where id=t.checkout_room_id;
 insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
 values(t.checkout_room_id,auth.uid(),'rectification_completed','All repair defects completed after painting. Ready for cleaner assignment.',previous,'verification');
 end if;
 end if;
 return n;
end $function$;


-- Preserve existing authorization, audit, locking and painting/material guards.
CREATE OR REPLACE FUNCTION public.checkout_room_needs_painting(p_room uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.checkout_defects where checkout_room_id=p_room and status='open' and public.checkout_is_repair_defect(description,work_scope) and description ~* '\mpaint(ing)?\M|\mmou?ld(y)?\M|\m(wall|ceiling)\M.*(stain|dirty|peel|damp|water[[:space:]]*mark|seepage)|(stain|dirty|peel|damp|water[[:space:]]*mark|seepage).*\m(wall|ceiling)\M')
$function$;


-- Retain the exact public progress columns and caller RLS semantics.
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
            rooms.cleaner_id IS NULL AND (rooms.status = 'verification'::checkout_status AND rooms.remaining_count = 0 OR rooms.status = 'second_inspection'::checkout_status AND rooms.defect_count = 0 AND rooms.no_defect) AS can_assign_cleaner,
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
    array_position(ARRAY['painting_only'::text, 'awaiting_maintenance'::text, 'rectification'::text, 'no_defect_cleaner'::text, 'cleaning_only_cleaner'::text, 'repair_complete_cleaner'::text, 'cleaning'::text, 'verification'::text, 'second_inspection'::text, 'ready_for_occupancy'::text], progress_status) AS status_rank
   FROM classified;
