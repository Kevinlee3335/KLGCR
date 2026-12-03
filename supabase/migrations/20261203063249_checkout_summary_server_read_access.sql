-- The authorized Summary server projection uses the existing service client.
-- BYPASSRLS does not imply table privileges. Grant reads only; no browser ACL,
-- write privilege, RLS policy, source finding or workflow is changed here.
grant select on public.checkout_rooms,public.checkout_defects to service_role;
notify pgrst,'reload schema';
