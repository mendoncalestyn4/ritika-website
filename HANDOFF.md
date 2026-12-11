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

## Current state (done)

- Repo: `mendoncalestyn4/ritika-website` (public), branch `claude/friendly-einstein-f24j60`.
- `index.html` is a single-file camera demo with no backend:
  - 4 text sizes (the **A** buttons in the header), saved in `localStorage`
  - Practice question → watch it back → "Practise again" or "Start the real assessment"
  - Each question: reading countdown (`prepSeconds`), then automatic recording (`answerSeconds` limit), with a live timer and progress bar
  - Stops on **I'm done** or when the time runs out; records the time taken and whether she ran out of time
  - End screen shows a "grader view" preview: question, video, time taken, time limit, download button
  - Uses `getUserMedia` (front camera with sound) and `MediaRecorder`, preferring mp4 (works on iPhone Safari), with webm as a fallback
  - Questions are **sample placeholders** in the `PRACTICE` and `QUESTIONS` constants at the top of the script
  - Videos stay on the phone; **nothing is uploaded yet**
- Tested in headless Chromium with a fake camera: the full flow works with no console errors. **Not yet tested on a real phone.**
- `README.md` has a short description.

### Trying it on a phone

The camera needs `https://`. The suggested setup is GitHub Pages: repo **Settings → Pages → Deploy from a branch → `claude/friendly-einstein-f24j60`, `/ (root)`**, then open `https://mendoncalestyn4.github.io/ritika-website/`. (Claude couldn't turn this on: the GitHub Pages API is blocked from its workspace.)

## Known limits

- Phones always ask for camera and microphone permission. She taps **Allow** once per session, and after that recording starts and stops on its own. No website can skip that prompt.
- Phone browsers can't record the screen, so it has to be the camera.
- The page must be served over HTTPS for the camera to work.

## Security plan (agreed approach, not built yet)

Backend: **Supabase** (free tier): login, database, file storage.

1. **No public sign-up.** The owner creates exactly 3 accounts (candidate, owner, relative) in the Supabase dashboard and turns sign-ups off.
2. **Roles enforced on the server** with Row Level Security (RLS), not just hidden buttons:
   - Candidate: can upload her own answers only; can't see grades or other data.
   - Graders: can read all answers and videos, and write grades and comments.
   - Not logged in: no access.
3. **Videos in a private storage bucket**, played only through short-lived signed URLs after a grader logs in.
4. **Questions stored on the server**, not in the page code, and sent **one at a time** when she starts each question (for example with a Supabase Edge Function), so she can't read ahead.
5. HTTPS everywhere; a `noindex` tag so search engines don't list the site; delete videos when finished (if the owner wants).
6. Turn on **2FA on the GitHub and Supabase accounts**.
7. The repo can stay public as long as no secrets or questions are in the code. Only the Supabase **anon public key** goes in the site. **Never** put the `service_role` key or the database password in code or chat. (For a private repo: Netlify or Vercel host private repos for free; GitHub Pages needs a paid plan.)

## Waiting on the owner

- [ ] Turn on GitHub Pages and test the demo on the candidate's phone
- [ ] Create a Supabase account (with 2FA) and a project, then share the **Project URL** and the **anon public key** only
- [ ] Decide: can the candidate watch her own answers after submitting?
- [ ] Decide: can the candidate see grades and comments?
- [ ] Decide: delete videos after grading, or keep them?
- [ ] Decide: question format, and the real questions and timers

## Next steps (once Supabase details arrive)

1. Login page (email + password) that routes by role: candidate or grader.
2. Candidate flow: the current demo, plus fetching questions from the server one at a time, plus uploading each video when recording stops (with a retry if the upload fails on a weak connection).
3. Grader page: list of attempts → each question with its video (signed URL), time taken and time limit, plus a score and a comment.
4. A SQL setup script for the owner to paste into the Supabase SQL editor: tables, RLS policies, a private storage bucket with policies, and a role for each user.
5. Step-by-step instructions for the owner: create the 3 users, set their roles, turn off sign-ups.

Notes for the new chat:
- Claude's cloud workspace may not reach `*.supabase.co` (network allowlist), so either ask the owner to allow that host or have the owner test the final steps on their phone.
- The owner is not technical: explain things simply, step by step.
