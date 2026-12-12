-- =====================================================================
--  Cabin Crew Assessment: Settings tab and deleting old videos
--
--  Paste into SQL Editor → New query → Run. It should say
--  "Settings and video storage are ready."  Safe to run again.
--
--  After this, the grader page has a Settings tab:
--   - on/off switches (rewatching, feedback, retakes, break screen...)
--   - how much video storage is used, and a button to delete the
--     videos of a finished round. Scores, comments and tips stay.
-- =====================================================================

-- The grader changes the switches. Only these keys can be changed.
create or replace function public.save_settings(p jsonb)
returns json language plpgsql security definer set search_path = ''
as $$
declare s public.settings;
begin
  if not public.is_grader() then
    raise exception 'Only the grader can change settings' using errcode = '42501';
  end if;
  if p ? 'score_max' and (jsonb_typeof(p->'score_max') <> 'number'
      or (p->>'score_max')::numeric not between 1 and 100
      or (p->>'score_max')::numeric <> trunc((p->>'score_max')::numeric)) then
    raise exception 'The top score must be a whole number from 1 to 100';
  end if;
  if exists (select 1 from jsonb_each(p) e
             where e.key in ('candidate_can_rewatch', 'candidate_sees_grades', 'allow_retakes',
                             'breather_after_each', 'hide_question_while_answering')
               and jsonb_typeof(e.value) <> 'boolean') then
    raise exception 'Switches must be on or off';
  end if;
  update public.settings set
    candidate_can_rewatch         = coalesce((p->>'candidate_can_rewatch')::boolean, candidate_can_rewatch),
    candidate_sees_grades         = coalesce((p->>'candidate_sees_grades')::boolean, candidate_sees_grades),
    allow_retakes                 = coalesce((p->>'allow_retakes')::boolean, allow_retakes),
    breather_after_each           = coalesce((p->>'breather_after_each')::boolean, breather_after_each),
    hide_question_while_answering = coalesce((p->>'hide_question_while_answering')::boolean, hide_question_while_answering),
    score_max                     = coalesce((p->>'score_max')::int, score_max)
  where id = 1
  returning * into s;
  return row_to_json(s);
end $$;

-- Video storage used, per round (only videos that are still there).
create or replace function public.video_storage()
returns table (attempt_id uuid, round int, started_at timestamptz, finished_at timestamptz,
               videos int, bytes bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_grader() then
    raise exception 'Only the grader can see this' using errcode = '42501';
  end if;
  return query
    select a.id, a.round, a.started_at, a.finished_at, count(o.id)::int,
           coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0)::bigint
      from public.attempts a
      join public.answers x on x.attempt_id = a.id
      join storage.objects o on o.bucket_id = 'answers' and o.name = x.video_path
     group by a.id, a.round, a.started_at, a.finished_at
     order by a.started_at;
end $$;

-- Everything in the video bucket, in bytes (the free plan allows 1 GB).
create or replace function public.video_storage_total()
returns bigint language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_grader() then
    raise exception 'Only the grader can see this' using errcode = '42501';
  end if;
  return (select coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0)::bigint
            from storage.objects o where o.bucket_id = 'answers');
end $$;

-- The grader may delete videos (the site only offers finished rounds).
drop policy if exists "answers: grader deletes old videos" on storage.objects;
create policy "answers: grader deletes old videos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'answers' and public.is_grader());

-- After deleting, mark those answers "video deleted". Only marks videos
-- that are really gone, so nothing is marked by mistake.
create or replace function public.mark_videos_deleted(p_paths text[])
returns int language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  if not public.is_grader() then
    raise exception 'Only the grader can do this' using errcode = '42501';
  end if;
  update public.answers x set video_deleted_at = now()
   where x.video_path = any(p_paths)
     and x.video_deleted_at is null
     and not exists (select 1 from storage.objects o where o.bucket_id = 'answers' and o.name = x.video_path);
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.save_settings(jsonb), public.video_storage(),
  public.video_storage_total(), public.mark_videos_deleted(text[])
  from public, anon, authenticated;
grant execute on function public.save_settings(jsonb), public.video_storage(),
  public.video_storage_total(), public.mark_videos_deleted(text[])
  to authenticated;

select 'Settings and video storage are ready.' as result;
