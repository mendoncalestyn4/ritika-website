#!/usr/bin/env bash
# Stress test: many graders adding rounds at the same time, the candidate
# going through many rounds, and the same call fired many times at once.
# Needs a local PostgreSQL. Usage: PGHOST=/tmp PGPORT=5432 PGUSER=postgres tests/db/stress.sh
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../.."
db="cabin_stress_$$"
createdb "$db"
trap 'dropdb "$db"' EXIT
q() { psql -X -q -At -v ON_ERROR_STOP=1 -d "$db" "$@"; }
q -f "$here/supabase-stub.sql" >/dev/null
q -f "$root/supabase/1-setup-database.sql" >/dev/null
q -f "$root/supabase/2-setup-video-storage.sql" >/dev/null
q >/dev/null <<'SQL'
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'cand@test'),
  ('22222222-2222-2222-2222-222222222222', 'g1@test'),
  ('33333333-3333-3333-3333-333333333333', 'g2@test');
select public.assign_role('cand@test', 'candidate', 'C');
select public.assign_role('g1@test', 'grader', 'G1');
select public.assign_role('g2@test', 'grader', 'G2');
SQL
as() { printf "set role authenticated; set request.jwt.claim.sub = '%s';\n" "$1"; }
G1=22222222-2222-2222-2222-222222222222; G2=33333333-3333-3333-3333-333333333333; C=11111111-1111-1111-1111-111111111111
pass=0; fail=0
check() { if [ "$2" = "$3" ]; then pass=$((pass+1)); echo "PASS  $1"; else fail=$((fail+1)); echo "FAIL  $1 (got $2, want $3)"; fi; }

# 1. 6 graders' sessions add 25 rounds of 8 each, all at the same time.
start=$(date +%s.%N)
for w in 1 2 3 4 5 6; do
  g=$G1; [ $((w % 2)) -eq 0 ] && g=$G2
  { as "$g"; for i in $(seq 1 25); do
      echo "select public.add_question_round(array['w$w r$i q1','w$w r$i q2','w$w r$i q3','w$w r$i q4','w$w r$i q5','w$w r$i q6','w$w r$i q7','w$w r$i q8']);"
    done; } | q >/dev/null &
done
wait
end=$(date +%s.%N)
echo "      (150 rounds added by 6 parallel sessions in $(echo "$end - $start" | bc) s)"
check "151 rounds in total (sample round + 150)" "$(q -c "select count(distinct round) from public.questions where not is_practice")" "151"
check "round numbers have no gaps" "$(q -c "select max(round) = count(distinct round) from public.questions where not is_practice")" "t"
check "every added round has exactly 8 questions" "$(q -c "select count(*) from (select round from public.questions where round > 1 group by round having count(*) <> 8) x")" "0"
check "no round mixes two graders' batches" "$(q -c "select count(*) from (select round from public.questions where round > 1 group by round having count(distinct split_part(text, ' q', 1)) <> 1) x")" "0"
check "positions are 1..8 in each round" "$(q -c "select count(*) from (select round from public.questions where round > 1 group by round having array_agg(position order by position) <> array[1,2,3,4,5,6,7,8]) x")" "0"

# 2. The candidate goes through 40 rounds in a row (2 + 39 x 8 = 314 answers).
start=$(date +%s.%N)
{ as "$C"; cat <<'SQL'
do $$
declare s json; qn json; i int; k int;
begin
  for i in 1..40 loop
    s := public.start_attempt();
    if (s->>'round')::int <> i then raise exception 'round % expected, got %', i, s->>'round'; end if;
    k := 0;
    loop
      qn := public.next_question((s->>'attempt_id')::uuid);
      exit when qn is null;
      k := k + 1;
      perform public.note_away((qn->>'answer_id')::uuid, k, 0.5);
      perform public.submit_answer((qn->>'answer_id')::uuid, 30, false, null, null);
    end loop;
    perform public.finish_attempt((s->>'attempt_id')::uuid);
  end loop;
end $$;
SQL
} | q >/dev/null
end=$(date +%s.%N)
echo "      (40 rounds, $(q -c "select count(*) from public.answers") answers, in $(echo "$end - $start" | bc) s)"
check "40 finished attempts, rounds 1..40 in order" "$(q -c "select string_agg(round::text, ',' order by started_at) = (select string_agg(g::text, ',') from generate_series(1,40) g) from public.attempts")" "t"
check "each round's answers follow the question order" "$(q -c "select count(*) from public.answers a join public.questions qq on qq.id = a.question_id where a.number <> qq.position and qq.round > 1")" "0"
check "no answer from another round slipped in" "$(q -c "select count(*) from public.answers a join public.attempts t on t.id = a.attempt_id join public.questions qq on qq.id = a.question_id where qq.round <> t.round")" "0"
check "status says round 41 is next" "$(echo "$(as $C) select public.my_status()->>'round';" | q | tail -1)" "41"

# 3. The same call fired 20 times at once must not make duplicates.
attempt=$(echo "$(as $C) select public.start_attempt()->>'attempt_id';" | q | tail -1)
for i in $(seq 1 20); do echo "$(as $C) select public.next_question('$attempt');" | q >/dev/null & done; wait
check "20 parallel 'next question' calls: one answer, not 20" "$(q -c "select count(*) from public.answers where attempt_id = '$attempt'")" "1"
check "...and every call counted as a reload" "$(q -c "select times_shown from public.answers where attempt_id = '$attempt'")" "20"
ans=$(q -c "select id from public.answers where attempt_id = '$attempt'")
for i in $(seq 1 20); do echo "$(as $C) select public.note_away('$ans', $i, 0);" | q >/dev/null & done; wait
check "20 parallel away notes: keeps the highest count" "$(q -c "select away_count from public.answers where id = '$ans'")" "20"
for i in $(seq 1 10); do echo "$(as $C) select public.submit_answer('$ans', $i, false, null, null);" | q >/dev/null & done; wait
check "10 parallel submits: saved once" "$(q -c "select count(*) from public.answers where id = '$ans' and submitted_at is not null")" "1"
for i in $(seq 1 10); do echo "$(as $C) select public.start_attempt();" | q >/dev/null & done; wait
check "10 parallel starts: still one unfinished attempt" "$(q -c "select count(*) from public.attempts where finished_at is null")" "1"

# 4. Graders score everything at once.
start=$(date +%s.%N)
for g in $G1 $G2; do
  echo "$(as $g) insert into public.grades (answer_id, score, comment, improvement) select id, 7, 'ok', 'more detail' from public.answers where submitted_at is not null;" | q >/dev/null &
done; wait
end=$(date +%s.%N)
sent=$(q -c "select count(*) from public.answers where submitted_at is not null")
check "both graders scored all $sent sent answers" "$(q -c "select count(*) from public.grades")" "$((sent * 2))"
echo "      ($((sent * 2)) grades saved in $(echo "$end - $start" | bc) s)"

# 5. Multiple choice: graders add mixed rounds at once, she answers them,
#    and the same multiple-choice answer is sent 20 times at once.
q -c "update public.attempts set finished_at = now() where finished_at is null" >/dev/null
before=$(q -c "select coalesce(max(round), 0) from public.questions where not is_practice")
# Turn off the video rounds she hasn't reached, so she goes straight to the new ones.
q -c "update public.questions set active = false where not is_practice" >/dev/null
for w in 1 2 3 4; do
  g=$G1; [ $((w % 2)) -eq 0 ] && g=$G2
  { as "$g"; for i in $(seq 1 10); do
      echo "select public.add_round('[{\"kind\":\"mcq\",\"text\":\"m$w r$i a\",\"options\":[\"A\",\"B\",\"C\",\"D\"],\"correct\":2},{\"kind\":\"video\",\"text\":\"m$w r$i b\"},{\"kind\":\"mcq\",\"text\":\"m$w r$i c\",\"options\":[\"Yes\",\"No\"],\"correct\":0}]'::jsonb);"
    done; } | q >/dev/null &
done
wait
check "40 mixed rounds added by 4 parallel sessions" "$(q -c "select count(distinct round) from public.questions where round > $before")" "40"
check "each mixed round has 2 multiple-choice and 1 video" "$(q -c "select count(*) from (select round from public.questions where round > $before group by round having count(*) filter (where kind = 'mcq') <> 2 or count(*) filter (where kind = 'video') <> 1) x")" "0"
start=$(date +%s.%N)
{ as "$C"; cat <<'SQL'
do $$
declare s json; qn json; i int; pick int;
begin
  for i in 1..40 loop
    s := public.start_attempt();
    loop
      qn := public.next_question((s->>'attempt_id')::uuid);
      exit when qn is null;
      if qn->>'kind' = 'mcq' then
        if qn::jsonb ? 'correct_option' then raise exception 'right answer leaked'; end if;
        pick := case when i % 3 = 0 then null else (i % json_array_length(qn->'options')) end;
        perform public.submit_mcq((qn->>'answer_id')::uuid, pick, 20, pick is null);
      else
        perform public.submit_answer((qn->>'answer_id')::uuid, 30, false, null, null);
      end if;
    end loop;
    perform public.finish_attempt((s->>'attempt_id')::uuid);
  end loop;
end $$;
SQL
} | q >/dev/null
end=$(date +%s.%N)
echo "      (40 mixed rounds answered in $(echo "$end - $start" | bc) s)"
check "80 multiple-choice answers given" "$(q -c "select count(*) from public.answers where kind = 'mcq'")" "80"
check "every multiple-choice answer was marked" "$(q -c "select count(*) from public.answers where kind = 'mcq' and (submitted_at is null or is_correct is null or correct_option is null)")" "0"
check "marks match her pick" "$(q -c "select count(*) from public.answers where kind = 'mcq' and is_correct is distinct from (chosen_option is not null and chosen_option = correct_option)")" "0"
check "right-answer count is what she picked" "$(q -c "select count(*) filter (where is_correct) from public.answers where kind = 'mcq'")" "$(q -c "select count(*) from public.answers a join public.questions qq on qq.id = a.question_id where a.kind = 'mcq' and a.chosen_option = qq.correct_option")"
q -c "update public.attempts set finished_at = now() where finished_at is null" >/dev/null
echo "$(as $G1) select public.add_round('[{\"kind\":\"mcq\",\"text\":\"race\",\"options\":[\"A\",\"B\",\"C\"],\"correct\":1}]'::jsonb);" | q >/dev/null
attempt=$(echo "$(as $C) select public.start_attempt()->>'attempt_id';" | q | tail -1)
mans=$(echo "$(as $C) select public.next_question('$attempt')->>'answer_id';" | q | tail -1)
for i in $(seq 1 20); do echo "$(as $C) select public.submit_mcq('$mans', $((i % 3)), 5, false);" | q >/dev/null & done; wait
check "20 parallel multiple-choice sends: one pick kept" "$(q -c "select count(*) from public.answers where id = '$mans' and submitted_at is not null and chosen_option is not null")" "1"
check "...and it is marked to match that pick" "$(q -c "select is_correct = (chosen_option = 1) from public.answers where id = '$mans'")" "t"

# 6. Two phones press Start at the same moment with no round open:
#    still only one attempt.
q -c "update public.attempts set finished_at = now() where finished_at is null" >/dev/null
echo "$(as $G1) select public.add_round('[{\"kind\":\"video\",\"text\":\"start race\"}]'::jsonb);" | q >/dev/null
for i in $(seq 1 12); do echo "$(as $C) select public.start_attempt();" | q >/dev/null & done; wait
check "12 parallel first starts: one new attempt, not 12" "$(q -c "select count(*) from public.attempts where finished_at is null")" "1"

# 7. Her own score tapped 20 times at once: one value kept, no errors.
attempt=$(q -c "select id from public.attempts where finished_at is null")
sans=$(echo "$(as $C) select public.next_question('$attempt')->>'answer_id';" | q | tail -1)
for i in $(seq 0 19); do echo "$(as $C) select public.set_self_score('$sans', $((i % 11)));" | q >/dev/null & done; wait
check "20 parallel own-score taps: a valid score kept" "$(q -c "select self_score between 0 and 10 from public.answers where id = '$sans'")" "t"

echo
echo "TOTAL: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
