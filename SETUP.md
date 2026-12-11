# Setting up the logins and video storage (Supabase)

About 20 minutes. You only do this once. No coding needed: you copy and paste.

## 1. Make a Supabase project
1. Go to supabase.com and sign up (free plan).
2. Turn on two-factor login: your profile picture → **Account preferences** → **Multi-factor authentication**.
3. Click **New project**. Pick a name, a strong database password (save it in your password manager; **never** put it in the website or a chat), and the region closest to India (Mumbai if offered).
4. Wait a minute or two until it says the project is ready.

## 2. Set up the database (copy and paste)
1. Left menu → **SQL Editor** → **New query**.
2. Open `supabase/1-setup-database.sql` from this repo, copy **all** of it, paste, click **Run**. It should end with "Database setup finished".
3. New query again. Copy all of `supabase/2-setup-video-storage.sql`, paste, **Run**. It should end with "Video storage ready".
   - If step 3 shows an error about "must be owner", tell Claude: the storage rules can be added through the Storage screen instead.

## 3. Turn off public sign-ups
Left menu → **Authentication** → **Sign In / Providers** (on some dashboards: **Providers** or **Settings**) → turn **off** "Allow new users to sign up" → **Save**.
(Even if someone did sign up, they'd have no role, so the site would show them nothing.)

## 4. Make the 3 accounts
**Authentication** → **Users** → **Add user** → **Create new user**, three times:
- the candidate, you, and your relative
- type the email and a strong password, and tick **Auto Confirm User**

Give each person their password privately (not in a group chat).

## 5. Give each account its role
SQL Editor → New query → paste `supabase/3-add-people.sql`, change the 3 emails and names to the real ones → **Run**. Each line should say "Done: … is now a …", and the last table should show exactly 3 people.

## 6. Put your project details into the site
1. **Project Settings** (gear icon) → **API** (or **Data API** / **API Keys**).
2. Copy the **Project URL** and the **anon public** key (or the **publishable** key).
3. In the repo, open `config.js` and paste them between the quotes, replacing `PASTE_YOUR_PROJECT_URL_HERE` and `PASTE_YOUR_ANON_PUBLIC_KEY_HERE`. Commit.
4. **Don't** copy the `service_role` / secret key anywhere.

## 7. Put the real questions in (on the website)
Log in as a grader → **Questions** tab.
- **Add round**: type up to 8 questions, pick the reading time (default 2:20) and answer time (default 1:20), tap **Save round**.
- Each time she starts, she gets the next round she hasn't done yet, in order. Add the next 8 whenever you're ready and she carries on with those.
- **Edit** fixes a question's wording. **Turn off** skips a question (answers she already gave keep the wording she saw).
- Round 1 starts with 2 `SAMPLE:` questions. Turn them off (or edit them) before she starts.
- The practice question is at the bottom of the same page.

The questions live only on the server. She gets one at a time, so she can't read ahead.

## 8. The open decisions (switches, change any time)
**Table Editor** → **settings** (one row):
- `hide_question_while_answering`: the question disappears once recording starts (on)
- `breather_after_each`: after each question she gets a break, can watch that answer back, and ticks when she's ready for the next one (on)
- `candidate_can_rewatch`: can she watch her own answers again later, after they're sent? (off)
- `candidate_sees_grades`: can she see the score, comment and "how to improve" for each answer when she logs in? (on)
- `allow_retakes`: when she has done every round, can she redo the latest one? (on). New rounds always open, whatever this says.
- `score_max`: top score graders can give (10)

Videos are kept for good in the private `answers` storage. Nobody can delete or replace them from the site, not even graders. Only you, as owner of the Supabase project, could remove one from the dashboard (Storage → answers). Keep an eye on storage space: Supabase → Project Settings → Usage shows how much is used.

## 9. Try it
Open the site (GitHub Pages link) on her phone, log in as the candidate, do the practice and the real questions. Then log in as yourself on any device and check the grader page shows the videos.

Quick phone checklist:
1. Camera and microphone ask for permission and you can see yourself.
2. The reading countdown runs, then recording starts; the question disappears.
3. After each answer the break screen plays the video back and says "sent ✅".
4. Tick, tap Next, and the next question comes.
5. Switch to another app for a few seconds during a question: the grader page shows "Left the site once…" on that answer.
6. Log in as a grader, give a score, comment and tip, then log back in as her and tap **See my answers and feedback**.

## Good to know
- Free plan limits: 50 MB per video (about 5 minutes at the set quality), 1 GB storage in total, and Supabase pauses a free project after a week with no use (one click to wake it).
- Forgotten password: Authentication → Users → the person → reset or set a new password.
- iPhone videos are mp4 and Android videos are usually webm. Both play in Chrome on a laptop. Safari on an older iPhone may not play webm.
