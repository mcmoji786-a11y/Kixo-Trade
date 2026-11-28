-- Kixo Callouts: a trader calls a coin, the people who follow them hear about it at once,
-- and Kixo keeps the score of every call from the live market, so nobody can dress up
-- their record.
--
-- A call is kept for good (it cannot be deleted by the caller, only hidden by the admin).
-- For 7 days after the call the gateway follows the coin's market cap (callouts.rs):
-- the highest and lowest since the call, when it first doubled and when it first halved,
-- the market cap after 1 hour and after 24 hours, and whether the caller's own plan
-- (target and stop, optional) was reached. It also notes when the caller sold the coin
-- after calling it, so a call made to sell to the followers shows as such.
--
-- Writes and reads happen in the gateway with the service role; browsers cannot touch
-- the table directly.

create table if not exists public.callouts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  mint text not null check (length(mint) between 32 and 44),
  symbol text not null default '' check (length(symbol) <= 20),
  name text not null default '' check (length(name) <= 60),
  note text not null default '' check (length(note) <= 280),
  -- The caller's plan, optional: sell at target_x times the entry, or after a fall of stop_pct.
  target_x numeric check (target_x is null or (target_x >= 1.1 and target_x <= 1000)),
  stop_pct numeric check (stop_pct is null or (stop_pct >= 5 and stop_pct <= 95)),
  entry_mc numeric not null check (entry_mc > 0),
  -- What Kixo AI said when the call was made: the chance of a fall to 30% within the hour.
  dump_chance numeric,
  -- Whether the caller held the coin when calling it (Kixo demo account).
  caller_held boolean not null default false,
  created_at timestamptz not null default now(),
  -- Kept up to date by the gateway while the call is open (7 days).
  peak_mc numeric not null,
  peak_at timestamptz not null default now(),
  low_mc numeric not null,
  last_mc numeric not null,
  last_at timestamptz not null default now(),
  x2_at timestamptz,
  half_at timestamptz,
  mc_1h numeric,
  mc_24h numeric,
  target_at timestamptz,
  stop_at timestamptz,
  caller_sold_at timestamptz,
  closed boolean not null default false,
  hidden boolean not null default false
);

create index if not exists callouts_new on public.callouts (id desc) where not hidden;
create index if not exists callouts_user on public.callouts (user_id, created_at desc);
create index if not exists callouts_mint on public.callouts (mint, created_at desc);
create index if not exists callouts_open on public.callouts (created_at) where not closed;

alter table public.callouts enable row level security;
revoke all on public.callouts from anon, authenticated;
