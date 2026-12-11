-- =====================================================================
--  Cabin Crew Assessment: database setup (step 1 of 3)
--
--  How to use: Supabase dashboard → SQL Editor → New query →
--  paste ALL of this file → click Run. You should see "Success".
--  It is safe to run again later (it won't delete your data).
--
--  What it makes:
--    profiles   who is the candidate and who is a grader
--    settings   on/off switches for the decisions that are still open
--    questions  the questions and their timers (only graders can read them)
--    attempts   each time the candidate takes the assessment
--    answers    one row per question she answered (time taken, video file)
--    grades     score + comment, one per grader per answer
--  Plus the server functions the website calls, and the security rules
--  (Row Level Security) that decide who can see what.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  role         text not null check (role in ('candidate', 'grader')),
  display_name text not null default ''
);

-- One row of switches. Change them in Table Editor → settings.
create table if not exists public.settings (
  id                    int primary key default 1 check (id = 1),
  candidate_can_rewatch boolean not null default false, -- can she watch her own answers after sending them?
  candidate_sees_grades boolean not null default true,  -- can she see scores, comments and tips?
  allow_retakes         boolean not null default true,  -- can she take the assessment more than once?
  score_max             int not null default 10 check (score_max between 1 and 100)
);
-- Added later: a break screen after each question where she can watch
-- her answer back and taps Next when she's ready.
alter table public.settings add column if not exists breather_after_each boolean not null default true;
-- She sees the score, comment and improvement tips for each answer.
alter table public.settings alter column candidate_sees_grades set default true;
-- Added later: hide the question while she records her answer.
alter table public.settings add column if not exists hide_question_while_answering boolean not null default true;
insert into public.settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.questions (
  id             bigint generated always as identity primary key,
  position       int not null default 0,          -- order: smaller numbers come first
  text           text not null,
  prep_seconds   int not null default 140 check (prep_seconds between 0 and 600),   -- reading time (2:20)
  answer_seconds int not null default 80 check (answer_seconds between 5 and 1800), -- answer time limit (1:20)
  is_practice    boolean not null default false,  -- the practice question (not marked, not uploaded)
  active         boolean not null default true,   -- untick to hide a question without deleting it
  created_at     timestamptz not null default now()
);

create table if not exists public.attempts (
  id           uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references auth.users(id) on delete cascade,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);

create table if not exists public.answers (
  id               uuid primary key default gen_random_uuid(),
  attempt_id       uuid not null references public.attempts(id) on delete cascade,
  question_id      bigint references public.questions(id) on delete set null,
  number           int not null,
  question_text    text not null,    -- copy of the question as she saw it
  prep_seconds     int not null,
  answer_seconds   int not null,
  shown_at         timestamptz not null default now(), -- server time when the question was first shown
  times_shown      int not null default 1,             -- more than 1 = she reloaded the page on this question
  submitted_at     timestamptz,                        -- server time when the answer was sent
  seconds_taken    numeric(7,1),
  timed_out        boolean,
  video_path       text,
  video_type       text,
  upload_failed    boolean not null default false,
  video_deleted_at timestamptz,
  unique (attempt_id, question_id)
);

create table if not exists public.grades (
  answer_id  uuid not null references public.answers(id) on delete cascade,
  grader_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  score      int check (score between 0 and 100),
  comment    text not null default '',
  updated_at timestamptz not null default now(),
  primary key (answer_id, grader_id)
);

-- Default timing: 2:20 to read the question, then 1:20 to answer (question hidden).
alter table public.questions alter column prep_seconds   set default 140;
alter table public.questions alter column answer_seconds set default 80;

-- Added later: questions come in rounds. Graders add a round (up to 8
-- questions) on the grader page. Each new attempt takes the next round
-- she hasn't finished yet, so it carries on in order.
alter table public.questions add column if not exists round int not null default 1;
alter table public.attempts  add column if not exists round int;

-- Added later: graders write how she can improve, next to the comment.
alter table public.grades add column if not exists improvement text not null default '';

-- Added later: how often and how long she left the site (switched app,
-- minimised it, locked the phone) while the question was open.
alter table public.answers add column if not exists away_count   int          not null default 0;
alter table public.answers add column if not exists away_seconds numeric(7,1) not null default 0;

-- Added later: multiple-choice questions. A question is either 'video'
-- (she talks to the camera) or 'mcq' (she taps one of 2 to 6 options).
-- The right option lives only in questions, which she can't read. Her
-- answer row gets the right option copied in only once she has answered.
alter table public.questions add column if not exists kind text not null default 'video';
alter table public.questions add column if not exists options text[];
alter table public.questions add column if not exists correct_option int;
alter table public.answers   add column if not exists kind text not null default 'video';
alter table public.answers   add column if not exists options text[];
alter table public.answers   add column if not exists chosen_option int;
alter table public.answers   add column if not exists correct_option int;
alter table public.answers   add column if not exists is_correct boolean;
-- A video answer is capped at 4 minutes so the file stays under the 50 MB
-- upload limit. (not valid: older rows are left as they are.)
do $$ begin
  alter table public.questions add constraint questions_video_time_ok
    check (kind = 'mcq' or is_practice or answer_seconds <= 240) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.questions add constraint questions_kind_ok check (kind in ('video', 'mcq'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.questions add constraint questions_mcq_ok check (
    kind = 'video' or (options is not null and array_length(options, 1) between 2 and 6
                       and correct_option between 0 and array_length(options, 1) - 1));
exception when duplicate_object then null; end $$;

create index if not exists attempts_candidate_idx on public.attempts (candidate_id);
create index if not exists answers_attempt_idx    on public.answers (attempt_id);


-- ---------------------------------------------------------------------
-- 2. Helper functions used by the security rules
--    (security definer = they run with owner rights, so they can read
--     profiles/settings without opening those tables to everyone)
-- ---------------------------------------------------------------------

create or replace function public.my_role()
returns text language sql stable security definer set search_path = ''
as $$ select p.role from public.profiles p where p.id = (select auth.uid()) $$;

create or replace function public.is_grader()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(public.my_role() = 'grader', false) $$;

create or replace function public.is_candidate()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(public.my_role() = 'candidate', false) $$;

create or replace function public.setting_rewatch()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((select s.candidate_can_rewatch from public.settings s where s.id = 1), false) $$;

create or replace function public.setting_sees_grades()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((select s.candidate_sees_grades from public.settings s where s.id = 1), false) $$;

create or replace function public.owns_attempt(p_attempt uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.attempts a
                     where a.id = p_attempt and a.candidate_id = (select auth.uid())) $$;


-- ---------------------------------------------------------------------
-- 3. Who may touch which table (Row Level Security)
--    Not logged in: nothing at all.
--    Candidate: only her own attempts; never the questions list;
--               her answers/grades only if the settings switches allow.
--    Graders: read everything, write their own grades.
-- ---------------------------------------------------------------------

alter table public.profiles  enable row level security;
alter table public.settings  enable row level security;
alter table public.questions enable row level security;
alter table public.attempts  enable row level security;
alter table public.answers   enable row level security;
alter table public.grades    enable row level security;

-- Start from zero access, then give back only what is needed.
revoke all on public.profiles, public.settings, public.questions,
              public.attempts, public.answers, public.grades
  from anon, authenticated;

grant select on public.profiles, public.settings, public.questions,
                public.attempts, public.answers, public.grades
  to authenticated;
grant insert, update, delete on public.grades to authenticated;
-- Videos are kept for good: nobody can change or clear an answer's video.
revoke update on public.answers from anon, authenticated;

-- profiles
drop policy if exists "profiles: own row or grader" on public.profiles;
create policy "profiles: own row or grader" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or public.is_grader());

-- settings (just on/off switches; any of the 3 accounts may read them)
drop policy if exists "settings: people with a role" on public.settings;
create policy "settings: people with a role" on public.settings
  for select to authenticated
  using (public.my_role() is not null);

-- questions: graders only. The candidate gets one question at a time
-- through next_question() below, so she can't read ahead.
drop policy if exists "questions: graders read" on public.questions;
create policy "questions: graders read" on public.questions
  for select to authenticated
  using (public.is_grader());

-- attempts
drop policy if exists "attempts: own or grader" on public.attempts;
create policy "attempts: own or grader" on public.attempts
  for select to authenticated
  using (candidate_id = (select auth.uid()) or public.is_grader());

-- answers
drop policy if exists "answers: graders read" on public.answers;
create policy "answers: graders read" on public.answers
  for select to authenticated
  using (public.is_grader());

drop policy if exists "answers: candidate reads own if allowed" on public.answers;
create policy "answers: candidate reads own if allowed" on public.answers
  for select to authenticated
  using (public.owns_attempt(attempt_id)
         and (public.setting_rewatch() or public.setting_sees_grades()));

-- (An earlier version let graders mark videos as deleted. Removed: videos are kept.)
drop policy if exists "answers: graders mark videos deleted" on public.answers;

-- grades
drop policy if exists "grades: graders read all" on public.grades;
create policy "grades: graders read all" on public.grades
  for select to authenticated
  using (public.is_grader());

drop policy if exists "grades: candidate reads own if allowed" on public.grades;
create policy "grades: candidate reads own if allowed" on public.grades
  for select to authenticated
  using (public.setting_sees_grades()
         and exists (select 1 from public.answers x
                     where x.id = answer_id and public.owns_attempt(x.attempt_id)));

drop policy if exists "grades: graders add own" on public.grades;
create policy "grades: graders add own" on public.grades
  for insert to authenticated
  with check (public.is_grader() and grader_id = (select auth.uid()));

drop policy if exists "grades: graders change own" on public.grades;
create policy "grades: graders change own" on public.grades
  for update to authenticated
  using (public.is_grader() and grader_id = (select auth.uid()))
  with check (public.is_grader() and grader_id = (select auth.uid()));

drop policy if exists "grades: graders remove own" on public.grades;
create policy "grades: graders remove own" on public.grades
  for delete to authenticated
  using (public.is_grader() and grader_id = (select auth.uid()));


-- ---------------------------------------------------------------------
-- 4. Server functions the candidate's page calls
-- ---------------------------------------------------------------------

-- The practice question (not secret, not marked). Returns null if none.
create or replace function public.practice_question()
returns json language plpgsql stable security definer set search_path = ''
as $$
declare q public.questions;
begin
  if public.my_role() is null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into q from public.questions
   where active and is_practice order by position, id limit 1;
  if not found then return null; end if;
  return json_build_object('text', q.text, 'prep_seconds', q.prep_seconds,
                           'answer_seconds', q.answer_seconds);
end $$;

-- Start the real assessment, or carry on with an unfinished one.
-- The next round this candidate hasn't finished yet (null = none left).
create or replace function public.pending_round(p_uid uuid)
returns int language sql stable security definer set search_path = ''
as $$
  select min(q.round) from public.questions q
   where q.active and not q.is_practice
     and not exists (select 1 from public.attempts x
                      where x.candidate_id = p_uid and x.round = q.round
                        and x.finished_at is not null)
$$;

-- What the welcome screen should say: carry on, a new round is ready,
-- or nothing new yet.
create or replace function public.my_status()
returns json language plpgsql stable security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  a public.attempts;
  r int;
begin
  if not public.is_candidate() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into a from public.attempts
   where candidate_id = uid and finished_at is null order by started_at desc limit 1;
  r := coalesce(a.round, public.pending_round(uid));
  return json_build_object(
    'unfinished', a.id is not null,
    'round', r,
    'questions', (select count(*) from public.questions q
                   where q.active and not q.is_practice and q.round = r),
    -- video questions still to do in that round (0 means no camera needed)
    'videos', (select count(*) from public.questions q
                where q.active and not q.is_practice and q.round = r and q.kind = 'video'
                  and not exists (select 1 from public.answers x
                                   where x.attempt_id = a.id and x.question_id = q.id and x.submitted_at is not null)),
    'answered', (select count(*) from public.answers x
                  where x.attempt_id = a.id and x.submitted_at is not null),
    'any_questions', exists (select 1 from public.questions q where q.active and not q.is_practice),
    'rounds_done', (select count(distinct x.round) from public.attempts x
                     where x.candidate_id = uid and x.finished_at is not null),
    'retakes', coalesce((select s.allow_retakes from public.settings s where s.id = 1), false));
end $$;

create or replace function public.start_attempt()
returns json language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  a public.attempts;
  r int;
  resumed boolean := false;
begin
  if not public.is_candidate() then
    raise exception 'Only the candidate account can take the assessment.' using errcode = '42501';
  end if;
  -- Two phones pressing Start at the same moment still make one attempt.
  perform pg_advisory_xact_lock(hashtext('start_attempt:' || uid::text));

  select * into a from public.attempts
   where candidate_id = uid and finished_at is null
   order by started_at desc limit 1;

  if found then
    resumed := true;
  else
    -- The next round she hasn't finished yet.
    r := public.pending_round(uid);
    if r is null then
      if not exists (select 1 from public.questions q where q.active and not q.is_practice) then
        raise exception 'No questions have been added yet.' using errcode = 'P0001';
      end if;
      -- She has done every round. Retakes on: redo the newest round.
      if (select s.allow_retakes from public.settings s where s.id = 1) then
        select max(q.round) into r from public.questions q where q.active and not q.is_practice;
      else
        raise exception 'You have done all the questions for now. New ones will appear here once they are added.' using errcode = 'P0001';
      end if;
    end if;
    insert into public.attempts (candidate_id, round) values (uid, r) returning * into a;
  end if;

  return json_build_object(
    'attempt_id', a.id,
    'resumed', resumed,
    'answered', (select count(*) from public.answers x
                  where x.attempt_id = a.id and x.submitted_at is not null),
    'round', a.round,
    'videos', (select count(*) from public.questions q
                where q.active and not q.is_practice and q.kind = 'video'
                  and q.round is not distinct from a.round
                  and not exists (select 1 from public.answers x
                                   where x.attempt_id = a.id and x.question_id = q.id and x.submitted_at is not null)),
    'total', (select count(*) from public.answers x where x.attempt_id = a.id and x.question_id is not null)
           + (select count(*) from public.questions q
               where q.active and not q.is_practice and q.round is not distinct from a.round
                 and not exists (select 1 from public.answers x
                                  where x.attempt_id = a.id and x.question_id = q.id))
  );
end $$;

-- Give her the next question, and only that one. The server notes the
-- time it was shown. If she reloads the page in the middle of a question,
-- she gets the same question again and times_shown goes up, so graders
-- can see it happened.
create or replace function public.next_question(p_attempt uuid)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  a   public.attempts;
  ans public.answers;
  q   public.questions;
  n   int;
  total int;
begin
  select * into a from public.attempts
   where id = p_attempt and candidate_id = auth.uid()
   for update;
  if not found or not public.is_candidate() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if a.finished_at is not null then
    raise exception 'This attempt is already finished.' using errcode = 'P0001';
  end if;

  select * into ans from public.answers
   where attempt_id = p_attempt and submitted_at is null
   order by number limit 1;

  if found then
    update public.answers set times_shown = times_shown + 1
     where id = ans.id returning * into ans;
  else
    select * into q from public.questions qq
     where qq.active and not qq.is_practice and qq.round is not distinct from a.round
       and not exists (select 1 from public.answers x
                        where x.attempt_id = p_attempt and x.question_id = qq.id)
     order by qq.position, qq.id limit 1;
    if not found then
      return null;  -- no more questions
    end if;
    select count(*) + 1 into n from public.answers where attempt_id = p_attempt;
    insert into public.answers (attempt_id, question_id, number, question_text,
                                prep_seconds, answer_seconds, kind, options)
    values (p_attempt, q.id, n, q.text, q.prep_seconds, q.answer_seconds,
            q.kind, case when q.kind = 'mcq' then q.options end)
    returning * into ans;
  end if;

  select (select count(*) from public.answers x where x.attempt_id = p_attempt)
       + (select count(*) from public.questions qq
           where qq.active and not qq.is_practice and qq.round is not distinct from a.round
             and not exists (select 1 from public.answers x
                              where x.attempt_id = p_attempt and x.question_id = qq.id))
    into total;

  return json_build_object(
    'answer_id', ans.id, 'number', ans.number, 'total', total,
    'text', ans.question_text, 'prep_seconds', ans.prep_seconds,
    'answer_seconds', ans.answer_seconds, 'times_shown', ans.times_shown,
    'kind', ans.kind, 'options', ans.options);  -- never the right option
end $$;

-- Record an answer after its video has uploaded (or after she chose to
-- carry on without uploading). Calling it twice does no harm.
create or replace function public.submit_answer(
  p_answer uuid, p_seconds numeric, p_timed_out boolean,
  p_video_path text, p_video_type text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  ans public.answers;
  a   public.attempts;
  uid uuid := auth.uid();
begin
  select x.* into ans from public.answers x where x.id = p_answer for update;
  if not found then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into a from public.attempts where id = ans.attempt_id;
  if a.candidate_id is distinct from uid or not public.is_candidate() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if ans.submitted_at is not null then
    return;  -- already saved
  end if;
  if a.finished_at is not null then
    raise exception 'This attempt is already finished.' using errcode = 'P0001';
  end if;
  if ans.kind = 'mcq' then
    raise exception 'This is a multiple-choice question.' using errcode = '22023';
  end if;

  if p_video_path is not null then
    -- The file must be in her own folder for this attempt and answer,
    -- and it must really have been uploaded.
    if p_video_path !~ ('^' || uid::text || '/' || a.id::text || '/' || ans.id::text || '(-[0-9]+)?\.(mp4|webm)$') then
      raise exception 'Wrong video path' using errcode = '22023';
    end if;
    if not exists (select 1 from storage.objects o
                    where o.bucket_id = 'answers' and o.name = p_video_path) then
      raise exception 'The video has not been uploaded yet' using errcode = 'P0002';
    end if;
  end if;

  update public.answers set
    submitted_at  = now(),
    seconds_taken = greatest(0, least(coalesce(p_seconds, 0), answer_seconds)),
    timed_out     = coalesce(p_timed_out, false),
    video_path    = p_video_path,
    video_type    = case when p_video_type in ('video/mp4', 'video/webm') then p_video_type end,
    upload_failed = (p_video_path is null)
  where id = ans.id;
end $$;

-- Her phone reports how often and how long she has left the site while
-- this question was open. Numbers only ever go up, and the time away can't
-- be more than the time since the question first appeared.
create or replace function public.note_away(p_answer uuid, p_count int, p_seconds numeric)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  ans public.answers;
  a   public.attempts;
begin
  select x.* into ans from public.answers x where x.id = p_answer for update;
  if not found then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into a from public.attempts where id = ans.attempt_id;
  if a.candidate_id is distinct from auth.uid() or not public.is_candidate() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if ans.submitted_at is not null or a.finished_at is not null then
    return;  -- answer already saved: nothing more to note
  end if;
  update public.answers set
    away_count   = greatest(away_count, least(coalesce(p_count, 0), 10000)),
    away_seconds = greatest(away_seconds, least(coalesce(p_seconds, 0),
                     extract(epoch from now() - shown_at)::numeric, 99999))
  where id = ans.id;
end $$;

-- Graders add a new round of questions from the grader page.
-- Up to 20 at once (the page shows 8 boxes). Empty boxes are skipped.
create or replace function public.add_question_round(
  p_texts text[], p_prep_seconds int default 140, p_answer_seconds int default 80)
returns int language plpgsql security definer set search_path = ''
as $$
declare
  r int;
  t text;
  n int := 0;
begin
  if not public.is_grader() then
    raise exception 'Only graders can add questions.' using errcode = '42501';
  end if;
  if p_prep_seconds is null or p_prep_seconds not between 0 and 600
     or p_answer_seconds is null or p_answer_seconds not between 5 and 240 then
    raise exception 'Reading time must be 0 to 600 seconds and answer time 5 to 240 seconds.' using errcode = '22023';
  end if;
  if coalesce(array_length(p_texts, 1), 0) > 20 then
    raise exception 'Add at most 20 questions at a time.' using errcode = '22023';
  end if;
  lock table public.questions in share row exclusive mode;  -- two graders adding at once get separate rounds
  select coalesce(max(round), 0) + 1 into r from public.questions where not is_practice;
  foreach t in array coalesce(p_texts, '{}') loop
    t := btrim(coalesce(t, ''));
    continue when t = '';
    if length(t) > 2000 then
      raise exception 'A question is too long (2000 characters at most).' using errcode = '22023';
    end if;
    n := n + 1;
    insert into public.questions (round, position, text, prep_seconds, answer_seconds, is_practice, active)
    values (r, n, t, p_prep_seconds, p_answer_seconds, false, true);
  end loop;
  if n = 0 then
    raise exception 'Type at least one question.' using errcode = '22023';
  end if;
  return r;
end $$;

-- Graders fix a question's wording, or turn it off/on. Answers already
-- given keep the wording she saw.
create or replace function public.update_question(p_id bigint, p_text text, p_active boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_grader() then
    raise exception 'Only graders can change questions.' using errcode = '42501';
  end if;
  if btrim(coalesce(p_text, '')) = '' or length(p_text) > 2000 then
    raise exception 'The question can''t be empty (2000 characters at most).' using errcode = '22023';
  end if;
  update public.questions set text = btrim(p_text), active = coalesce(p_active, active)
   where id = p_id;
  if not found then raise exception 'Question not found.' using errcode = 'P0002'; end if;
end $$;

-- Finish the attempt. Returns how many of its videos didn't arrive, so
-- her phone can remind her (even if she reloaded the page on the way).
drop function if exists public.finish_attempt(uuid);
create or replace function public.finish_attempt(p_attempt uuid)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_candidate() or not public.owns_attempt(p_attempt) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.attempts set finished_at = now()
   where id = p_attempt and finished_at is null;
  return json_build_object('missing_videos',
    (select count(*) from public.answers x where x.attempt_id = p_attempt and x.upload_failed));
end $$;



-- Save a multiple-choice answer. p_choice is the option she tapped
-- (0 = first), or null if time ran out first. Marked on the server.
create or replace function public.submit_mcq(
  p_answer uuid, p_choice int, p_seconds numeric, p_timed_out boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  ans public.answers;
  a   public.attempts;
  q   public.questions;
begin
  select x.* into ans from public.answers x where x.id = p_answer for update;
  if not found then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into a from public.attempts where id = ans.attempt_id;
  if a.candidate_id is distinct from auth.uid() or not public.is_candidate() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if ans.submitted_at is not null then
    return;  -- already saved: her first answer stands
  end if;
  if a.finished_at is not null then
    raise exception 'This attempt is already finished.' using errcode = 'P0001';
  end if;
  if ans.kind <> 'mcq' then
    raise exception 'This is not a multiple-choice question.' using errcode = '22023';
  end if;
  if p_choice is not null and (p_choice < 0 or p_choice >= coalesce(array_length(ans.options, 1), 0)) then
    raise exception 'That option doesn''t exist.' using errcode = '22023';
  end if;
  select * into q from public.questions where id = ans.question_id;
  update public.answers set
    submitted_at   = now(),
    seconds_taken  = greatest(0, least(coalesce(p_seconds, 0), answer_seconds)),
    timed_out      = coalesce(p_timed_out, false) or p_choice is null,
    chosen_option  = p_choice,
    correct_option = q.correct_option,
    is_correct     = (p_choice is not null and p_choice = q.correct_option),
    upload_failed  = false
  where id = ans.id;
end $$;

-- Check one multiple-choice question's options (used when adding/editing).
create or replace function public.check_mcq(p_options text[], p_correct int)
returns text[] language plpgsql immutable set search_path = ''
as $$
declare
  o text;
  out text[] := '{}';
begin
  foreach o in array coalesce(p_options, '{}') loop
    o := btrim(coalesce(o, ''));
    continue when o = '';
    if length(o) > 300 then
      raise exception 'An option is too long (300 characters at most).' using errcode = '22023';
    end if;
    out := out || o;
  end loop;
  if coalesce(array_length(out, 1), 0) not between 2 and 6 then
    raise exception 'A multiple-choice question needs 2 to 6 options.' using errcode = '22023';
  end if;
  if p_correct is null or p_correct < 0 or p_correct >= array_length(out, 1) then
    raise exception 'Pick which option is right.' using errcode = '22023';
  end if;
  return out;
end $$;

-- Graders add a round that can mix video and multiple-choice questions.
-- p_items is a list like:
--   [{"kind":"video","text":"..."},
--    {"kind":"mcq","text":"...","options":["a","b","c"],"correct":1}]
-- "correct" counts from 0 among the options that aren't empty.
create or replace function public.add_round(
  p_items jsonb, p_prep_seconds int default 140, p_answer_seconds int default 80,
  p_mcq_seconds int default 60)
returns int language plpgsql security definer set search_path = ''
as $$
declare
  r int;
  it jsonb;
  t text;
  k text;
  opts text[];
  corr int;
  raw_opts text[];
  raw_corr int;
  i int;
  n int := 0;
begin
  if not public.is_grader() then
    raise exception 'Only graders can add questions.' using errcode = '42501';
  end if;
  if p_prep_seconds is null or p_prep_seconds not between 0 and 600
     or p_answer_seconds is null or p_answer_seconds not between 5 and 240
     or p_mcq_seconds is null or p_mcq_seconds not between 5 and 600 then
    raise exception 'Times must be: reading 0 to 600 seconds, video answer 5 to 240 seconds, multiple choice 5 to 600 seconds.' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Type at least one question.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 20 then
    raise exception 'Add at most 20 questions at a time.' using errcode = '22023';
  end if;
  lock table public.questions in share row exclusive mode;  -- two graders adding at once get separate rounds
  select coalesce(max(round), 0) + 1 into r from public.questions where not is_practice;
  for it in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(it) <> 'object' then continue; end if;
    t := btrim(coalesce(it->>'text', ''));
    continue when t = '';
    if length(t) > 2000 then
      raise exception 'A question is too long (2000 characters at most).' using errcode = '22023';
    end if;
    k := coalesce(it->>'kind', 'video');
    if k not in ('video', 'mcq') then
      raise exception 'Unknown question type.' using errcode = '22023';
    end if;
    n := n + 1;
    if k = 'mcq' then
      if jsonb_typeof(it->'options') <> 'array' then
        raise exception 'Question % needs its options.', n using errcode = '22023';
      end if;
      select coalesce(array_agg(v), '{}') into raw_opts from jsonb_array_elements_text(it->'options') v;
      raw_corr := case when jsonb_typeof(it->'correct') = 'number' then (it->>'correct')::int end;
      -- "correct" points at the raw list (empty boxes included); move it past skipped boxes.
      corr := null;
      if raw_corr is not null and raw_corr between 0 and coalesce(array_length(raw_opts, 1), 0) - 1
         and btrim(coalesce(raw_opts[raw_corr + 1], '')) <> '' then
        corr := 0;
        for i in 1 .. raw_corr loop
          if btrim(coalesce(raw_opts[i], '')) <> '' then corr := corr + 1; end if;
        end loop;
      end if;
      begin
        opts := public.check_mcq(raw_opts, corr);
      exception when sqlstate '22023' then
        raise exception 'Question %: %', n, sqlerrm using errcode = '22023';
      end;
      insert into public.questions (round, position, text, prep_seconds, answer_seconds, is_practice, active, kind, options, correct_option)
      values (r, n, t, 0, p_mcq_seconds, false, true, 'mcq', opts, corr);
    else
      insert into public.questions (round, position, text, prep_seconds, answer_seconds, is_practice, active, kind)
      values (r, n, t, p_prep_seconds, p_answer_seconds, false, true, 'video');
    end if;
  end loop;
  if n = 0 then
    raise exception 'Type at least one question.' using errcode = '22023';
  end if;
  return r;
end $$;

-- Graders change a multiple-choice question's options or right answer.
-- Answers already given keep what she saw and how it was marked.
create or replace function public.update_mcq(p_id bigint, p_options text[], p_correct int)
returns void language plpgsql security definer set search_path = ''
as $$
declare opts text[];
begin
  if not public.is_grader() then
    raise exception 'Only graders can change questions.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.questions where id = p_id and kind = 'mcq') then
    raise exception 'Question not found.' using errcode = 'P0002';
  end if;
  opts := public.check_mcq(p_options, p_correct);
  if array_length(opts, 1) <> coalesce(array_length(p_options, 1), 0) then
    raise exception 'Leave no option empty.' using errcode = '22023';
  end if;
  update public.questions set options = opts, correct_option = p_correct where id = p_id;
end $$;

-- Used by the video storage rules (step 2): a file may only be added for
-- an attempt of hers that isn't finished, named after a question of that
-- attempt that she hasn't sent yet: <her id>/<attempt id>/<answer id>-<time>.mp4
create or replace function public.video_upload_allowed(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.is_candidate() and exists (
    select 1 from public.attempts a
      join public.answers x on x.attempt_id = a.id
     where a.candidate_id = auth.uid()
       and a.finished_at is null
       and x.submitted_at is null
       and p_name ~ ('^' || auth.uid()::text || '/' || a.id::text || '/' || x.id::text || '(-[0-9]+)?\.(mp4|webm)$'))
$$;

-- Added later: graders also rate five skills, 1 to 5 each (all optional),
-- and she scores her own video answers before she sees any marks.
alter table public.grades  add column if not exists skills jsonb not null default '{}'::jsonb;
alter table public.answers add column if not exists self_score int;

-- A score can't be above the top score in settings, and skill ratings
-- must be one of the five skills with a whole number from 1 to 5.
create or replace function public.check_score()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.score is not null and new.score > coalesce((select score_max from public.settings where id = 1), 10) then
    raise exception 'That score is above the top score.' using errcode = '22023';
  end if;
  if new.skills is null or jsonb_typeof(new.skills) <> 'object' or exists (
       select 1 from jsonb_each(new.skills) e
        where e.key not in ('eye_contact', 'smile', 'confidence', 'english', 'content')
           or jsonb_typeof(e.value) <> 'number'
           or e.value::text !~ '^[1-5]$') then
    raise exception 'Skill ratings must be 1 to 5.' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.check_score() from public, anon, authenticated;
drop trigger if exists grades_score_ok on public.grades;
create trigger grades_score_ok before insert or update of score, skills on public.grades
  for each row execute function public.check_score();

-- She scores her own video answer. Only while the round is still open and
-- before any grader has marked that answer, so it's her honest guess.
-- A null score clears it.
create or replace function public.set_self_score(p_answer uuid, p_score int)
returns void language plpgsql security definer set search_path = ''
as $$
declare ans record; top int;
begin
  if not public.is_candidate() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select x.id, x.kind, a.finished_at, a.candidate_id into ans
    from public.answers x join public.attempts a on a.id = x.attempt_id
   where x.id = p_answer
   for update of x;
  if not found or ans.candidate_id <> auth.uid() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if ans.kind = 'mcq' then
    raise exception 'Multiple-choice answers are marked automatically.' using errcode = '22023';
  end if;
  if ans.finished_at is not null then
    raise exception 'This round is finished, so your own score is locked.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grades g where g.answer_id = p_answer) then
    raise exception 'A grader has already marked this answer, so your own score is locked.' using errcode = '22023';
  end if;
  top := coalesce((select s.score_max from public.settings s where s.id = 1), 10);
  if p_score is not null and (p_score < 0 or p_score > top) then
    raise exception 'Pick a score from 0 to %.', top using errcode = '22023';
  end if;
  update public.answers set self_score = p_score where id = p_answer;
end $$;

-- ---------------------------------------------------------------------
-- 5. Owner-only helper: give an account its role.
--    Only works from this SQL Editor, never from the website.
--    Example:  select public.assign_role('her@email.com', 'candidate', 'Ritika');
-- ---------------------------------------------------------------------
create or replace function public.assign_role(p_email text, p_role text, p_name text default '')
returns text language plpgsql security definer set search_path = ''
as $$
declare uid uuid;
begin
  if p_role not in ('candidate', 'grader') then
    raise exception 'Role must be candidate or grader';
  end if;
  select u.id into uid from auth.users u where lower(u.email) = lower(trim(p_email));
  if uid is null then
    raise exception 'No account with email %. Create it first under Authentication → Users.', p_email;
  end if;
  insert into public.profiles (id, role, display_name)
  values (uid, p_role, coalesce(nullif(trim(p_name), ''), trim(p_email)))
  on conflict (id) do update set role = excluded.role, display_name = excluded.display_name;
  return 'Done: ' || trim(p_email) || ' is now a ' || p_role;
end $$;


-- ---------------------------------------------------------------------
-- 6. Who may call which function
-- ---------------------------------------------------------------------
revoke all on function public.my_role(), public.is_grader(), public.is_candidate(),
  public.setting_rewatch(), public.setting_sees_grades(), public.owns_attempt(uuid),
  public.practice_question(), public.start_attempt(), public.next_question(uuid),
  public.submit_answer(uuid, numeric, boolean, text, text), public.finish_attempt(uuid),
  public.note_away(uuid, int, numeric), public.add_question_round(text[], int, int),
  public.update_question(bigint, text, boolean), public.pending_round(uuid), public.my_status(),
  public.submit_mcq(uuid, int, numeric, boolean), public.check_mcq(text[], int),
  public.add_round(jsonb, int, int, int), public.update_mcq(bigint, text[], int),
  public.video_upload_allowed(text), public.set_self_score(uuid, int),
  public.assign_role(text, text, text)
  from public, anon, authenticated;

grant execute on function public.my_role(), public.is_grader(), public.is_candidate(),
  public.setting_rewatch(), public.setting_sees_grades(), public.owns_attempt(uuid),
  public.practice_question(), public.start_attempt(), public.next_question(uuid),
  public.submit_answer(uuid, numeric, boolean, text, text), public.finish_attempt(uuid),
  public.note_away(uuid, int, numeric), public.add_question_round(text[], int, int),
  public.update_question(bigint, text, boolean), public.my_status(),
  public.submit_mcq(uuid, int, numeric, boolean), public.add_round(jsonb, int, int, int),
  public.update_mcq(bigint, text[], int), public.video_upload_allowed(text),
  public.set_self_score(uuid, int)
  to authenticated;
-- assign_role, pending_round and check_mcq: no grant, so the website can't call them.


-- ---------------------------------------------------------------------
-- 7. Sample questions (placeholders). Only added if the table is empty.
--    They become round 1. Add real rounds on the grader page (Questions),
--    and turn these samples off there.
-- ---------------------------------------------------------------------
insert into public.questions (position, text, prep_seconds, answer_seconds, is_practice)
select * from (values
  (0, 'Practice: Introduce yourself and tell us why you want to be cabin crew.', 140, 80, true),
  (1, 'SAMPLE: Tell us about a time you gave excellent customer service.', 140, 80, false),
  (2, 'SAMPLE: A passenger is upset because their seat is broken and the flight is full. What do you do?', 140, 80, false)
) as v(position, text, prep_seconds, answer_seconds, is_practice)
where not exists (select 1 from public.questions);

select 'Database setup finished. Now run 2-setup-video-storage.sql.' as next_step;
