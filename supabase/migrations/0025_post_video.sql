-- Videos on posts: one short clip (MP4 or WebM, up to 30 MB) per post, stored like
-- pictures in "profile-media" under the user's own folder. Pictures are still resized in
-- the browser before upload; the larger limit is for clips.

update storage.buckets
set file_size_limit = 31457280,
    allowed_mime_types = array['image/webp', 'image/png', 'image/jpeg', 'video/mp4', 'video/webm']
where id = 'profile-media';

alter table public.posts add column if not exists video_url text not null default '' check (length(video_url) <= 400);
