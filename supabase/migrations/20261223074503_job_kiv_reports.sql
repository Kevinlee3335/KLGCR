-- Extend the installed maintenance report generators without changing their
-- schedules, scope, security, grants, prior snapshots, material or task sections.
-- The hosted AB/CD legacy body and the repository shared writer are both supported.
do $patch$
declare
  signature text;
  definition text;
  prefix text;
  original text;
  snapshot text;
  detail text;
begin
  foreach signature in array array[
    'public.generate_automatic_report(public.report_type)',
    'public.generate_overall_daily_summary()'
  ] loop
    definition := pg_get_functiondef(signature::regprocedure);
    if position('public.write_daily_report(' in definition)>0 then
      continue;
    end if;

    prefix := case when signature like '%automatic%' then 'j.' else '' end;
    -- Modify only the planned/special-label counts and scheduled-work predicate.
    foreach original in array array[
      prefix||'scheduled_for=v_today and '||prefix||'status not in (''completed'',''cancelled'')',
      prefix||'status not in (''completed'',''cancelled'') and '||prefix||'work_state=''partially_completed''',
      prefix||'status not in (''completed'',''cancelled'') and '||prefix||'work_state=''appointment''',
      prefix||'status not in (''completed'',''cancelled'') and '||prefix||'work_state=''kiv'''
    ] loop
      if position(original in definition)=0 then
        raise exception 'KIV maintenance report body drifted: % / %',signature,original;
      end if;
      if right(original,16)='work_state=''kiv''' then
        definition := replace(definition,original,
          prefix||'status not in (''completed'',''cancelled'') and ('||prefix||'status=''kiv'' or '||prefix||'work_state=''kiv'')');
      else
        definition := replace(definition,original,replace(original,'''completed'',''cancelled''','''completed'',''cancelled'',''kiv'''));
      end if;
    end loop;
    -- The complete hold list is separate from scheduled/complete/carry-forward
    -- rows. Include old legacy work_state KIV once, preserving its prior labels.
    snapshot := case when prefix='j.' then
      $insert$insert into public.report_snapshots(report_type,report_date,block_group,payload,whatsapp_text,source) values(p_type,v_today,v_group,v_payload,v_text,'automatic');$insert$
      else
      $insert$insert into public.report_snapshots(report_type,report_date,block_group,payload,whatsapp_text,source) values('daily_summary',v_today,'ALL',v_payload,v_text,'automatic');$insert$
    end;
    if position(snapshot in definition)=0 then raise exception 'KIV report snapshot anchor drifted: %',signature; end if;
    detail := $detail$v_text := v_text || E'\n\nKIV JOBS ON HOLD\n' || coalesce((
      select string_agg(format('- %s | Block %s %s | %s | KIV | %s',j.job_no,b.code,j.room_no,j.category,coalesce(p.full_name,'Unassigned')), E'\n' order by j.assigned_at)
      from public.maintenance_jobs j join public.blocks b on b.id=j.block_id left join public.profiles p on p.id=j.assigned_to
      where j.status not in ('completed','cancelled') and (j.status='kiv' or j.work_state='kiv')$detail$
      || case when prefix='j.' then ' and b.code=any(v_codes)' else '' end
      || $detail$),'None');$detail$;
    definition := replace(definition,snapshot,detail||E'\n  '||snapshot);
    execute definition;
  end loop;

  if to_regprocedure('public.write_daily_report(public.report_type,text)') is not null then
    definition := pg_get_functiondef('public.write_daily_report(public.report_type,text)'::regprocedure);
    original := $old$j.scheduled_for=today and j.status not in ('completed','cancelled')$old$;
    if position(original in definition)=0 then raise exception 'KIV shared report schedule anchor drifted'; end if;
    definition := replace(definition,original,$new$j.scheduled_for=today and j.status not in ('completed','cancelled','kiv')$new$);
    original := $old$'under_monitoring',count(*) filter(where j.status='under_monitoring'))$old$;
    if position(original in definition)=0 then raise exception 'KIV shared report counts anchor drifted'; end if;
    definition := replace(definition,original,$new$'under_monitoring',count(*) filter(where j.status='under_monitoring'),'kiv',count(*) filter(where j.status not in ('completed','cancelled') and (j.status='kiv' or j.work_state='kiv')))$new$);
    original := $old$  select string_agg(public.daily_report_job_text(j),E'\n\n' order by j.assigned_at) into section from public.maintenance_jobs j where j.status='in_progress';
  report:=report||E'\n\n🔵 IN PROGRESS\n'||coalesce(section,'None');$old$;
    if position(original in definition)=0 then raise exception 'KIV shared report detail anchor drifted'; end if;
    definition := replace(definition,original,original||$new$
  select string_agg(public.daily_report_job_text(j),E'\n\n' order by j.assigned_at) into section from public.maintenance_jobs j
  where j.status not in ('completed','cancelled') and (j.status='kiv' or j.work_state='kiv');
  report:=report||E'\n\nKIV JOBS ON HOLD ('||(counts->>'kiv')||E')\n'||coalesce(section,'None');$new$);
    execute definition;
  end if;
end
$patch$;
