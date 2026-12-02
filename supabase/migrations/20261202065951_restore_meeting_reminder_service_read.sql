-- The scheduled reminder helper reads calendar_events with createAdminClient.
-- RLS bypass does not supply the ordinary table privilege required by that read.
-- Restore only server SELECT; browser grants, policies and calendar writes remain unchanged.
grant select on table public.calendar_events to service_role;
