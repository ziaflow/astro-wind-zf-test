-- Review job definitions before rollback. This removes only jobs this migration added.
begin;
do $$
declare item record;
begin
  for item in select jobname, schedule from clarity_private.zia9_added_jobs loop
    if exists (select 1 from cron.job where jobname=item.jobname and (command <> 'select clarity_private.invoke_sync();' or schedule <> item.schedule or not active)) then
      raise exception 'Job % changed since migration; inspect before rollback', item.jobname;
    end if;
    perform cron.unschedule(item.jobname);
  end loop;
end $$;
drop table clarity_private.zia9_added_jobs;
commit;
