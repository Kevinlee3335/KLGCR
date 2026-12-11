-- The Pending Material branch of checkout_status_report requires an open repair
-- and an open request. Neither painting, cleaning nor room history affects it.
create view public.checkout_pending_material_rooms with (security_invoker = true) as
select r.id, b.code as block, r.room_no, r.assigned_to,
       coalesce(m.full_name, 'Unassigned') as maintenance
from public.checkout_rooms r
join public.blocks b on b.id = r.block_id
left join public.profiles m on m.id = r.assigned_to
where (select public.is_management())
  and r.deleted_at is null and r.batch_archived_at is null
  and r.created_at < (((now() at time zone 'Asia/Kuala_Lumpur')::date + 1)::timestamp at time zone 'Asia/Kuala_Lumpur')
  and r.status <> 'second_inspection'
  and exists (
    select 1 from public.material_requests mr
    where mr.checkout_room_id = r.id and mr.status in ('pending', 'approved')
  )
  and exists (
    select 1 from public.checkout_defects d
    where d.checkout_room_id = r.id and d.status = 'open'
      and public.checkout_is_repair_defect(d.description, d.work_scope)
  );

revoke all on public.checkout_pending_material_rooms from public, anon, authenticated;
grant select on public.checkout_pending_material_rooms to authenticated;
