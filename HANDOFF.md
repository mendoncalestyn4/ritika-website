# Project handoff: Cabin Crew Online Assessment website

Paste this into a new chat, or point the new chat at this file, to continue the project.

## The goal

A simple website for a mock cabin crew online assessment.

- **Candidate:** a friend who wants to become cabin crew. She takes the assessment on her **phone only** (no laptop).
- **Graders:** the project owner and a relative. They log in to watch her answers and grade them.

## Requirements (from the owner)

1. **Two kinds of login**
   - Candidate login: takes the assessment.
   - Grader login: the owner and the relative.
2. **Several text sizes** the candidate can choose from.
3. **Demo first:** a practice question, then the real assessment.
4. **Timer for each question:** the question is shown with a timer, and recording starts **automatically**, then stops when she finishes or the time runs out.
5. **Recording:** originally "record the screen", changed to **front camera with sound**, because she only has a phone and phone browsers can't record the screen.
6. **Grader view:** for each answer, see the **video**, the **question**, and **how long she took**.
7. **Security:** information must not leak (see the plan below).

The question format (spoken, written, multiple choice) is **not decided yet**. The owner said to get the camera part working first.

## Current state (Dec 11, 2026)

Repo `mendoncalestyn4/ritika-website`, branch `claude/friendly-einstein-f24j60`. The full site is built on Supabase (see README.md for the pages and SETUP.md for the owner's steps). It is **not connected to a real Supabase project yet**: `config.js` still has placeholders.

Built:
- Login routing by role; candidate assessment page; grader page with Answers and Questions tabs.
- Server: tables, RLS, security-definer functions that hand out one question at a time, private `answers` bucket (50 MB, mp4/webm).
- Timing default: 2:20 reading, then 1:20 answering with the question hidden. No pause or re-record.
- Break screen after each question: watch it back while it uploads in the background, tick, then Next.
- "Left the site" tracking per answer (count and total time), kept across reloads, shown to graders.
- Questions in rounds: graders add up to 8 at a time on the website; each attempt takes the next unfinished round.
- Feedback: score, comment, "how to improve"; she sees it when she logs back in (switch on by default).
- Switches in the `settings` table: hide_question_while_answering, breather_after_each, candidate_can_rewatch (off), candidate_sees_grades (on), allow_retakes (on), score_max (10).

Tested: 197 database checks, 25 stress checks, and 166 click-through checks at phone size with screenshots (new look added Dec 11: login has "I'm the candidate" / "I'm grading" choice, which only changes wording; role still decides the page; Aa text-size menu; tap-to-score buttons). **Not yet tested:** a real phone, a real Supabase project, real camera and uploads.

## Waiting on the owner

- [ ] Put the site online: Vercel (import the repo, preset Other) or GitHub Pages (SETUP.md step 7)
- [ ] Follow SETUP.md: Supabase project with 2FA, run the 3 SQL scripts, create the 3 accounts, turn off sign-ups, paste URL and anon key into config.js
- [ ] Add the real questions on the grader page (Questions tab) and turn off the 2 samples
- [ ] Test on her phone with the checklist in SETUP.md step 10
- [x] Videos are kept for good (no delete button; nobody can delete them from the site)

Notes for the next chat:
- Claude's cloud workspace can't reach `*.supabase.co`, so the real-project test is on the owner's side.
- The owner is not technical: explain things simply, step by step.
