-- Private, read-only fingerprint for the Gym monthly payment screen. PostgreSQL
-- changes xmin on edits, including corrections which carry no updated_at.
create function public.membership_payment_list_version(p_month date, p_include_report boolean)
returns text
language sql stable security invoker set search_path = ''
as $$
  select md5(concat_ws('|',
    (select coalesce(string_agg(l.id::text || ':' || l.xmin::text ||
              case when d.id is null then '' else ':issued' end, ',' order by l.id), '')
       from public.membership_payment_ledger as l
       left join public.deposit_receipts as d
         on l.kind = 'access_card_deposit' and d.id = l.id and d.source_module = 'gym'
      where l.deleted_at is null and l.collected_on >= p_month
        and l.collected_on < (p_month + interval '1 month')::date),
    coalesce((select a.id::text || ':' || a.xmin::text from public.gym_monthly_approvals as a
               where p_include_report and a.kind = 'payments' and a.month = p_month), ''),
    (select coalesce(string_agg(i.id || ':' || i.revision, ',' order by i.id), '')
       from (select b.id, b.xmin::text as revision from public.membership_payment_imports as b
              order by b.imported_at desc, b.id limit 10) as i)
  ))
$$;
revoke all on function public.membership_payment_list_version(date, boolean) from public, anon, authenticated;
grant execute on function public.membership_payment_list_version(date, boolean) to service_role;
