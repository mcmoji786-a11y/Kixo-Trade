-- Kixo chat: direct messages between traders (gateway messages.rs). Each pair has one
-- conversation; a first message from someone the receiver does not follow waits under
-- Requests until it is accepted or answered. Messages carry text, a picture, a coin or a
-- shared post, can reply to another message, be hearted by the other person and be unsent.
-- Users choose who may message them (everyone, people they follow, nobody), block people
-- and report messages. Everything goes through the gateway with the service role.

alter table public.trader_profiles add column if not exists dm_from text not null default 'everyone' check (dm_from in ('everyone', 'following', 'nobody'));

create table if not exists public.conversations (
  id bigint generated always as identity primary key,
  -- The two people, smaller id first, so a pair has one conversation.
  a uuid not null references auth.users (id) on delete cascade,
  b uuid not null references auth.users (id) on delete cascade,
  started_by uuid not null references auth.users (id) on delete cascade,
  -- The other person accepted (or answered): no longer a request.
  accepted boolean not null default false,
  last_at timestamptz not null default now(),
  last_body text not null default '',
  last_from uuid,
  a_read_at timestamptz not null default 'epoch',
  b_read_at timestamptz not null default 'epoch',
  -- "Delete chat" hides everything before this time for that person only.
  a_cleared_at timestamptz not null default 'epoch',
  b_cleared_at timestamptz not null default 'epoch',
  created_at timestamptz not null default now(),
  check (a < b),
  unique (a, b)
);
create index if not exists conversations_a on public.conversations (a, last_at desc);
create index if not exists conversations_b on public.conversations (b, last_at desc);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  conversation_id bigint not null references public.conversations (id) on delete cascade,
  sender uuid not null references auth.users (id) on delete cascade,
  body text not null default '' check (length(body) <= 1000),
  image_url text not null default '' check (length(image_url) <= 400),
  mint text check (mint is null or mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  post_id bigint references public.posts (id) on delete set null,
  reply_to bigint references public.messages (id) on delete set null,
  hearted boolean not null default false,
  unsent boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists messages_by_conversation on public.messages (conversation_id, id desc);

create table if not exists public.user_blocks (
  blocker uuid not null references auth.users (id) on delete cascade,
  blocked uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked)
);

create table if not exists public.message_reports (
  message_id bigint not null references public.messages (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  reason text not null default '' check (length(reason) <= 200),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

-- The conversation's latest line, kept with it so the inbox never reads every message.
create or replace function public.conversation_last() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.conversations
  set last_at = new.created_at,
      last_from = new.sender,
      last_body = case
        when new.body <> '' then left(new.body, 140)
        when new.image_url <> '' then 'Sent a picture'
        when new.post_id is not null then 'Shared a post'
        when new.mint is not null then 'Shared a coin'
        else '' end
  where id = new.conversation_id;
  return null;
end $$;
drop trigger if exists messages_last on public.messages;
create trigger messages_last after insert on public.messages for each row execute function public.conversation_last();

alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.user_blocks enable row level security;
alter table public.message_reports enable row level security;
revoke all on public.conversations, public.messages, public.user_blocks, public.message_reports from anon, authenticated;
revoke execute on function public.conversation_last() from public, anon, authenticated;
