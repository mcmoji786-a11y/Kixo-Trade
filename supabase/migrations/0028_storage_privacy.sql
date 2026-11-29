-- Security review 2026-11-29: the "profile media read" policy let anyone with the public
-- (anon) key LIST the profile-media bucket, which shows every user's id (the folder names)
-- and their file names. Pictures are served by their public URL, which needs no policy, so
-- listing is narrowed to each signed-in user's own folder (uploads with upsert still need
-- to read their own objects).

drop policy if exists "profile media read" on storage.objects;
create policy "profile media read own" on storage.objects for select to authenticated
  using (bucket_id = 'profile-media' and (storage.foldername(name))[1] = auth.uid()::text);
