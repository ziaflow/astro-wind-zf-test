-- Unapplied ZIA-6 migration draft. Generate the migration with the Supabase CLI before deployment.
create table public.close_sync_identities (
  identity_hash text primary key check (identity_hash ~ '^[0-9a-f]{64}$'),
  first_submission_id uuid not null references public.lead_submissions(id),
  status text not null default 'pending' check (status in ('pending', 'failed', 'checking', 'creating', 'matched', 'created', 'uncertain')),
  close_lead_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status in ('matched', 'created')) = (close_lead_id is not null))
);

alter table public.close_sync_identities enable row level security;
revoke all on public.close_sync_identities from public, anon, authenticated;
grant select, insert, update on public.close_sync_identities to service_role;
