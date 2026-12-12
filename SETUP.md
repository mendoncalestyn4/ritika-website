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
   - If this shows an error about "must be owner", tell Claude: the storage rules can be added through the Storage screen instead.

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
1. In Supabase: **Project Settings** (gear icon) → **API** (or **Data API** / **API Keys**).
2. Copy the **Project URL** and the **anon public** key (or the **publishable** key).
3. On github.com, open this repo, make sure the branch menu shows `claude/friendly-einstein-f24j60`, and open `config.js`.
4. Tap the pencil (Edit). Paste the two values between the quotes, replacing `PASTE_YOUR_PROJECT_URL_HERE` and `PASTE_YOUR_ANON_PUBLIC_KEY_HERE`. Keep the quotes.
5. Tap **Commit changes** → **Commit changes**.
6. **Don't** copy the `service_role` / secret key anywhere. The anon key is fine to have in a public site: it only lets people try to log in.

## 7. Put the site online (pick one)
Both are free. The videos and questions stay on Supabase, so the host only serves a few small files.

### Option A: Vercel (recommended)
1. Go to vercel.com → **Sign Up** → **Continue with GitHub** (the Hobby plan is free).
2. **Add New…** → **Project** → find `ritika-website` → **Import**. If it isn't listed, tap **Adjust GitHub App Permissions** and allow that repo.
3. Framework Preset: **Other**. Leave the build and output settings empty → **Deploy**.
4. After about a minute you get a link like `https://ritika-website.vercel.app`. That's the site.
5. Every commit to `claude/friendly-einstein-f24j60` (the repo's main branch) updates the site by itself.

Vercel also sends extra security settings (in `vercel.json`): no other site can show this one inside a frame, and search engines are told not to list it. With Vercel the GitHub repo can be made private (repo Settings → General → Danger Zone → Change visibility), and the site keeps working.

### Option B: GitHub Pages
1. On github.com, open this repo → **Settings** → **Pages** (left menu).
2. Under **Build and deployment** → **Source**, pick **Deploy from a branch**.
3. Branch: `claude/friendly-einstein-f24j60`, folder `/ (root)` → **Save**.
4. Wait 1 to 3 minutes and refresh. The page shows the link, like `https://mendoncalestyn4.github.io/ritika-website/`.
5. The repo has to stay public for free GitHub Pages. That's safe: no keys, questions or videos are in it.

(Cloudflare Pages and Netlify also work; the `_headers` file sets the same security settings there.)

Either way, nothing can be seen without logging in, and every page tells search engines not to list it.

## 8. Put the real questions in (on the website)
Log in as a grader → **Questions** tab.
- **Add round**: type up to 8 questions, choose video or multiple choice for each, pick the reading time (default 2:20), answer time (default 1:20) and multiple-choice time, tap **Save this round**.
- Each time she starts, she gets the next round she hasn't done yet, in order. Add the next 8 whenever you're ready and she carries on with those.
- **Edit** fixes a question's wording. **Turn off** skips a question (answers she already gave keep the wording she saw).
- Round 1 starts with 2 `SAMPLE:` questions. Turn them off (or edit them) before she starts.
- The practice question is at the bottom of the same page.

The questions live only on the server. She gets one at a time, so she can't read ahead.

## 9. The open decisions (switches, change any time)
**Table Editor** → **settings** (one row):
- `hide_question_while_answering`: the question disappears once recording starts (on)
- `breather_after_each`: after each question she gets a break, can watch that answer back, can score herself, and ticks when she's ready for the next one (on). If you turn it off, she isn't asked for her own score.
- `candidate_can_rewatch`: can she watch her own answers again later, after they're sent? (off)
- `candidate_sees_grades`: can she see the score, comment and "how to improve" for each answer when she logs in? (on)
- `allow_retakes`: when she has done every round, can she redo the latest one? (on). New rounds always open, whatever this says.
- `score_max`: top score graders can give (10)

Videos are kept for good in the private `answers` storage. Nobody can delete or replace them from the site, not even graders. Only you, as owner of the Supabase project, could remove one from the dashboard (Storage → answers). Keep an eye on storage space: Supabase → Project Settings → Usage shows how much is used.

## 10. Try it
Open the site link on her phone, log in as the candidate, do the practice and the real questions. Then log in as yourself on any device and check the grader page shows the videos.

Quick phone checklist:
1. Camera and microphone ask for permission and you can see yourself.
2. The reading countdown runs, then recording starts; the question disappears.
3. After each answer the break screen plays the video back and says "sent ✅".
4. Tick, tap Next, and the next question comes.
5. Switch to another app for a few seconds during a question: the grader page shows "Left the site once…" on that answer.
6. On the break screen, tap a number to score herself.
7. Log in as a grader, give a score, the skill ratings, a comment and a tip, then log back in as her and tap **See my answers and feedback**.
8. Tap **Open report (save as PDF)** and check it saves.

## What the grader page shows
- Each video answer: her own score (if she gave one), and a place for your score, five skill ratings from 1 to 5 (eye contact, smile, confidence, English, answer content), a comment and a tip. All optional.
- A progress chart over the rounds: your average score as a solid line, her own score as a dashed line, and how each skill is moving.
- **Open report (save as PDF)**: every round with scores and feedback on one page, ready to save or print.

## Good to know
- Jio Wi-Fi may block `supabase.co`, so the site goes through a free Cloudflare Worker instead: see `proxy/cloudflare-worker.js` for the steps, and put its address in `API_PROXY_URL` in config.js. Nobody has to change their phone or computer. The free Worker plan allows 100,000 requests a day, far more than this site uses. If you change the Supabase project, update the address in the Worker too.
- Free plan limits: 50 MB per video (long answers are recorded a little lower to fit), 1 GB storage in total (at the set quality, a 1:20 answer is about 21 MB, so a round of 8 is about 170 MB: room for about 6 rounds), and Supabase pauses a free project after a week with no use (one click to wake it).
- Email when she finishes a round: run `supabase/5-email-when-she-finishes.sql` (the steps are at the top of that file). It uses Resend, a free email service: sign up with the same Gmail as your grader login. Each email says the round, how many videos arrived and links to the grader page.
- Settings and video storage: run `supabase/6-videos-and-settings.sql`. The grader page then has a **Settings** tab with on/off switches and the top score, plus how much of the free 1 GB of video space is used, and a **Delete videos** button for each finished round (scores, comments and tips stay).
- Body language ticks and "Focus for your next round": run `supabase/7-body-language.sql`. The scoring box then has body language ticks for each video answer, and her weakest skill and most common habit show on her welcome screen, her feedback page and the report.
- Keep Supabase awake: the free plan pauses after a week with no use. In the Cloudflare Worker: Settings → Triggers → Cron Triggers → Add → once a day. The Worker code (already in `proxy/cloudflare-worker.js`) then checks in daily.
- Changing a password: once `supabase/4-change-passwords.sql` has been run (SQL Editor → New query → paste → Run), the grader taps **Password** at the top of the grader page, picks whose password, types the new one twice and their own current password. The candidate has no button: she asks the grader.
- iPhone videos are mp4 and Android videos are usually webm. Both play in Chrome on a laptop. Safari on an older iPhone may not play webm.
