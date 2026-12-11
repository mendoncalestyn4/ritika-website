/* =====================================================================
   THE ONE PLACE TO PASTE YOUR SUPABASE DETAILS
   Supabase dashboard → Project Settings → API (or "Data API" / "API Keys")

   - SUPABASE_URL:      the "Project URL", looks like https://abcdefgh.supabase.co
   - SUPABASE_ANON_KEY: the "anon public" key (a long text starting eyJ...)
                        or the newer "publishable" key (starts sb_publishable_...)

   These two are safe to put here: they only let people TRY to log in.
   What each person can see is decided by the security rules on the server.

   NEVER paste the "service_role" / "secret" key or the database password here.
   ===================================================================== */
window.APP_CONFIG = {
  SUPABASE_URL: "https://yqyxmisnhipnfwnnpnih.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_uqYsaorgOskQLpO-prNq-A_svb8HNKj",

  /* Jio Wi-Fi (and some other providers in India) block supabase.co.
     The site goes through a free Cloudflare Worker instead: paste its
     address here (it ends in .workers.dev). Leave "" to talk to
     Supabase directly. Code and steps: proxy/cloudflare-worker.js */
  API_PROXY_URL: "https://ritikaassestment.mendoncalestyn4.workers.dev",

  /* Video quality. 2,000,000 ≈ 15 MB per minute (a 1:20 answer ≈ 21 MB).
     Higher is clearer but fills the free 1 GB storage sooner.
     1,200,000 was the old, smaller setting (≈ 9 MB per minute).
     Long answers (over about 2:30) are recorded a little lower so each
     one still fits under the 50 MB upload limit. */
  VIDEO_BITS_PER_SECOND: 2000000,

  /* How long a grader's video link keeps working, in seconds. */
  SIGNED_URL_SECONDS: 900
};

/* The other open decisions are switches on the server, so the candidate
   can't change them: Supabase → Table Editor → settings
     hide_question_while_answering (question disappears once recording starts)
     breather_after_each    (break after each question to watch her answer back, then tap Next)
     candidate_can_rewatch  (can she watch her own answers?)
     candidate_sees_grades  (can she see scores, comments and tips?)
     allow_retakes          (after the last round, can she redo it?)
     score_max              (top score graders can give, default 10) */
