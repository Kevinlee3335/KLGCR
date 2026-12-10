-- The scalar array is deduplicated before PostgREST's row limit is applied.
create function public.visible_complaint_categories()
returns text[]
language sql stable security invoker set search_path = ''
as $$
  select array(
    select distinct c.category
    from public.complaints as c
    where c.category is not null and c.category <> ''
    order by c.category
  );
$$;

revoke all on function public.visible_complaint_categories() from public, anon;
grant execute on function public.visible_complaint_categories() to authenticated;
