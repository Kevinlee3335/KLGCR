-- Separate from both Management Viewer and the previous UTMSPACE Summary-only role.
alter type public.app_role add value if not exists 'utmspace_viewer';
