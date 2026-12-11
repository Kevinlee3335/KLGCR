-- Search only the active store or explicitly selected items. A brand's balance
-- includes every active sibling in that store, even outside the 12 matches.
create function public.lookup_purchase_order_items(p_store text, p_term text, p_ids uuid[])
returns table (id uuid, item_code text, description text, unit text, balance numeric)
language sql stable security invoker set search_path = '' as $$
  with selected as materialized (
    select i.id, i.item_code, i.description, i.unit, i.inventory_group, i.stock_group,
           i.quantity_unverified, i.balance_qty
    from public.inventory_items i
    where (select public.is_admin()) and i.is_active and (
      (p_ids is not null and cardinality(p_ids) between 1 and 100 and i.id = any(p_ids))
      or (p_ids is null and p_store in ('building','office','cleaner') and i.inventory_group = p_store
          and length(btrim(p_term)) between 1 and 200
          and strpos(lower(i.item_code || ' ' || i.description), lower(btrim(p_term))) > 0)
    )
    order by i.id limit case when p_ids is null then 12 else 100 end
  ), group_balances as (
    select i.inventory_group, i.stock_group,
           case when bool_and(i.balance_qty is not null and not coalesce(i.quantity_unverified,false))
                then sum(i.balance_qty) end as balance
    from public.inventory_items i
    join (select distinct s.inventory_group, s.stock_group from selected s where nullif(s.stock_group,'') is not null) g
      on g.inventory_group=i.inventory_group and g.stock_group=i.stock_group
    where i.is_active
    group by i.inventory_group, i.stock_group
  )
  select s.id,s.item_code,s.description,s.unit,
         case when nullif(s.stock_group,'') is not null then g.balance
              when not coalesce(s.quantity_unverified,false) then s.balance_qty end
  from selected s left join group_balances g using (inventory_group,stock_group)
  order by s.id
$$;
revoke all on function public.lookup_purchase_order_items(text,text,uuid[]) from public, anon;
grant execute on function public.lookup_purchase_order_items(text,text,uuid[]) to authenticated;

-- All words must match either the PO number/requester or a single line's
-- description/code/specification, as in documentMatches. Return the newest three.
create function public.search_saved_purchase_orders(p_terms text[])
returns setof public.inventory_purchase_orders
language sql stable security invoker set search_path = '' as $$
  select po.* from public.inventory_purchase_orders po
  where (select public.is_management()) and p_terms is not null
    and cardinality(p_terms) <= 200
    and (not exists (select from unnest(p_terms) t where strpos(lower(po.po_no || ' ' || po.requested_by),t)=0)
      or exists (select from jsonb_array_elements(po.items) line where not exists (
        select from unnest(p_terms) t
        where strpos(lower(concat_ws(' ',line->>'description',line->>'code',line->>'specification')),t)=0)))
  order by po.order_date desc, po.created_at desc, po.id limit 3
$$;
revoke all on function public.search_saved_purchase_orders(text[]) from public, anon;
grant execute on function public.search_saved_purchase_orders(text[]) to authenticated;
