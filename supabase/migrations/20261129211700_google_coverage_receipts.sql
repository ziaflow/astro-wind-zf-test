-- Import receipts are distinct from analytics_source_snapshots: backfills never replace reports.
create table public.google_ingestion_receipts (
  source text not null check (source in ('ga4', 'gsc')),
  property text not null,
  period_start date not null,
  period_end date not null check (period_end >= period_start),
  captured_at timestamptz not null default now(),
  primary key (source, property, period_start, period_end)
);
alter table public.google_ingestion_receipts enable row level security;
revoke all on public.google_ingestion_receipts from public, anon, authenticated;
grant select, insert, update on public.google_ingestion_receipts to service_role;
create policy google_ingestion_receipts_service on public.google_ingestion_receipts
  for all to service_role using (true) with check (true);
