-- Archive receipts first if their audit trail must be retained. Does not touch aggregate snapshots.
drop table public.google_ingestion_receipts;
