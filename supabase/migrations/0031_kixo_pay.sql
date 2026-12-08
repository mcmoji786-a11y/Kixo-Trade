-- Kixo Pay (gateway pay.rs): SOL sent from one user's Kixo wallet to another's, by @handle.
-- The transfer is signed in the sender's browser and goes on chain; Kixo never holds the
-- money. This table is the record both sides see (and the admin's earnings: Kixo's 0.1%).
-- Users read the payments they sent or received; only the gateway writes.

create table if not exists public.kixo_payments (
  id bigint generated always as identity primary key,
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  from_handle text not null default '',
  to_handle text not null default '',
  to_address text not null,
  lamports bigint not null check (lamports > 0),
  fee_lamports bigint not null default 0 check (fee_lamports >= 0),
  note text not null default '' check (length(note) <= 80),
  signature text not null unique,
  status text not null default 'sent' check (status in ('sent', 'confirmed', 'failed')),
  created_at timestamptz not null default now()
);
create index if not exists kixo_payments_from on public.kixo_payments (from_user, created_at desc);
create index if not exists kixo_payments_to on public.kixo_payments (to_user, created_at desc);

alter table public.kixo_payments enable row level security;
drop policy if exists "read own payments" on public.kixo_payments;
create policy "read own payments" on public.kixo_payments for select to authenticated
  using ((select auth.uid()) = from_user or (select auth.uid()) = to_user);
revoke insert, update, delete on public.kixo_payments from anon, authenticated;
