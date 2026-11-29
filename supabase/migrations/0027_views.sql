-- Views: how many people saw a trader's profile (each viewer once a day, counted, never
-- named) and how many saw each post (each signed-in viewer once). Written and read by
-- the gateway with the service role (social.rs, posts.rs).

create table if not exists public.profile_views (
  owner uuid not null references auth.users (id) on delete cascade,
  viewer uuid not null references auth.users (id) on delete cascade,
  day date not null default ((now() at time zone 'utc')::date),
  primary key (owner, viewer, day)
);
create index if not exists profile_views_owner_day on public.profile_views (owner, day);

alter table public.posts add column if not exists views int not null default 0;

create table if not exists public.post_views (
  post_id bigint not null references public.posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- The count kept on the post.
create or replace function public.post_view_count() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.posts set views = views + 1 where id = new.post_id;
  return null;
end $$;
drop trigger if exists post_views_count on public.post_views;
create trigger post_views_count after insert on public.post_views for each row execute function public.post_view_count();

alter table public.profile_views enable row level security;
alter table public.post_views enable row level security;
revoke all on public.profile_views, public.post_views from anon, authenticated;
revoke execute on function public.post_view_count() from public, anon, authenticated;

-- A post shared to a story ("Add to your story" on a post).
alter table public.stories add column if not exists post_id bigint references public.posts (id) on delete cascade;
