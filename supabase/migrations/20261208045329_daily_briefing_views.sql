-- Server-owned daily display record. It does not mark any business work read,
-- verified, approved or completed, and stores no financial/task snapshot.
create table public.daily_briefing_views (
 user_id uuid not null references public.profiles(id),
 briefing_date date not null,
 opened_at timestamptz not null default now(),
 primary key(user_id,briefing_date)
);
alter table public.daily_briefing_views enable row level security;
revoke all on public.daily_briefing_views from public,anon,authenticated;
grant select,insert on public.daily_briefing_views to service_role;
