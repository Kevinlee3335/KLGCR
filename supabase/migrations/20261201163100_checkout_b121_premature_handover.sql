-- Correct only the reported premature B121 handover. Preserve original work and history.
DO $$
declare r public.checkout_rooms; actor uuid;
begin
 select * into r from public.checkout_rooms
 where reference_no='KLGCR-COR-0C962ED3' and upper(regexp_replace(room_no,'[[:space:]-]+','','g'))='B121'
 and deleted_at is null and batch_archived_at is null for update;
 if not found or r.status<>'cleaning' or r.cleaner_id is null or r.ready_at is not null then return; end if;
 if not exists(select 1 from public.checkout_paint_tasks where checkout_room_id=r.id and status in ('assigned','in_progress')) then return; end if;
 -- Do not rewind a room that has gained an actual cleaning completion since assignment.
 if exists(select 1 from public.checkout_history where checkout_room_id=r.id and action='cleaning_completed') then
  raise exception 'B121 cleaning completion requires review before handover correction';
 end if;
 select id into actor from public.profiles where username='kevinlee3335' and role='admin' and is_active and deleted_at is null;
 if actor is null then raise exception 'Requesting administrator not found'; end if;
 update public.checkout_rooms set status='verification',cleaner_id=null where id=r.id;
 insert into public.checkout_history(checkout_room_id,actor_id,action,notes,from_status,to_status)
 values(r.id,actor,'premature_cleaner_handover_corrected',
 'Correction requested by Kevin: Maintenance and General Worker work must finish before cleaner assignment. Previous cleaner: '||r.cleaner_id||'. Original assignment and work history retained; no painting task marked completed.',r.status,'verification');
end $$;
