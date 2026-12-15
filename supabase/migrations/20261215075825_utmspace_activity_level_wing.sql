-- Level/wing-only locations used by existing Fire Safety complaints are
-- meaningful for the external dashboard without exposing arbitrary room text.
-- Keep the prior immutable activity migration and replace only the private
-- string projection. Match the complete, bounded pattern and reconstruct the
-- canonical label from safe captures; never return the original string.
create or replace function public.utmspace_activity_location(p_block text,p_room text,p_category text)
returns text language sql immutable security invoker set search_path='' as $$
  with normalized as (
    select regexp_match(lower(trim(coalesce(p_room,''))),
      '^level[[:space:]]+([1-8])[[:space:]]*([·-][[:space:]]*)?wing[[:space:]]+([ab])$') as level_wing
  )
  select case when p_block not in ('A','B') or p_block is null then 'Location withheld'
    when level_wing is not null then 'Level ' || level_wing[1] || ' · Wing ' || upper(level_wing[3])
    when lower(trim(coalesce(p_category,''))) in ('common area','cleaner common area report')
      or lower(trim(coalesce(p_category,''))) ~ '^(corridor|common bathroom|drying area|pantry|utility room|visitor room|lobby|balcony|lift)([[:space:]]*·|$)'
      or lower(trim(coalesce(p_room,''))) ~ '^(corridor|common bathroom|drying area|pantry|utility room|visitor room|lobby|balcony|lift)([[:space:]·]|$)'
      then 'Common area'
    else coalesce(public.utmspace_room_number(p_block,p_room),'Location withheld')
  end from normalized
$$;
revoke all on function public.utmspace_activity_location(text,text,text) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
