-- =====================================================================
--  Cabin Crew Assessment: video storage setup (step 2 of 3)
--
--  How to use: SQL Editor → New query → paste ALL of this → Run.
--  Run step 1 first. Safe to run again.
--
--  Makes a PRIVATE storage bucket called "answers". Nobody can open a
--  video by guessing its address. Graders get a short-lived link only
--  after they log in. Videos are kept for good: nobody can delete them
--  from the site.
--
--  Files are saved as:  <candidate id>/<attempt id>/<answer id>.mp4
-- =====================================================================

-- 50 MB per video (the most the free plan allows), video files only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('answers', 'answers', false, 52428800, array['video/mp4', 'video/webm'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Candidate: may only ADD files, only in her own folder, only for an
-- attempt of hers that isn't finished. She can't replace or delete files.
drop policy if exists "answers: candidate uploads own" on storage.objects;
create policy "answers: candidate uploads own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'answers'
    and public.is_candidate()
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.attempts a
       where a.id::text = (storage.foldername(name))[2]
         and a.candidate_id = (select auth.uid())
         and a.finished_at is null)
  );

-- Graders: may watch every video.
drop policy if exists "answers: graders read" on storage.objects;
create policy "answers: graders read" on storage.objects
  for select to authenticated
  using (bucket_id = 'answers' and public.is_grader());

-- Candidate: may watch her own videos ONLY if settings.candidate_can_rewatch is on.
drop policy if exists "answers: candidate rewatches own if allowed" on storage.objects;
create policy "answers: candidate rewatches own if allowed" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'answers'
    and public.setting_rewatch()
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Nobody who logs in to the site can delete or replace a video: there is
-- no delete or update rule, so the videos stay here for good. (An earlier
-- version let graders delete them; this removes that.) Only you, as owner
-- of the Supabase project, could remove a file from the dashboard.
drop policy if exists "answers: graders delete" on storage.objects;

select 'Video storage ready. Now create the 3 accounts and run 3-add-people.sql.' as next_step;
