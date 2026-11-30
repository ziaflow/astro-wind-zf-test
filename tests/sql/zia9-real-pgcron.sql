\set ON_ERROR_STOP on
-- Execute only in a network-isolated disposable PostgreSQL cluster.
create role anon; create role authenticated; create role service_role;
create extension pg_cron;
create schema clarity_private;
select cron.schedule('ziaflow-clarity-0017-1217','17 0,12 * * *','select clarity_private.invoke_sync();');
\i /work/supabase/migrations/20261129203417_restore_clarity_schedule.sql
do $$ begin
  if (select count(*) from cron.job) <> 3 or (select count(*) from clarity_private.zia9_added_jobs) <> 2 then
    raise exception 'unexpected jobs or ledger';
  end if;
  if not exists (select 1 from cron.job where jobname='ziaflow-clarity-0417-1617' and schedule='17 4,16 * * *')
    or not exists (select 1 from cron.job where jobname='ziaflow-clarity-0817-2017' and schedule='17 8,20 * * *') then
    raise exception 'unexpected schedules';
  end if;
end $$;
\i /work/supabase/rollback/zia9_restore_clarity_schedule.sql
do $$ begin
 if (select count(*) from cron.job) <> 1 or not exists (select 1 from cron.job where jobname='ziaflow-clarity-0017-1217') then
   raise exception 'rollback did not preserve existing job';
 end if;
end $$;
\i /work/supabase/migrations/20261129211700_google_coverage_receipts.sql
insert into public.google_ingestion_receipts values ('gsc','sc-domain:ziaflow.com','2026-10-30','2026-11-01',now());
insert into public.google_ingestion_receipts values ('gsc','sc-domain:ziaflow.com','2026-10-30','2026-11-01',now())
  on conflict(source,property,period_start,period_end) do update set captured_at=excluded.captured_at;
do $$ begin
 if (select count(*) from public.google_ingestion_receipts) <> 1 then raise exception 'replay not idempotent'; end if;
 if has_table_privilege('anon','public.google_ingestion_receipts','select') then raise exception 'anonymous access'; end if;
end $$;
