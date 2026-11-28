-- Kixo social, part 2: more profile links and a longer bio, posts (For You: text, a
-- picture, a coin, replies, reposts and quote posts, a call attached), likes, reports, and
-- stories that last 24 hours. Everything is read and written by the gateway with the
-- service role (posts.rs); nothing is open to the browser directly.
-- Pictures go in the existing "profile-media" bucket, under each user's own folder.

-- Profile: a longer bio and more links (the gateway checks each format too).
alter table public.trader_profiles drop constraint if exists trader_profiles_bio_check;
alter table public.trader_profiles add constraint trader_profiles_bio_check check (length(bio) <= 280);
alter table public.trader_profiles add column if not exists discord text not null default '' check (discord = '' or discord ~ '^([A-Za-z0-9_.]{2,32}|gg/[A-Za-z0-9-]{2,32})$');
alter table public.trader_profiles add column if not exists youtube text not null default '' check (youtube = '' or youtube ~ '^[A-Za-z0-9_.-]{3,30}$');
alter table public.trader_profiles add column if not exists tiktok text not null default '' check (tiktok = '' or tiktok ~ '^[A-Za-z0-9_.]{2,24}$');
alter table public.trader_profiles add column if not exists website text not null default '' check (website = '' or (website ~ '^https://[^\s]+$' and length(website) <= 100));

-- Posts. A reply has reply_to; a repost has repost_of and no body; a quote post has both
-- repost_of and a body. A call made with the post is linked by callout_id.
create table if not exists public.posts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null default '' check (length(body) <= 500),
  image_url text not null default '' check (length(image_url) <= 400),
  mint text check (mint is null or mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  reply_to bigint references public.posts (id) on delete cascade,
  repost_of bigint references public.posts (id) on delete cascade,
  callout_id bigint references public.callouts (id) on delete set null,
  likes int not null default 0,
  replies int not null default 0,
  reposts int not null default 0,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists posts_new on public.posts (created_at desc) where not hidden;
create index if not exists posts_by_user on public.posts (user_id, created_at desc);
create index if not exists posts_replies on public.posts (reply_to, created_at) where reply_to is not null;
create index if not exists posts_reposts on public.posts (repost_of) where repost_of is not null;
-- One plain repost of a post per user (quote posts are not limited).
create unique index if not exists posts_one_repost on public.posts (user_id, repost_of) where repost_of is not null and body = '';

create table if not exists public.post_likes (
  post_id bigint not null references public.posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists post_likes_by_user on public.post_likes (user_id, created_at desc);

create table if not exists public.post_reports (
  post_id bigint not null references public.posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  reason text not null default '' check (length(reason) <= 200),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- Counts kept on the post, so lists never count rows.
create or replace function public.post_counts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'post_likes' then
    update public.posts set likes = greatest(likes + (case when tg_op = 'INSERT' then 1 else -1 end), 0)
      where id = coalesce(new.post_id, old.post_id);
  elsif tg_op = 'INSERT' then
    if new.reply_to is not null then update public.posts set replies = replies + 1 where id = new.reply_to; end if;
    if new.repost_of is not null then update public.posts set reposts = reposts + 1 where id = new.repost_of; end if;
  else
    if old.reply_to is not null then update public.posts set replies = greatest(replies - 1, 0) where id = old.reply_to; end if;
    if old.repost_of is not null then update public.posts set reposts = greatest(reposts - 1, 0) where id = old.repost_of; end if;
  end if;
  return null;
end $$;
drop trigger if exists post_likes_count on public.post_likes;
create trigger post_likes_count after insert or delete on public.post_likes for each row execute function public.post_counts();
drop trigger if exists posts_count on public.posts;
create trigger posts_count after insert or delete on public.posts for each row execute function public.post_counts();

-- Stories: a picture (or a line of text) for 24 hours, with who has seen it.
create table if not exists public.stories (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  image_url text not null default '' check (length(image_url) <= 400),
  body text not null default '' check (length(body) <= 200),
  mint text check (mint is null or mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);
create index if not exists stories_live on public.stories (expires_at desc) where not hidden;
create index if not exists stories_by_user on public.stories (user_id, created_at desc);

create table if not exists public.story_views (
  story_id bigint not null references public.stories (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (story_id, user_id)
);

alter table public.posts enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_reports enable row level security;
alter table public.stories enable row level security;
alter table public.story_views enable row level security;
revoke all on public.posts, public.post_likes, public.post_reports, public.stories, public.story_views from anon, authenticated;
revoke execute on function public.post_counts() from public, anon, authenticated;
