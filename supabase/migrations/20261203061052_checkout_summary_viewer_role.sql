-- A separate identity: never grant the external party Management Viewer access.
alter type public.app_role add value if not exists 'checkout_viewer';
