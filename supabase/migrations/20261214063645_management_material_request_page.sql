-- One snapshot for the three status cards and the requested page. Resolve the
-- offset before any item, stock, history or person lookups.
create function public.management_material_request_page(p_status text, p_page bigint)
returns json
language sql stable security invoker set search_path = '' as $$
  with requests as materialized (
    select id, request_no, status, note, rejection_reason, created_at, checkout_room_id, job_id, requested_by
    from public.material_requests
    where (select public.is_management())
  ), counts as (
    select count(*) as "all",
           count(*) filter (where status = 'pending') as pending,
           count(*) filter (where status = 'approved') as approved
    from requests
  ), page as (
    select counts.*,
           least(greatest(1, p_page), greatest(1, (
             case p_status when 'pending' then pending when 'approved' then approved else "all" end + 24
           ) / 25)) as number
    from counts
  ), selected as materialized (
    select * from requests
    where p_status = 'all' or status::text = p_status
    order by created_at desc, id desc
    limit 25 offset (select (number - 1) * 25 from page)
  ), details as (
    select r.id, r.request_no, r.status, r.note, r.rejection_reason, r.created_at,
           (select json_build_object('reference_no', c.reference_no, 'room_no', c.room_no,
              'block', (select json_build_object('code', b.code) from public.blocks b where b.id = c.block_id))
            from public.checkout_rooms c where c.id = r.checkout_room_id) as checkout,
           (select json_build_object('job_no', j.job_no, 'room_no', j.room_no,
              'block', (select json_build_object('code', b.code) from public.blocks b where b.id = j.block_id))
            from public.maintenance_jobs j where j.id = r.job_id) as job,
           (select json_build_object('full_name', p.full_name) from public.profiles p where p.id = r.requested_by) as staff,
           coalesce((select json_agg(events) from (
             select h.id, h.action, h.old_values, h.new_values, h.reason, h.created_at,
                    (select json_build_object('full_name', p.full_name) from public.profiles p where p.id = h.actor_id) as actor
             from public.material_request_item_history h where h.request_id = r.id
           ) events), '[]'::json) as history,
           coalesce((select json_agg(lines) from (
             select l.id, l.inventory_item_id, l.other_item_name, l.requested_qty, l.approved_qty, l.issued_qty,
                    l.line_status, l.decision_reason,
                    (select json_build_object('item_code', i.item_code, 'description', i.description,
                                              'balance_qty', i.balance_qty, 'unit', i.unit)
                     from public.inventory_items i where i.id = l.inventory_item_id) as item
             from public.material_request_items l where l.request_id = r.id
           ) lines), '[]'::json) as items
    from selected r
  )
  select json_build_object(
    'page', page.number,
    'counts', json_build_object('all', page."all", 'pending', page.pending, 'approved', page.approved),
    'rows', coalesce((select json_agg(details order by created_at desc, id desc) from details), '[]'::json)
  ) from page
  where p_status in ('all', 'pending', 'approved') and (select public.is_management());
$$;
revoke all on function public.management_material_request_page(text, bigint) from public, anon, authenticated, service_role;
grant execute on function public.management_material_request_page(text, bigint) to authenticated;
