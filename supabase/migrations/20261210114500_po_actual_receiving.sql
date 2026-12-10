-- Allow actual deliveries above PO quantity; retain atomic stock, audit, RLS and retry behavior.
create or replace function public.receive_inventory_purchase_order(payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare po public.inventory_purchase_orders; receipt public.inventory_po_receipts; entry jsonb; target uuid; q numeric; ordered numeric; prior numeric; received jsonb; lines jsonb:='[]'; label text; code text; unit text;
begin
 if not public.is_admin() then raise exception 'Administrator access required'; end if;
 select * into po from public.inventory_purchase_orders where id=(payload->>'orderId')::uuid for update;
 if not found then raise exception 'PO not found'; end if;
 select * into receipt from public.inventory_po_receipts where request_id=(payload->>'requestId')::uuid;
 if found then
  if receipt.order_id<>po.id then raise exception 'Receipt belongs to another PO'; end if;
  return jsonb_build_object('receipt',to_jsonb(receipt),'order',to_jsonb(po));
 end if;
 if po.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'PO changed. Refresh before receiving goods'; end if;
 if jsonb_typeof(payload->'items') is distinct from 'array' or jsonb_array_length(payload->'items') not between 1 and 100 then raise exception 'Select at least one item'; end if;
 if (select count(*)<>count(distinct value->>'itemId') from jsonb_array_elements(payload->'items')) then raise exception 'Duplicate receiving item'; end if;
 received:=po.received_quantities;
 -- Consistent item lock order avoids deadlocks when two POs share stock items.
 for entry in select value from jsonb_array_elements(payload->'items') order by value->>'itemId' loop
  target:=(entry->>'itemId')::uuid; q:=(entry->>'quantity')::numeric;
  if q is null or q<=0 or q>1000000 or q<>round(q,2) then raise exception 'Enter a positive quantity with up to 2 decimal places'; end if;
  select sum((value->>'quantity')::numeric),min(value->>'description'),min(value->>'code'),min(value->>'unit') into ordered,label,code,unit from jsonb_array_elements(po.items) where value->>'itemId'=target::text;
  prior:=coalesce((received->>target::text)::numeric,0);
  if ordered is null then raise exception 'Item does not belong to this PO'; end if;
  perform public.adjust_inventory_item(target,'stock_in'::public.inventory_adjustment_type,q,'PO '||po.po_no||' receipt '||(payload->>'requestId'));
  received:=jsonb_set(received,array[target::text],to_jsonb(prior+q),true);
  lines:=lines||jsonb_build_array(jsonb_build_object('itemId',target,'code',code,'description',label,'quantity',q,'unit',unit,'orderedQuantity',ordered,'receivedBefore',prior,'excessQuantity',greatest(0,prior+q-ordered)-greatest(0,prior-ordered)));
 end loop;
 insert into public.inventory_po_receipts(request_id,order_id,items,received_by,note)
 values((payload->>'requestId')::uuid,po.id,lines,auth.uid(),left(coalesce(payload->>'note',''),500)) returning * into receipt;
 update public.inventory_purchase_orders set received_quantities=received where id=po.id returning * into po;
 return jsonb_build_object('receipt',to_jsonb(receipt),'order',to_jsonb(po));
end $$;
revoke all on function public.receive_inventory_purchase_order(jsonb) from public,anon;
grant execute on function public.receive_inventory_purchase_order(jsonb) to authenticated;
-- Retain received items and the original ordered quantity even after over-delivery.
-- An unchanged order of 500 remains editable after 575 is received.
create or replace function public.check_po_received_quantities() returns trigger language plpgsql security invoker set search_path='' as $$
declare entry record; ordered numeric; previous_ordered numeric;
begin
 for entry in select key,value from jsonb_each_text(old.received_quantities) loop
  select coalesce(sum((value->>'quantity')::numeric),0) into ordered from jsonb_array_elements(new.items) where value->>'itemId'=entry.key;
  select coalesce(sum((value->>'quantity')::numeric),0) into previous_ordered from jsonb_array_elements(old.items) where value->>'itemId'=entry.key;
  if entry.value::numeric>0 and (ordered=0 or ordered<least(previous_ordered,entry.value::numeric)) then raise exception 'Cannot remove or reduce an item below its received quantity'; end if;
 end loop;
 return new;
end $$;
revoke all on function public.check_po_received_quantities() from public,anon,authenticated;
