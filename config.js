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
  SUPABASE_URL: "PASTE_YOUR_PROJECT_URL_HERE",
  SUPABASE_ANON_KEY: "PASTE_YOUR_ANON_PUBLIC_KEY_HERE",

  /* Video quality. 1,200,000 ≈ 9 MB per minute, which keeps each answer
     under the 50 MB free-plan limit even for long answers. */
  VIDEO_BITS_PER_SECOND: 1200000,

  /* How long a grader's video link keeps working, in seconds. */
  SIGNED_URL_SECONDS: 900,

  /* Show the "Delete videos" button on the grader page. */
  GRADERS_CAN_DELETE_VIDEOS: true
};

/* The other open decisions are switches on the server, so the candidate
   can't change them: Supabase → Table Editor → settings
     hide_question_while_answering (question disappears once recording starts)
     breather_after_each    (break after each question to watch her answer back, then tap Next)
     candidate_can_rewatch  (can she watch her own answers?)
     candidate_sees_grades  (can she see scores, comments and tips?)
     allow_retakes          (after the last round, can she redo it?)
     score_max              (top score graders can give, default 10) */
