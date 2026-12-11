# Cabin Crew Online Assessment

A small website for a mock cabin crew video assessment, taken on a phone.

**To set it up, follow [SETUP.md](SETUP.md)** (about 20 minutes, no coding).

## Pages
- `index.html`: login. Sends the candidate to the assessment and graders to the grading page.
- `assessment.html` (candidate):
  - practice question first, then the real questions, one at a time from the server
  - 2:20 to read each question, then it disappears and she records a 1:20 answer with the front camera (no pause, no re-record)
  - after each answer, a break where she can watch it back while it sends; she ticks when she's ready for the next one
  - weak connection: retries on its own, then lets her try again, save the video to her phone, or carry on
  - she can log back in and see her score, comment and "how to improve" for each answer
- `grader.html` (graders):
  - **Answers**: every attempt by round, each answer's video, time taken, time limit, reloads, and how often and how long she left the site during that question; score, comment and "how to improve"
  - **Questions**: add a round of up to 8 questions; she gets the next round each time she starts; edit or turn off questions
- `demo.html`: the first camera-only demo (nothing is uploaded).

## Where things live
- `config.js`: the only place to paste the Supabase Project URL and anon public key.
- `supabase/`: the three scripts to paste into the Supabase SQL Editor (tables, security rules, video storage, people).
- On/off switches for the open decisions: Supabase → Table Editor → `settings` (see SETUP.md step 9).

## Security
- No public sign-up. Every rule is checked by the database (Row Level Security), not just hidden buttons.
- Questions are only on the server and handed out one at a time.
- Videos are in a private bucket. Graders watch them through links that expire after 15 minutes.
- Only the anon public key is in the site. Never put the `service_role` key or a password in the code.
- `noindex` and `robots.txt` keep search engines away.
- "Left the site" is measured by her phone, so it's a strong hint, not proof.

## Tests (for developers)
- `tests/db/run.sh`: runs the setup scripts twice and 197 security and logic checks on a local PostgreSQL.
- `tests/db/stress.sh`: 150 rounds added by 6 sessions at once, 40 rounds in a row, repeated taps fired at the same time, and 40 mixed multiple-choice rounds, 12 first starts at once, and 20 own-score taps at once. 25 checks.
- `tests/browser/phone_test.py`: clicks through every page at iPhone size (390 × 844) in WebKit with a fake Supabase and camera, and saves screenshots. 166 checks.
