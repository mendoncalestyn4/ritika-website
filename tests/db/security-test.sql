-- Security tests for the setup scripts. Run by tests/db/run.sh on a
-- throwaway local PostgreSQL. Each line prints PASS or FAIL.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on

create schema test;
grant usage on schema test to anon, authenticated;

-- Runs a statement as the current user. Returns 'ok' or 'blocked'.
create function test.try(sql text) returns text language plpgsql as $$
begin execute sql; return 'ok';
exception when others then return 'blocked';
end $$;
-- Runs a query that returns one value, as the current user.
create function test.val(sql text) returns text language plpgsql as $$
declare r text;
begin execute sql into r; return coalesce(r, 'null');
exception when others then return 'blocked';
end $$;
create table test.results (n serial, name text, pass boolean);
grant all on test.results to anon, authenticated;
grant all on sequence test.results_n_seq to anon, authenticated;
create function test.check(name text, got text, want text) returns void language plpgsql as $$
begin insert into test.results (name, pass) values (name || ' (got ' || got || ', want ' || want || ')', got = want); end $$;
grant execute on all functions in schema test to anon, authenticated;

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'cand@test'),
  ('22222222-2222-2222-2222-222222222222', 'g1@test'),
  ('33333333-3333-3333-3333-333333333333', 'g2@test'),
  ('44444444-4444-4444-4444-444444444444', 'stranger@test');
select public.assign_role('cand@test', 'candidate', 'Candidate');
select public.assign_role('G1@test', 'grader', 'Grader One');
select public.assign_role('g2@test', 'grader', '');

select test.check('db: feedback for her is on by default', (select candidate_sees_grades::text from public.settings), 'true');
select test.check('db: break screen on by default', (select breather_after_each::text from public.settings), 'true');
select test.check('db: question hidden while answering by default', (select hide_question_while_answering::text from public.settings), 'true');
select test.check('db: sample timing 2:20 + 1:20', (select string_agg(distinct prep_seconds || '/' || answer_seconds, ',') from public.questions), '140/80');
-- Start the tests with both "let her see" switches off.
update public.settings set candidate_sees_grades = false, candidate_can_rewatch = false;

-- ---------------- not logged in ----------------
set role anon;
select test.check('anon: cannot read questions', test.val('select count(*) from public.questions'), 'blocked');
select test.check('anon: cannot start attempt', test.try('select public.start_attempt()'), 'blocked');
select test.check('anon: cannot read storage', test.val($q$select count(*) from storage.objects$q$), '0');
reset role;

-- ---------------- account with no role ----------------
set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
select test.check('no role: sees no questions', test.val('select count(*) from public.questions'), '0');
select test.check('no role: sees no settings', test.val('select count(*) from public.settings'), '0');
select test.check('no role: cannot start attempt', test.try('select public.start_attempt()'), 'blocked');
select test.check('no role: no practice question', test.try('select public.practice_question()'), 'blocked');
reset role;

-- ---------------- candidate ----------------
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: cannot list questions', test.val('select count(*) from public.questions'), '0');
select test.check('cand: reads settings', test.val('select count(*) from public.settings'), '1');
select test.check('cand: gets practice question', test.val($q$select public.practice_question()->>'text' like 'Practice:%'$q$), 'true');
select test.check('cand: cannot assign roles', test.try($q$select public.assign_role('cand@test','grader','x')$q$), 'blocked');
select test.check('cand: cannot write grades', test.try($q$insert into public.grades (answer_id, score) values (gen_random_uuid(), 5)$q$), 'blocked');
select test.check('cand: cannot insert attempts directly', test.try($q$insert into public.attempts (candidate_id) values ('11111111-1111-1111-1111-111111111111')$q$), 'blocked');
select test.check('cand: cannot read other profiles', test.val('select count(*) from public.profiles'), '1');

select test.check('cand: status before starting', test.val($q$select (public.my_status()->>'round') || '/' || (public.my_status()->>'questions') || '/' || (public.my_status()->>'unfinished')$q$), '1/2/false');
select test.check('cand: cannot call pending_round', test.try($q$select public.pending_round(auth.uid())$q$), 'blocked');
select public.start_attempt()->>'attempt_id' as a1 \gset
select test.check('cand: status after starting', test.val($q$select public.my_status()->>'unfinished'$q$), 'true');
select test.check('cand: start again resumes same attempt', test.val($q$select public.start_attempt()->>'attempt_id'$q$), :'a1');
select test.check('cand: total is 2', test.val($q$select public.start_attempt()->>'total'$q$), '2');

select public.next_question(:'a1') as q1 \gset
select (:'q1'::json)->>'answer_id' as ans1 \gset
select test.check('cand: first question is number 1', (:'q1'::json)->>'number', '1');
select test.check('cand: first question text', (:'q1'::json)->>'text', 'SAMPLE: Tell us about a time you gave excellent customer service.');
select test.check('cand: reload gives same question', test.val($q$select public.next_question('$q$ || :'a1' || $q$')->>'answer_id'$q$), :'ans1');
select test.check('cand: reload counted', test.val($q$select public.next_question('$q$ || :'a1' || $q$')->>'times_shown'$q$), '3');
select test.check('cand: next_question on fake attempt blocked', test.try($q$select public.next_question(gen_random_uuid())$q$), 'blocked');

-- uploads
select test.check('cand: upload into own folder', test.try(format($q$insert into storage.objects (bucket_id, name) values ('answers', '%s/%s/%s.mp4')$q$, '11111111-1111-1111-1111-111111111111', :'a1', :'ans1')), 'ok');
select test.check('cand: second take gets its own file name', test.try(format($q$insert into storage.objects (bucket_id, name) values ('answers', '%s/%s/%s-1765400000000.mp4')$q$, '11111111-1111-1111-1111-111111111111', :'a1', :'ans1')), 'ok');
select test.check('cand: made-up file name blocked', test.try(format($q$insert into storage.objects (bucket_id, name) values ('answers', '%s/%s/whatever.mp4')$q$, '11111111-1111-1111-1111-111111111111', :'a1')), 'blocked');
select test.check('cand: file for a question not shown yet blocked', test.try(format($q$insert into storage.objects (bucket_id, name) values ('answers', '%s/%s/%s.mp4')$q$, '11111111-1111-1111-1111-111111111111', :'a1', gen_random_uuid())), 'blocked');
select test.check('cand: odd file type blocked', test.try(format($q$insert into storage.objects (bucket_id, name) values ('answers', '%s/%s/%s.exe')$q$, '11111111-1111-1111-1111-111111111111', :'a1', :'ans1')), 'blocked');
select test.check('cand: upload into someone else''s folder', test.try(format($q$insert into storage.objects (bucket_id, name) values ('answers', '22222222-2222-2222-2222-222222222222/%s/x.mp4')$q$, :'a1')), 'blocked');
select test.check('cand: upload for made-up attempt', test.try($q$insert into storage.objects (bucket_id, name) values ('answers', '11111111-1111-1111-1111-111111111111/' || gen_random_uuid() || '/x.mp4')$q$), 'blocked');
select test.check('cand: cannot see videos (rewatch off)', test.val('select count(*) from storage.objects'), '0');
select test.check('cand: cannot delete videos', test.val($q$with d as (delete from storage.objects returning 1) select count(*) from d$q$), '0');

-- leaving the site while the question is open
select test.check('cand: note time away', test.try(format($q$select public.note_away('%s', 2, 9999)$q$, :'ans1')), 'ok');
select test.check('cand: lower numbers never reduce it', test.try(format($q$select public.note_away('%s', 1, 0)$q$, :'ans1')), 'ok');
select test.check('cand: note_away on made-up answer blocked', test.try($q$select public.note_away(gen_random_uuid(), 1, 1)$q$), 'blocked');

-- submit
select test.check('cand: submit with wrong path blocked', test.try(format($q$select public.submit_answer('%s', 30, false, 'other/path.mp4', 'video/mp4')$q$, :'ans1')), 'blocked');
select test.check('cand: submit with path not uploaded blocked', test.try(format($q$select public.submit_answer('%s', 30, false, '%s/%s/%s.webm', 'video/webm')$q$, :'ans1', '11111111-1111-1111-1111-111111111111', :'a1', :'ans1')), 'blocked');
select test.check('cand: submit answer 1', test.try(format($q$select public.submit_answer('%s', 999, false, '%s/%s/%s.mp4', 'video/mp4')$q$, :'ans1', '11111111-1111-1111-1111-111111111111', :'a1', :'ans1')), 'ok');
select test.check('cand: submitting twice is harmless', test.try(format($q$select public.submit_answer('%s', 5, true, null, null)$q$, :'ans1')), 'ok');
select test.check('cand: cannot read answers (switches off)', test.val('select count(*) from public.answers'), '0');
select test.check('cand: cannot change answers', test.val($q$with u as (update public.answers set seconds_taken = 1 returning 1) select count(*) from u$q$), 'blocked');

select public.next_question(:'a1') as q2 \gset
select (:'q2'::json)->>'answer_id' as ans2 \gset
select test.check('cand: second question is number 2', (:'q2'::json)->>'number', '2');
select test.check('cand: submit answer 2 without video', test.try(format($q$select public.submit_answer('%s', 12.5, true, null, null)$q$, :'ans2')), 'ok');
select test.check('cand: no more questions', test.val($q$select public.next_question('$q$ || :'a1' || $q$')$q$), 'null');
select test.check('cand: finish attempt reports 1 missing video', test.val(format($q$select public.finish_attempt('%s')->>'missing_videos'$q$, :'a1')), '1');
select test.check('cand: no upload after finishing', test.try(format($q$insert into storage.objects (bucket_id, name) values ('answers', '%s/%s/late.mp4')$q$, '11111111-1111-1111-1111-111111111111', :'a1')), 'blocked');
reset role;

-- server-side values were stored correctly
select test.check('db: seconds capped at the limit', (select seconds_taken::text from public.answers where id = :'ans1'), '80.0');
select test.check('db: answer 1 not changed by 2nd submit', (select timed_out::text from public.answers where id = :'ans1'), 'false');
select test.check('db: answer 2 marked upload failed', (select upload_failed::text from public.answers where id = :'ans2'), 'true');
select test.check('db: away count stored', (select away_count::text from public.answers where id = :'ans1'), '2');
select test.check('db: time away capped at time since shown', (select (away_seconds < 60)::text from public.answers where id = :'ans1'), 'true');
select test.check('db: no away noted on answer 2', (select away_count::text from public.answers where id = :'ans2'), '0');
select test.check('db: attempt 1 is round 1', (select round::text from public.attempts where id = :'a1'), '1');
select test.check('db: reloads counted', (select times_shown::text from public.answers where id = :'ans1'), '3');

-- ---------------- grader 1 ----------------
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select test.check('g1: reads all questions', test.val('select count(*) from public.questions'), '3');
select test.check('g1: reads all answers', test.val('select count(*) from public.answers'), '2');
select test.check('g1: reads all profiles', test.val('select count(*) from public.profiles'), '3');
select test.check('g1: sees both videos', test.val('select count(*) from storage.objects'), '2');
select test.check('g1: adds own grade', test.try(format($q$insert into public.grades (answer_id, score, comment, improvement) values ('%s', 8, 'Good', 'Smile more')$q$, :'ans1')), 'ok');
select test.check('g1: cannot call my_status', test.try('select public.my_status()'), 'blocked');
select test.check('g1: score above the top score refused', test.try(format($q$insert into public.grades (answer_id, score) values ('%s', 11)$q$, :'ans2')), 'blocked');
select test.check('g1: video answer over 4 minutes refused', test.try($q$select public.add_round('[{"kind":"video","text":"too long"}]'::jsonb, 140, 300)$q$), 'blocked');
select test.check('g1: cannot grade as g2', test.try(format($q$insert into public.grades (answer_id, grader_id, score) values ('%s', '33333333-3333-3333-3333-333333333333', 1)$q$, :'ans2')), 'blocked');
select test.check('g1: cannot take the assessment', test.try('select public.start_attempt()'), 'blocked');
select test.check('g1: cannot submit answers', test.try(format($q$select public.submit_answer('%s', 1, false, null, null)$q$, :'ans1')), 'blocked');
select test.check('g1: cannot assign roles', test.try($q$select public.assign_role('g1@test','candidate','x')$q$), 'blocked');
select test.check('g1: cannot change time taken', test.try(format($q$update public.answers set seconds_taken = 1 where id = '%s'$q$, :'ans1')), 'blocked');
select test.check('g1: cannot note time away', test.try(format($q$select public.note_away('%s', 9, 9)$q$, :'ans2')), 'blocked');
select test.check('g1: cannot insert questions directly', test.try($q$insert into public.questions (text) values ('x')$q$), 'blocked');
select test.check('g1: cannot edit questions directly', test.val($q$with u as (update public.questions set text = 'x' returning 1) select count(*) from u$q$), 'blocked');
select test.check('g1: cannot clear a video from an answer', test.try(format($q$update public.answers set video_path = null where id = '%s'$q$, :'ans1')), 'blocked');
select test.check('g1: cannot delete files outside the video bucket', test.val($q$with d as (delete from storage.objects where bucket_id <> 'answers' returning 1) select count(*) from d$q$), '0');
select test.check('g1: cannot replace videos', test.val($q$with u as (update storage.objects set name = name returning 1) select count(*) from u$q$), '0');
select test.check('g1: videos still there', test.val('select count(*) from storage.objects'), '2');
reset role;

-- ---------------- grader 2 ----------------
set role authenticated;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
select test.check('g2: sees g1 grade', test.val('select count(*) from public.grades'), '1');
select test.check('g2: cannot change g1 grade', test.val($q$with u as (update public.grades set score = 1 returning 1) select count(*) from u$q$), '0');
select test.check('g2: cannot delete g1 grade', test.val($q$with d as (delete from public.grades returning 1) select count(*) from d$q$), '0');
reset role;

-- ---------------- switches turned on ----------------
update public.settings set candidate_can_rewatch = true, candidate_sees_grades = true;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand+switches: reads own answers', test.val('select count(*) from public.answers'), '2');
select test.check('cand+switches: reads own grades', test.val('select count(*) from public.grades'), '1');
select test.check('cand+switches: reads improvement tip', test.val('select improvement from public.grades'), 'Smile more');
select test.check('cand+switches: sees own videos', test.val('select count(*) from storage.objects'), '2');
select test.check('cand+switches: still cannot list questions', test.val('select count(*) from public.questions'), '0');
reset role;

update public.settings set candidate_can_rewatch = false, candidate_sees_grades = false, allow_retakes = false;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: status when all done', test.val($q$select coalesce(public.my_status()->>'round', 'none') || '/' || (public.my_status()->>'rounds_done')$q$), 'none/1');
select test.check('cand: all rounds done + retakes off blocks a new attempt', test.try('select public.start_attempt()'), 'blocked');
select test.check('cand: cannot add questions', test.try($q$select public.add_question_round(array['x'])$q$), 'blocked');
select test.check('cand: cannot change questions', test.try($q$select public.update_question(1, 'x', true)$q$), 'blocked');
reset role;

-- ---------------- rounds of questions ----------------
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select test.check('g1: empty round refused', test.try($q$select public.add_question_round(array['', '  '])$q$), 'blocked');
select test.check('g1: more than 20 refused', test.try($q$select public.add_question_round(array_fill('q'::text, array[21]))$q$), 'blocked');
select test.check('g1: silly timing refused', test.try($q$select public.add_question_round(array['q'], 5000, 80)$q$), 'blocked');
select test.check('g1: adds round 2 (empty boxes skipped)', test.val($q$select public.add_question_round(array['R2 first', '', ' R2 second '], 140, 80)$q$), '2');
select test.check('g1: round 2 has 2 questions', test.val('select count(*) from public.questions where round = 2'), '2');
select test.check('g1: round 2 timing', test.val($q$select prep_seconds || '/' || answer_seconds from public.questions where text = 'R2 first'$q$), '140/80');
select test.check('g1: text trimmed', test.val($q$select count(*) from public.questions where text = 'R2 second'$q$), '1');
select id as r2second from public.questions where text = 'R2 second' \gset
select test.check('g1: fixes wording', test.try(format($q$select public.update_question(%s, 'R2 second (fixed)', true)$q$, :'r2second')), 'ok');
select test.check('g1: empty wording refused', test.try(format($q$select public.update_question(%s, ' ', true)$q$, :'r2second')), 'blocked');
reset role;

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: status shows round 2 ready', test.val($q$select (public.my_status()->>'round') || '/' || (public.my_status()->>'questions')$q$), '2/2');
select public.start_attempt() as s2 \gset
select (:'s2'::json)->>'attempt_id' as a2 \gset
select test.check('cand: new round starts even with retakes off', (:'s2'::json)->>'round', '2');
select test.check('cand: round 2 total is 2', (:'s2'::json)->>'total', '2');
select public.next_question(:'a2') as r2q1 \gset
select test.check('cand: round 2 question 1', (:'r2q1'::json)->>'text', 'R2 first');
select test.check('cand: round 2 numbering restarts', (:'r2q1'::json)->>'number', '1');
select test.check('cand: submit r2 q1', test.try(format($q$select public.submit_answer('%s', 10, false, null, null)$q$, (:'r2q1'::json)->>'answer_id')), 'ok');
reset role;

-- a grader adds round 3 while she is half way through round 2
set role authenticated;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
select test.check('g2: adds round 3', test.val($q$select public.add_question_round(array['R3 only'])$q$), '3');
reset role;

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: resume stays on round 2', test.val($q$select public.start_attempt()->>'round'$q$), '2');
select public.next_question(:'a2') as r2q2 \gset
select test.check('cand: round 2 question 2 has fixed wording', (:'r2q2'::json)->>'text', 'R2 second (fixed)');
select test.check('cand: round 2 total still 2', (:'r2q2'::json)->>'total', '2');
select test.check('cand: submit r2 q2', test.try(format($q$select public.submit_answer('%s', 10, false, null, null)$q$, (:'r2q2'::json)->>'answer_id')), 'ok');
select test.check('cand: round 2 has no round 3 question', test.val($q$select public.next_question('$q$ || :'a2' || $q$')$q$), 'null');
select test.check('cand: finish round 2', test.try(format($q$select public.finish_attempt('%s')$q$, :'a2')), 'ok');
select test.check('cand: next attempt is round 3', test.val($q$select public.start_attempt()->>'round'$q$), '3');
reset role;

-- round 3 finished; with retakes on she redoes the newest round
update public.attempts set finished_at = now() where round = 3;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: all done + retakes off blocked', test.try('select public.start_attempt()'), 'blocked');
reset role;
update public.settings set allow_retakes = true;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: all done + retakes on redoes newest round', test.val($q$select public.start_attempt()->>'round'$q$), '3');
reset role;

-- a turned-off round is skipped
update public.attempts set finished_at = now() where finished_at is null;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select public.add_question_round(array['R4 a', 'R4 b']) as r4 \gset
select test.check('g1: turns off a question', test.try($q$select public.update_question((select id from public.questions where text = 'R4 a'), 'R4 a', false)$q$), 'ok');
reset role;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.start_attempt() as s4 \gset
select test.check('cand: turned-off question left out', (:'s4'::json)->>'total', '1');
select test.check('cand: only R4 b served', test.val($q$select public.next_question('$q$ || ((:'s4'::json)->>'attempt_id') || $q$')->>'text'$q$), 'R4 b');
reset role;

-- ---------------- multiple-choice questions ----------------
update public.attempts set finished_at = now() where finished_at is null;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: cannot add a mixed round', test.try($q$select public.add_round('[{"kind":"video","text":"x"}]'::jsonb)$q$), 'blocked');
select test.check('cand: cannot change options', test.try($q$select public.update_mcq(1, array['a','b'], 0)$q$), 'blocked');
select test.check('cand: cannot call check_mcq', test.try($q$select public.check_mcq(array['a','b'], 0)$q$), 'blocked');
reset role;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select test.check('g1: mcq with 1 option refused', test.try($q$select public.add_round('[{"kind":"mcq","text":"q","options":["a"],"correct":0}]'::jsonb)$q$), 'blocked');
select test.check('g1: mcq with 7 options refused', test.try($q$select public.add_round('[{"kind":"mcq","text":"q","options":["a","b","c","d","e","f","g"],"correct":0}]'::jsonb)$q$), 'blocked');
select test.check('g1: mcq with no right answer refused', test.try($q$select public.add_round('[{"kind":"mcq","text":"q","options":["a","b"]}]'::jsonb)$q$), 'blocked');
select test.check('g1: mcq right answer on empty box refused', test.try($q$select public.add_round('[{"kind":"mcq","text":"q","options":["a","","b"],"correct":1}]'::jsonb)$q$), 'blocked');
select test.check('g1: unknown type refused', test.try($q$select public.add_round('[{"kind":"essay","text":"q"}]'::jsonb)$q$), 'blocked');
select test.check('g1: over-long option refused', test.try(format($q$select public.add_round('[{"kind":"mcq","text":"q","options":["%s","b"],"correct":0}]'::jsonb)$q$, repeat('x', 301))), 'blocked');
select test.check('g1: silly mcq time refused', test.try($q$select public.add_round('[{"kind":"mcq","text":"q","options":["a","b"],"correct":0}]'::jsonb, 140, 80, 2)$q$), 'blocked');
select test.check('g1: failed adds left no questions', test.val($q$select count(*) from public.questions where text = 'q'$q$), '0');
select test.check('g1: adds mixed round 5', test.val($q$select public.add_round('[{"kind":"mcq","text":"M1","options":[" Gate A ","","Gate B","Gate C"],"correct":2},{"kind":"video","text":"V2"},{"kind":"mcq","text":"","options":["x","y"],"correct":0},{"kind":"mcq","text":"M3","options":["Yes","No"],"correct":0}]'::jsonb, 140, 80, 45)$q$), '5');
select test.check('g1: round 5 has 3 questions (empty skipped)', test.val('select count(*) from public.questions where round = 5'), '3');
select test.check('g1: empty option boxes dropped, text trimmed', test.val($q$select array_to_string(options, '|') from public.questions where text = 'M1'$q$), 'Gate A|Gate B|Gate C');
select test.check('g1: right answer moved past empty box', test.val($q$select correct_option::text from public.questions where text = 'M1'$q$), '1');
select test.check('g1: mcq timing', test.val($q$select prep_seconds || '/' || answer_seconds from public.questions where text = 'M1'$q$), '0/45');
select test.check('g1: video timing in mixed round', test.val($q$select prep_seconds || '/' || answer_seconds from public.questions where text = 'V2'$q$), '140/80');
select test.check('g1: positions in order', test.val($q$select string_agg(text, ',' order by position) from public.questions where round = 5$q$), 'M1,V2,M3');
select test.check('g1: update_mcq empty option refused', test.try($q$select public.update_mcq((select id from public.questions where text = 'M3'), array['Yes',''], 0)$q$), 'blocked');
select test.check('g1: update_mcq bad index refused', test.try($q$select public.update_mcq((select id from public.questions where text = 'M3'), array['Yes','No'], 2)$q$), 'blocked');
select test.check('g1: update_mcq on video question refused', test.try($q$select public.update_mcq((select id from public.questions where text = 'V2'), array['a','b'], 0)$q$), 'blocked');
select test.check('g1: changes M3 right answer', test.try($q$select public.update_mcq((select id from public.questions where text = 'M3'), array['Yes','No','Maybe'], 1)$q$), 'ok');
reset role;

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: status counts video questions in round 5', test.val($q$select public.my_status()->>'videos'$q$), '1');
select public.start_attempt() as s5 \gset
select (:'s5'::json)->>'attempt_id' as a5 \gset
select test.check('cand: round 5 total 3', (:'s5'::json)->>'total', '3');
select test.check('cand: round 5 has 1 video question', (:'s5'::json)->>'videos', '1');
select public.next_question(:'a5') as m1 \gset
select (:'m1'::json)->>'answer_id' as m1ans \gset
select test.check('cand: mcq comes with its type', (:'m1'::json)->>'kind', 'mcq');
select test.check('cand: mcq comes with options', (:'m1'::json)->>'options', '["Gate A","Gate B","Gate C"]');
select test.check('cand: mcq never shows the right answer', ((:'m1'::json)::jsonb ? 'correct_option')::text, 'false');
reset role;
update public.settings set candidate_can_rewatch = true, candidate_sees_grades = true;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: right answer hidden before she answers', test.val(format($q$select coalesce(correct_option::text, 'hidden') from public.answers where id = '%s'$q$, :'m1ans')), 'hidden');
select test.check('cand: video submit on mcq refused', test.try(format($q$select public.submit_answer('%s', 10, false, null, null)$q$, :'m1ans')), 'blocked');
select test.check('cand: option out of range refused', test.try(format($q$select public.submit_mcq('%s', 3, 10, false)$q$, :'m1ans')), 'blocked');
select test.check('cand: negative option refused', test.try(format($q$select public.submit_mcq('%s', -1, 10, false)$q$, :'m1ans')), 'blocked');
select test.check('cand: mcq on made-up answer refused', test.try($q$select public.submit_mcq(gen_random_uuid(), 0, 10, false)$q$), 'blocked');
select test.check('cand: picks the right option', test.try(format($q$select public.submit_mcq('%s', 1, 999, false)$q$, :'m1ans')), 'ok');
select test.check('cand: changing her pick afterwards does nothing', test.try(format($q$select public.submit_mcq('%s', 0, 5, false)$q$, :'m1ans')), 'ok');
select test.check('cand: sees she was right', test.val(format($q$select chosen_option || '/' || correct_option || '/' || is_correct from public.answers where id = '%s'$q$, :'m1ans')), '1/1/true');
select public.next_question(:'a5') as v2 \gset
select test.check('cand: video question in mixed round', (:'v2'::json)->>'kind', 'video');
select test.check('cand: video question has no options', coalesce((:'v2'::json)->>'options', 'none'), 'none');
select test.check('cand: mcq submit on video refused', test.try(format($q$select public.submit_mcq('%s', 0, 10, false)$q$, (:'v2'::json)->>'answer_id')), 'blocked');
select test.check('cand: submit V2', test.try(format($q$select public.submit_answer('%s', 10, false, null, null)$q$, (:'v2'::json)->>'answer_id')), 'ok');
select public.next_question(:'a5') as m3 \gset
select test.check('cand: M3 shows changed options', (:'m3'::json)->>'options', '["Yes","No","Maybe"]');
select test.check('cand: time runs out with no pick', test.try(format($q$select public.submit_mcq('%s', null, 45, false)$q$, (:'m3'::json)->>'answer_id')), 'ok');
select test.check('cand: no pick is marked wrong and timed out', test.val(format($q$select coalesce(chosen_option::text, 'none') || '/' || is_correct || '/' || timed_out from public.answers where id = '%s'$q$, (:'m3'::json)->>'answer_id')), 'none/false/true');
select test.check('cand: finish round 5', test.val(format($q$select public.finish_attempt('%s')->>'missing_videos'$q$, :'a5')), '1');
reset role;
update public.settings set candidate_can_rewatch = false, candidate_sees_grades = false;
select test.check('db: mcq seconds capped', (select seconds_taken::text from public.answers where id = :'m1ans'), '45.0');
select test.check('db: mcq answer not counted as missing video', (select upload_failed::text from public.answers where id = :'m1ans'), 'false');
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select test.check('g1: grader sees her pick and the right one', test.val(format($q$select chosen_option || '/' || correct_option || '/' || array_length(options, 1) from public.answers where id = '%s'$q$, :'m1ans')), '1/1/3');
select test.check('g1: can still grade an mcq answer', test.try(format($q$insert into public.grades (answer_id, score) values ('%s', 10)$q$, :'m1ans')), 'ok');
reset role;

-- ---------------- a week between rounds ----------------
-- Round 5 was finished "a week ago" on another phone; a new round is added
-- in between. When she logs in again she goes on to the next round.
update public.attempts set started_at = started_at - interval '7 days',
  finished_at = finished_at - interval '7 days';
update public.answers set shown_at = shown_at - interval '7 days',
  submitted_at = submitted_at - interval '7 days';
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select test.check('g1: adds round 6 during the week', test.val($q$select public.add_round('[{"kind":"video","text":"R6 one"}]'::jsonb)$q$), '6');
reset role;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: a week later, status says round 6', test.val($q$select (public.my_status()->>'round') || '/' || (public.my_status()->>'unfinished')$q$), '6/false');
select test.check('cand: a week later, she starts round 6', test.val($q$select public.start_attempt()->>'round'$q$), '6');
select test.check('cand: and gets round 6''s question', test.val($q$select public.next_question((select id from public.attempts where finished_at is null))->>'text'$q$), 'R6 one');
reset role;
-- She stops half way and comes back a week later: she carries on, same round.
update public.attempts set started_at = started_at - interval '7 days' where finished_at is null;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: half-done round resumes a week later', test.val($q$select (public.start_attempt()->>'round') || '/' || (public.start_attempt()->>'resumed')$q$), '6/true');
reset role;

-- ---------------- her own score, and skill ratings ----------------
select x.id as r6ans from public.answers x join public.attempts a on a.id = x.attempt_id
 where a.finished_at is null and x.question_text = 'R6 one' \gset
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: scores her own answer', test.try(format($q$select public.set_self_score('%s', 7)$q$, :'r6ans')), 'ok');
select test.check('cand: own score above the top refused', test.try(format($q$select public.set_self_score('%s', 11)$q$, :'r6ans')), 'blocked');
select test.check('cand: negative own score refused', test.try(format($q$select public.set_self_score('%s', -1)$q$, :'r6ans')), 'blocked');
select test.check('cand: can change her mind before marking', test.try(format($q$select public.set_self_score('%s', 6)$q$, :'r6ans')), 'ok');
select test.check('cand: no own score on multiple choice', test.try(format($q$select public.set_self_score('%s', 5)$q$, :'m1ans')), 'blocked');
select test.check('cand: no own score once the round is finished', test.try(format($q$select public.set_self_score('%s', 5)$q$, :'ans1')), 'blocked');
select test.check('cand: own score on a made-up answer refused', test.try($q$select public.set_self_score(gen_random_uuid(), 5)$q$), 'blocked');
select test.check('cand: cannot write own score directly', test.try(format($q$update public.answers set self_score = 10 where id = '%s'$q$, :'r6ans')), 'blocked');
reset role;
select test.check('db: her own score saved', (select self_score::text from public.answers where id = :'r6ans'), '6');
set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
select test.check('no role: cannot set her score', test.try(format($q$select public.set_self_score('%s', 1)$q$, :'r6ans')), 'blocked');
reset role;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select test.check('g1: cannot set her own score', test.try(format($q$select public.set_self_score('%s', 1)$q$, :'r6ans')), 'blocked');
select test.check('g1: sees her own score', test.val(format($q$select self_score from public.answers where id = '%s'$q$, :'r6ans')), '6');
select test.check('g1: skill rating above 5 refused', test.try(format($q$insert into public.grades (answer_id, score, skills) values ('%s', 8, '{"smile":6}')$q$, :'r6ans')), 'blocked');
select test.check('g1: skill rating 0 refused', test.try(format($q$insert into public.grades (answer_id, score, skills) values ('%s', 8, '{"smile":0}')$q$, :'r6ans')), 'blocked');
select test.check('g1: half-point skill refused', test.try(format($q$insert into public.grades (answer_id, score, skills) values ('%s', 8, '{"smile":2.5}')$q$, :'r6ans')), 'blocked');
select test.check('g1: skill as text refused', test.try(format($q$insert into public.grades (answer_id, score, skills) values ('%s', 8, '{"smile":"5"}')$q$, :'r6ans')), 'blocked');
select test.check('g1: unknown skill refused', test.try(format($q$insert into public.grades (answer_id, score, skills) values ('%s', 8, '{"height":3}')$q$, :'r6ans')), 'blocked');
select test.check('g1: skills must be a list of names', test.try(format($q$insert into public.grades (answer_id, score, skills) values ('%s', 8, '[4]')$q$, :'r6ans')), 'blocked');
select test.check('g1: rates skills', test.try(format($q$insert into public.grades (answer_id, score, skills) values ('%s', 8, '{"eye_contact":4,"smile":5,"confidence":3,"english":4,"content":2}')$q$, :'r6ans')), 'ok');
select test.check('g1: changes one rating', test.try(format($q$update public.grades set skills = skills || '{"content":3}' where answer_id = '%s'$q$, :'r6ans')), 'ok');
select test.check('g1: ticks body language', test.try(format($q$update public.grades set body = '{posture,fidget}' where answer_id = '%s'$q$, :'r6ans')), 'ok');
select test.check('g1: unknown body tick refused', test.try(format($q$update public.grades set body = '{posture,dancing}' where answer_id = '%s'$q$, :'r6ans')), 'blocked');
select test.check('g1: same body tick twice refused', test.try(format($q$update public.grades set body = '{slouch,slouch}' where answer_id = '%s'$q$, :'r6ans')), 'blocked');
select test.check('g1: body ticks can be cleared', test.try(format($q$update public.grades set body = '{}' where answer_id = '%s'$q$, :'r6ans')), 'ok');
select test.check('g1: body ticks saved', test.val(format($q$update public.grades set body = '{camera,look_away}' where answer_id = '%s' returning array_to_string(body, ',')$q$, :'r6ans')), 'camera,look_away');
select test.check('g1: bad change refused', test.try(format($q$update public.grades set skills = skills || '{"content":9}' where answer_id = '%s'$q$, :'r6ans')), 'blocked');
reset role;
select test.check('db: ratings saved', (select skills->>'content' || '/' || (skills->>'smile') from public.grades where answer_id = :'r6ans'), '3/5');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: own score locked once marked', test.try(format($q$select public.set_self_score('%s', 9)$q$, :'r6ans')), 'blocked');
select test.check('cand: cannot change ratings', test.val(format($q$with u as (update public.grades set skills = '{}' where answer_id = '%s' returning 1) select count(*) from u$q$, :'r6ans')), '0');
reset role;
select test.check('db: ratings still there', (select skills->>'smile' from public.grades where answer_id = :'r6ans'), '5');

-- ---------------- changing passwords ----------------
update auth.users set encrypted_password = extensions.crypt('grader-pass-1', extensions.gen_salt('bf'))
 where email = 'g1@test';
update auth.users set encrypted_password = extensions.crypt('cand-pass-1', extensions.gen_salt('bf'))
 where email = 'cand@test';
set role anon;
select test.check('anon: cannot list logins', test.try('select * from public.site_logins()'), 'blocked');
select test.check('anon: cannot change a password', test.try($q$select public.grader_set_password('cand@test', 'newpass123', 'x')$q$), 'blocked');
reset role;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: cannot list logins', test.try('select * from public.site_logins()'), 'blocked');
select test.check('cand: cannot change her password', test.try($q$select public.grader_set_password('cand@test', 'newpass123', 'cand-pass-1')$q$), 'blocked');
select test.check('cand: cannot read auth.users', test.val('select count(*) from auth.users'), 'blocked');
reset role;
set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
select test.check('no role: cannot change a password', test.try($q$select public.grader_set_password('cand@test', 'newpass123', 'x')$q$), 'blocked');
reset role;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select test.check('g1: lists the site logins (not strangers)', test.val('select count(*) from public.site_logins()'), '3');
select test.check('g1: own login listed first', test.val('select email from public.site_logins() limit 1'), 'g1@test');
select test.check('g1: wrong own password refused', test.try($q$select public.grader_set_password('cand@test', 'newpass123', 'nope')$q$), 'blocked');
select test.check('g1: empty own password refused', test.try($q$select public.grader_set_password('cand@test', 'newpass123', '')$q$), 'blocked');
select test.check('g1: short new password refused', test.try($q$select public.grader_set_password('cand@test', 'short', 'grader-pass-1')$q$), 'blocked');
select test.check('g1: stranger account refused', test.try($q$select public.grader_set_password('stranger@test', 'newpass123', 'grader-pass-1')$q$), 'blocked');
select test.check('g1: changes her password', test.try($q$select public.grader_set_password('CAND@test', 'cand-new-pass', 'grader-pass-1')$q$), 'ok');
select test.check('g1: changes own password', test.try($q$select public.grader_set_password('g1@test', 'grader-new-pass', 'grader-pass-1')$q$), 'ok');
select test.check('g1: old own password no longer works', test.try($q$select public.grader_set_password('cand@test', 'cand-new-pass', 'grader-pass-1')$q$), 'blocked');
reset role;
select test.check('db: her new password works', (select (extensions.crypt('cand-new-pass', encrypted_password) = encrypted_password)::text from auth.users where email = 'cand@test'), 'true');
select test.check('db: her old password gone', (select (extensions.crypt('cand-pass-1', encrypted_password) = encrypted_password)::text from auth.users where email = 'cand@test'), 'false');
select test.check('db: stored as bcrypt', (select left(encrypted_password, 4) from auth.users where email = 'cand@test'), '$2a$');
select test.check('db: stranger untouched', (select coalesce(encrypted_password, 'none') from auth.users where email = 'stranger@test'), 'none');

-- ---------------- email when she finishes a round ----------------
select test.check('email: nothing sent without a key', (select count(*)::text from net.calls), '0');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: cannot save the email key', test.try($q$select public.set_ping_key('x')$q$), 'blocked');
select test.check('cand: cannot send emails', test.try($q$select public.send_ping('a', 'b')$q$), 'blocked');
reset role;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select test.check('g1: cannot send test email from the site', test.try('select public.send_test_ping()'), 'blocked');
select test.check('g1: cannot read the key', test.val($q$select count(*) from vault.secrets$q$), 'blocked');
reset role;
select public.set_ping_key('re_test_key');
select public.set_ping_key('re_test_key_2');
select test.check('email: key saved once, then replaced', (select count(*) || '/' || max(secret) from vault.secrets where name = 'resend_api_key'), '1/re_test_key_2');
select test.check('email: test email goes to both graders', public.send_test_ping(), 'Sent to 2 grader(s). Check your inbox (and Spam) in a minute.');
select test.check('email: sent to grader addresses only', (select string_agg(body->'to'->>0, ',' order by body->'to'->>0) from net.calls), 'g1@test,g2@test');
select test.check('email: uses the key', (select headers->>'Authorization' from net.calls order by n limit 1), 'Bearer re_test_key_2');
delete from net.calls;
insert into public.attempts (id, candidate_id, round) values ('99999999-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 9);
insert into public.answers (attempt_id, number, question_text, prep_seconds, answer_seconds, video_path)
  values ('99999999-0000-0000-0000-000000000001', 1, 'q', 10, 10, 'x/y.webm');
insert into public.answers (attempt_id, number, question_text, prep_seconds, answer_seconds, upload_failed)
  values ('99999999-0000-0000-0000-000000000001', 2, 'q2', 10, 10, true);
update public.attempts set finished_at = now() where id = '99999999-0000-0000-0000-000000000001';
select test.check('email: finishing a round emails both graders', (select count(*)::text from net.calls), '2');
select test.check('email: subject names her and the round', (select body->>'subject' from net.calls order by n limit 1), 'Candidate finished round 9');
select test.check('email: counts sent and missing videos', (select (body->>'text' like '%Video answers sent: 1%' and body->>'text' like '%didn''t arrive: 1%')::text from net.calls order by n limit 1), 'true');
update public.attempts set finished_at = now() where id = '99999999-0000-0000-0000-000000000001';
select test.check('email: no second email for the same round', (select count(*)::text from net.calls), '2');
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
  headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint
language plpgsql as $$ begin raise exception 'resend down'; end $$;
insert into public.attempts (id, candidate_id, round) values ('99999999-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 10);
select test.check('email: a failed email never stops the round finishing',
  test.try($q$update public.attempts set finished_at = now() where id = '99999999-0000-0000-0000-000000000002'$q$), 'ok');
select test.check('email: round still marked finished', (select (finished_at is not null)::text from public.attempts where id = '99999999-0000-0000-0000-000000000002'), 'true');
select public.set_ping_key('');
select test.check('email: off when the key is cleared', (public.send_test_ping() like 'Nothing sent%')::text, 'true');

-- ---------------- settings tab ----------------
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select test.check('cand: cannot change settings', test.try($q$select public.save_settings('{"allow_retakes": true}')$q$), 'blocked');
select test.check('cand: cannot see storage use', test.try('select * from public.video_storage()'), 'blocked');
select test.check('cand: cannot mark videos deleted', test.try($q$select public.mark_videos_deleted(array['x'])$q$), 'blocked');
reset role;
set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
select test.check('no role: cannot change settings', test.try($q$select public.save_settings('{"allow_retakes": true}')$q$), 'blocked');
reset role;
update public.settings set candidate_can_rewatch = false, allow_retakes = false, score_max = 10;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select test.check('g1: turns rewatch on', test.val($q$select public.save_settings('{"candidate_can_rewatch": true}')->>'candidate_can_rewatch'$q$), 'true');
select test.check('g1: other switches untouched', test.val($q$select public.save_settings('{}')->>'allow_retakes'$q$), 'false');
select test.check('g1: top score changed', test.val($q$select public.save_settings('{"score_max": 20}')->>'score_max'$q$), '20');
select test.check('g1: top score 0 refused', test.try($q$select public.save_settings('{"score_max": 0}')$q$), 'blocked');
select test.check('g1: half top score refused', test.try($q$select public.save_settings('{"score_max": 7.5}')$q$), 'blocked');
select test.check('g1: switch as text refused', test.try($q$select public.save_settings('{"allow_retakes": "yes"}')$q$), 'blocked');
select test.check('g1: unknown keys ignored', test.val($q$select public.save_settings('{"id": 5, "candidate_sees_grades": false}')->>'id'$q$), '1');
reset role;
select test.check('db: settings saved', (select candidate_can_rewatch || '/' || score_max || '/' || candidate_sees_grades from public.settings), 'true/20/false');
update public.settings set score_max = 10, candidate_sees_grades = true;

-- ---------------- video storage and deleting ----------------
insert into public.attempts (id, candidate_id, round, finished_at) values ('99999999-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 11, now());
insert into public.answers (attempt_id, number, question_text, prep_seconds, answer_seconds, video_path) values
  ('99999999-0000-0000-0000-000000000003', 1, 'q', 10, 10, 'del/a.webm'),
  ('99999999-0000-0000-0000-000000000003', 2, 'q', 10, 10, 'del/b.webm');
insert into storage.objects (bucket_id, name, metadata) values
  ('answers', 'del/a.webm', '{"size": 1000}'), ('answers', 'del/b.webm', '{"size": 2500}');
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select test.check('g1: storage per round', test.val($q$select videos || '/' || bytes from public.video_storage() where round = 11$q$), '2/3500');
select test.check('g1: storage total counts the bucket', test.val($q$select (public.video_storage_total() >= 3500)::text$q$), 'true');
select test.check('g1: marking before deleting changes nothing', test.val($q$select public.mark_videos_deleted(array['del/a.webm','del/b.webm'])$q$), '0');
select test.check('g1: deletes one video', test.val($q$with d as (delete from storage.objects where name = 'del/a.webm' returning 1) select count(*) from d$q$), '1');
select test.check('g1: marks only the deleted one', test.val($q$select public.mark_videos_deleted(array['del/a.webm','del/b.webm'])$q$), '1');
select test.check('g1: storage drops after delete', test.val($q$select videos || '/' || bytes from public.video_storage() where round = 11$q$), '1/2500');
reset role;
select test.check('db: scores side kept, deleted date set', (select count(*) filter (where video_deleted_at is not null) || '/' || count(*) from public.answers where attempt_id = '99999999-0000-0000-0000-000000000003'), '1/2');

\echo
select (case when pass then 'PASS  ' else 'FAIL  ' end) || name from test.results order by n;
select 'TOTAL: ' || count(*) filter (where pass) || ' passed, ' || count(*) filter (where not pass) || ' failed' from test.results;
