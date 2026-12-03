-- 3 December 2026: owner explicitly authorized ONE additional RM20 of
-- internal AI allowance, retaining the cumulative ledger (20 -> 40).
-- Not a Google payment, subscription change, monthly reset or actual-cost estimate.
-- Preserve every reservation, state, token count, role, rate limit and function ACL.
do $migration$
declare reserve_definition text; usage_definition text;
begin
  lock table klgcr_ai.budget in access exclusive mode;
  select pg_get_functiondef('public.klgcr_ai_reserve(uuid)'::regprocedure) into reserve_definition;
  select pg_get_functiondef('public.klgcr_ai_usage()'::regprocedure) into usage_definition;
  if position('if v_spent+0.50>20 then' in reserve_definition)=0
    or position('''RM20 budget reached''' in reserve_definition)=0
    or position('''budgetMyr'',20' in reserve_definition)=0
    or position('''budgetMyr'',20' in usage_definition)=0 then
    raise exception 'AI allowance policy changed: review before applying the one-time increase';
  end if;
  if not exists(select 1 from klgcr_ai.budget where id=1 and reserved_myr between 0 and 20) then
    raise exception 'AI accounting unavailable: allowance was not changed';
  end if;
  alter table klgcr_ai.budget drop constraint budget_reserved_myr_check;
  alter table klgcr_ai.budget add constraint budget_reserved_myr_check check(reserved_myr between 0 and 40);
  execute replace(replace(replace(reserve_definition,
    'if v_spent+0.50>20 then','if v_spent+0.50>40 then'),
    '''RM20 budget reached''','''RM40 budget reached'''),
    '''budgetMyr'',20','''budgetMyr'',40');
  execute replace(usage_definition,'''budgetMyr'',20','''budgetMyr'',40');
end $migration$;
