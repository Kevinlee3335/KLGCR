-- The hosted service role intentionally has no broad SELECT grant on complaints.
-- Give the photo worker only the four columns required to check exact enrolled IDs
-- and order its retry queue. No complaint content or client roles are granted access.
grant select (id, source, photo_url, submitted_at) on public.complaints to service_role;
