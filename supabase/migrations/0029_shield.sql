-- Kixo Shield (gateway shield.rs), demo: a rug cover bought with a demo buy while Kixo AI's
-- 2-minute read is fresh. The premium comes off the demo balance; if the coin falls to the
-- trigger (30% of the buy price) within the hour, the payout (a share of the covered amount)
-- goes back to the balance. Prices come from the AI (ai/shield_test.py, serve.py).
-- Users read their own covers; all writes go through the two functions below, which only
-- the gateway (service role) may call.

create table if not exists public.demo_shields (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  mint text not null,
  symbol text not null default '',
  cover_usd numeric not null check (cover_usd > 0),
  premium_usd numeric not null check (premium_usd >= 0),
  payout_rate numeric not null check (payout_rate > 0 and payout_rate <= 1),
  trigger_x numeric not null check (trigger_x > 0 and trigger_x < 1),
  entry_price_usd numeric not null check (entry_price_usd > 0),
  chance numeric not null,
  ai_at bigint not null,
  bought_at timestamptz not null default now(),
  ends_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'paid', 'expired', 'void')),
  low_x numeric,
  payout_usd numeric,
  settled_at timestamptz,
  round int not null default 0
);
create index if not exists demo_shields_active on public.demo_shields (ends_at) where status = 'active';
create index if not exists demo_shields_user on public.demo_shields (user_id, bought_at desc);
create unique index if not exists demo_shields_one_active on public.demo_shields (user_id, mint) where status = 'active';

alter table public.demo_shields enable row level security;
drop policy if exists "read own demo shields" on public.demo_shields;
create policy "read own demo shields" on public.demo_shields for select to authenticated using ((select auth.uid()) = user_id);
revoke insert, update, delete on public.demo_shields from anon, authenticated;

-- Buys a cover: the premium leaves the balance and the cover starts, all or nothing.
create or replace function public.demo_shield_buy(
  p_user uuid, p_mint text, p_symbol text, p_cover numeric, p_premium numeric, p_payout_rate numeric,
  p_trigger numeric, p_entry numeric, p_chance numeric, p_ai_at bigint, p_ends timestamptz
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  acc public.demo_accounts;
  new_id bigint;
begin
  select * into acc from public.demo_accounts where user_id = p_user for update;
  if not found then raise exception 'no demo account'; end if;
  if p_premium < 0 or p_cover <= 0 then raise exception 'invalid cover'; end if;
  if acc.cash_usd < p_premium then raise exception 'insufficient demo balance'; end if;
  if exists (select 1 from public.demo_shields where user_id = p_user and mint = p_mint and status = 'active') then
    raise exception 'already shielded';
  end if;
  update public.demo_accounts set cash_usd = cash_usd - p_premium where user_id = p_user;
  insert into public.demo_shields (user_id, mint, symbol, cover_usd, premium_usd, payout_rate, trigger_x, entry_price_usd, chance, ai_at, ends_at, round)
    values (p_user, p_mint, p_symbol, p_cover, p_premium, p_payout_rate, p_trigger, p_entry, p_chance, p_ai_at, p_ends, acc.resets)
    returning id into new_id;
  return jsonb_build_object('id', new_id, 'cash_usd', acc.cash_usd - p_premium);
end $$;

-- Settles a cover once: paid (the payout goes to the balance) or expired. A cover from
-- before an account reset is void (the balance it was bought with is gone).
create or replace function public.demo_shield_settle(p_id bigint, p_paid boolean, p_low_x numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s public.demo_shields;
  acc public.demo_accounts;
  pay numeric := 0;
  st text;
begin
  select * into s from public.demo_shields where id = p_id and status = 'active' for update;
  if not found then return jsonb_build_object('settled', false); end if;
  select * into acc from public.demo_accounts where user_id = s.user_id for update;
  if not found or acc.resets <> s.round then
    st := 'void';
  elsif p_paid then
    st := 'paid';
    pay := round(s.cover_usd * s.payout_rate, 2);
    update public.demo_accounts set cash_usd = cash_usd + pay where user_id = s.user_id;
  else
    st := 'expired';
  end if;
  update public.demo_shields set status = st, low_x = p_low_x, payout_usd = pay, settled_at = now() where id = p_id;
  return jsonb_build_object('settled', true, 'status', st, 'payout_usd', pay);
end $$;

revoke execute on function public.demo_shield_buy(uuid, text, text, numeric, numeric, numeric, numeric, numeric, numeric, bigint, timestamptz) from public, anon, authenticated;
revoke execute on function public.demo_shield_settle(bigint, boolean, numeric) from public, anon, authenticated;
