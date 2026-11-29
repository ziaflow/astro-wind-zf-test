\set ON_ERROR_STOP on
-- Inert pg_cron stand-in: no extension, network calls or real scheduled jobs.
create role anon; create role authenticated; create role service_role;
create schema clarity_private; create schema cron;
create table cron.job (jobid bigint generated always as identity primary key, jobname text unique, schedule text, command text, active boolean default true);
create function cron.schedule(n text, s text, c text) returns bigint language plpgsql as $$
declare id bigint; begin insert into cron.job(jobname,schedule,command) values(n,s,c) returning jobid into id; return id; end $$;
create function cron.unschedule(n text) returns boolean language plpgsql as $$ begin delete from cron.job where jobname=n; return found; end $$;
select cron.schedule('ziaflow-clarity-0017-1217','17 0,12 * * *','select clarity_private.invoke_sync();');
\i /work/supabase/migrations/20261129203417_restore_clarity_schedule.sql
do $$ begin
 if (select count(*) from cron.job) <> 5 or (select count(*) from clarity_private.zia9_added_jobs) <> 4 then raise exception 'incorrect restore'; end if;
end $$;
\i /work/supabase/rollback/zia9_restore_clarity_schedule.sql
do $$ begin
 if (select count(*) from cron.job) <> 1 or not exists (select 1 from cron.job where jobname='ziaflow-clarity-0017-1217') then raise exception 'incorrect rollback'; end if;
end $$;
