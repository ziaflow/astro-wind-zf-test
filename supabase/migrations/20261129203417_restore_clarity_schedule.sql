-- Restore only missing documented jobs. Existing or unexpected jobs are never changed.
-- The private ledger permits rollback of precisely the jobs created here.
begin;
create table clarity_private.zia9_added_jobs (jobname text primary key, schedule text not null);
revoke all on clarity_private.zia9_added_jobs from public, anon, authenticated, service_role;
do $$
declare item record; existing record; new_id bigint;
begin
  if exists (select 1 from cron.job where (command ilike '%clarity%' or jobname ilike '%clarity%')
    and jobname not in ('ziaflow-clarity-0017-1217','ziaflow-clarity-0241-1441',
      'ziaflow-clarity-0505-1705','ziaflow-clarity-0729-1929','ziaflow-clarity-0953-2153')) then
    raise exception 'Unexpected Clarity cron job; inspect before scheduling';
  end if;
  for item in select * from (values
    ('ziaflow-clarity-0017-1217','17 0,12 * * *'),
    ('ziaflow-clarity-0241-1441','41 2,14 * * *'),
    ('ziaflow-clarity-0505-1705','5 5,17 * * *'),
    ('ziaflow-clarity-0729-1929','29 7,19 * * *'),
    ('ziaflow-clarity-0953-2153','53 9,21 * * *')
  ) as jobs(name, timing) loop
    select * into existing from cron.job where jobname=item.name;
    if found then
      if existing.schedule <> item.timing or existing.command <> 'select clarity_private.invoke_sync();' or not existing.active then
        raise exception 'Existing job % differs from expected; inspect before scheduling', item.name;
      end if;
    else
      select cron.schedule(item.name, item.timing, 'select clarity_private.invoke_sync();') into new_id;
      insert into clarity_private.zia9_added_jobs values(item.name, item.timing);
    end if;
  end loop;
end $$;
commit;
