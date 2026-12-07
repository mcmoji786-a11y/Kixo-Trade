-- Kixo Insurance wallet (gateway shield.rs; the product was "Kixo Shield" in 0029).
-- A paid claim no longer goes straight to the demo balance: it waits in the user's
-- Insurance wallet (paid covers not yet moved), where the user checks the proof (the buy,
-- the fall, the chart) and moves it to their own main balance. Moves only ever go to the
-- same user's balance, and only in the account round the cover was bought in.

alter table public.demo_shields add column if not exists low_at bigint;
alter table public.demo_shields add column if not exists moved_at timestamptz;
-- Claims paid before this migration were credited to the balance at once.
update public.demo_shields set moved_at = settled_at where status = 'paid' and moved_at is null;

-- Settles a cover once: paid (the claim waits in the Insurance wallet) or expired. A cover
-- from before an account reset is void.
drop function if exists public.demo_shield_settle(bigint, boolean, numeric);
create or replace function public.demo_shield_settle(p_id bigint, p_paid boolean, p_low_x numeric, p_low_at bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s public.demo_shields;
  acc public.demo_accounts;
  pay numeric := 0;
  st text;
begin
  select * into s from public.demo_shields where id = p_id and status = 'active' for update;
  if not found then return jsonb_build_object('settled', false); end if;
  select * into acc from public.demo_accounts where user_id = s.user_id;
  if not found or acc.resets <> s.round then
    st := 'void';
  elsif p_paid then
    st := 'paid';
    pay := round(s.cover_usd * s.payout_rate, 2);
  else
    st := 'expired';
  end if;
  update public.demo_shields set status = st, low_x = p_low_x, low_at = p_low_at, payout_usd = pay, settled_at = now() where id = p_id;
  return jsonb_build_object('settled', true, 'status', st, 'payout_usd', pay);
end $$;

-- Moves one paid claim from the Insurance wallet to the same user's main balance.
create or replace function public.demo_shield_move(p_user uuid, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s public.demo_shields;
  acc public.demo_accounts;
begin
  select * into s from public.demo_shields where id = p_id and user_id = p_user for update;
  if not found then raise exception 'no such claim'; end if;
  if s.status <> 'paid' then raise exception 'not a paid claim'; end if;
  if s.moved_at is not null then raise exception 'already moved'; end if;
  select * into acc from public.demo_accounts where user_id = p_user for update;
  if not found or acc.resets <> s.round then raise exception 'account was reset'; end if;
  update public.demo_accounts set cash_usd = cash_usd + s.payout_usd where user_id = p_user;
  update public.demo_shields set moved_at = now() where id = p_id;
  return jsonb_build_object('moved_usd', s.payout_usd, 'cash_usd', acc.cash_usd + s.payout_usd);
end $$;

revoke execute on function public.demo_shield_settle(bigint, boolean, numeric, bigint) from public, anon, authenticated;
revoke execute on function public.demo_shield_move(uuid, bigint) from public, anon, authenticated;
