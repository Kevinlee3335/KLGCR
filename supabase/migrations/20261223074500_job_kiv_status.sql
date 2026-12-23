-- Commit the enum value separately, before the following migration uses it.
alter type public.job_status add value if not exists 'kiv';
