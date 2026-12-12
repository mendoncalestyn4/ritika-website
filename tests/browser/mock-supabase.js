/* TEST ONLY. A fake Supabase that runs inside the browser, so the pages
   can be clicked through without a real Supabase project. It copies the
   server's rules (who can see what) in a simple way, fakes the camera
   and the recorder, and fakes video uploads (it can be told to fail).
   The test server swaps it in for vendor/supabase-*.js. Never deploy it. */
(function () {
  "use strict";
  const KEY = "mockdb_v1", SKEY = "mocksession_v1";
  window.__errors = [];
  window.addEventListener("error", e => window.__errors.push(String(e.message)));
  window.addEventListener("unhandledrejection", e => window.__errors.push("unhandled: " + String(e.reason && e.reason.message || e.reason)));
  const origErr = console.error.bind(console);
  console.error = (...a) => { window.__errors.push(a.map(String).join(" ")); origErr(...a); };

  const uuid = () => "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16);
  });
  const now = () => new Date().toISOString();
  function seed() {
    return {
      users: [
        { id: "aaaaaaaa-0000-4000-8000-000000000001", email: "ritika@test.com", password: "pass1234" },
        { id: "aaaaaaaa-0000-4000-8000-000000000002", email: "lestyn@test.com", password: "pass1234" },
        { id: "aaaaaaaa-0000-4000-8000-000000000003", email: "aunty@test.com", password: "pass1234" },
        { id: "aaaaaaaa-0000-4000-8000-000000000004", email: "norole@test.com", password: "pass1234" }
      ],
      profiles: [
        { id: "aaaaaaaa-0000-4000-8000-000000000001", role: "candidate", display_name: "Ritika" },
        { id: "aaaaaaaa-0000-4000-8000-000000000002", role: "grader", display_name: "Lestyn" },
        { id: "aaaaaaaa-0000-4000-8000-000000000003", role: "grader", display_name: "Aunty" }
      ],
      settings: { id: 1, breather_after_each: true, hide_question_while_answering: true, candidate_can_rewatch: false, candidate_sees_grades: true, allow_retakes: true, score_max: 10 },
      questions: [
        { id: 1, position: 0, text: "Practice: Introduce yourself and tell us why you want to be cabin crew.", prep_seconds: 5, answer_seconds: 20, is_practice: true, active: true, round: 1 },
        { id: 2, position: 1, text: "Tell us about a time you gave excellent customer service.", prep_seconds: 5, answer_seconds: 30, is_practice: false, active: true, round: 1 },
        { id: 3, position: 2, text: "A passenger is upset because their seat is broken and the flight is full. What do you do?", prep_seconds: 5, answer_seconds: 30, is_practice: false, active: true, round: 1 }
      ],
      attempts: [], answers: [], grades: [], objects: {},
      failUploads: 0, uploadMs: 1500
    };
  }
  let db;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch (e) { db = null; }
  if (!db) db = seed();
  const save = () => localStorage.setItem(KEY, JSON.stringify(db));
  save();
  window.__mock = {
    db: () => db,
    set(fn) { fn(db); save(); },
    reset() { localStorage.removeItem(KEY); localStorage.removeItem(SKEY); }
  };

  const session = () => { try { return JSON.parse(localStorage.getItem(SKEY)); } catch (e) { return null; } };
  const uid = () => { const s = session(); return s ? s.user.id : null; };
  const role = () => { const p = db.profiles.find(x => x.id === uid()); return p ? p.role : null; };
  const ownAttempt = id => db.attempts.some(a => a.id === id && a.candidate_id === uid());
  const later = v => new Promise(r => setTimeout(() => r(v), 80));
  const err = (message, code) => ({ data: null, error: { message, code: code || "" } });

  function visible(table) {
    const r = role(), u = uid(), s = db.settings;
    switch (table) {
      case "profiles": return db.profiles.filter(p => r === "grader" || p.id === u);
      case "settings": return r ? [s] : [];
      case "questions": return r === "grader" ? db.questions : [];
      case "attempts": return db.attempts.filter(a => r === "grader" || a.candidate_id === u);
      case "answers": return db.answers.filter(x => r === "grader" ||
        (ownAttempt(x.attempt_id) && (s.candidate_can_rewatch || s.candidate_sees_grades)));
      case "grades": return db.grades.filter(g => r === "grader" ||
        (s.candidate_sees_grades && db.answers.some(x => x.id === g.answer_id && ownAttempt(x.attempt_id))));
      default: return [];
    }
  }

  function from(table) {
    const st = { filters: [], order: null, single: false, op: "select", payload: null };
    const b = {
      select() { return b; },
      eq(c, v) { st.filters.push(r => String(r[c]) === String(v)); return b; },
      in(c, vs) { st.filters.push(r => vs.map(String).includes(String(r[c]))); return b; },
      not(c) { st.filters.push(r => r[c] !== null && r[c] !== undefined); return b; },
      is(c, v) { st.filters.push(r => v === null ? (r[c] === null || r[c] === undefined) : r[c] === v); return b; },
      order(c, o) { st.order = [c, !(o && o.ascending === false)]; return b; },
      maybeSingle() { st.single = true; return b; },
      upsert(obj) { st.op = "upsert"; st.payload = obj; return b; },
      update(obj) { st.op = "update"; st.payload = obj; return b; },
      then(res, rej) { return later().then(exec).then(res, rej); }
    };
    function exec() {
      if (!uid()) return err("JWT expired");
      if (st.op === "upsert") {
        const p = st.payload;
        if (table !== "grades" || role() !== "grader" || p.grader_id !== uid()) return err("new row violates row-level security policy", "42501");
        const sk = p.skills || {};
        const okSkills = typeof sk === "object" && !Array.isArray(sk) && Object.entries(sk).every(([k, v]) =>
          ["eye_contact", "smile", "confidence", "english", "content"].includes(k) && Number.isInteger(v) && v >= 1 && v <= 5);
        if (!okSkills) return err("Skill ratings must be 1 to 5.", "22023");
        const BODY_KEYS = ["posture", "hands", "camera", "smile_natural", "fidget", "look_away", "slouch", "touch_face"];
        if (p.body !== undefined && (!Array.isArray(p.body) || p.body.some(b => !BODY_KEYS.includes(b)) || new Set(p.body).size !== p.body.length))
          return err("Body language ticks are not valid.", "22023");
        if (p.score !== null && p.score !== undefined && p.score > db.settings.score_max) return err("That score is above the top score.", "22023");
        const i = db.grades.findIndex(g => g.answer_id === p.answer_id && g.grader_id === p.grader_id);
        if (i >= 0) db.grades[i] = { ...db.grades[i], ...p }; else db.grades.push({ ...p });
        save();
        return { data: null, error: null };
      }
      let rows = visible(table).filter(r => st.filters.every(f => f(r)));
      if (st.op === "update") {
        if (role() !== "grader" || table !== "answers") return err("permission denied", "42501");
        rows.forEach(r => Object.assign(r, st.payload));
        save();
        return { data: rows.map(r => ({ id: r.id })), error: null };
      }
      rows = rows.map(r => ({ ...r }));
      if (st.order) {
        const [c, asc] = st.order;
        rows.sort((a, b2) => (a[c] > b2[c] ? 1 : a[c] < b2[c] ? -1 : 0) * (asc ? 1 : -1));
      }
      return { data: st.single ? (rows[0] || null) : rows, error: null };
    }
    return b;
  }

  function remaining(attemptId) {
    const a = db.attempts.find(x => x.id === attemptId);
    return db.questions.filter(q => q.active && !q.is_practice && q.round === (a && a.round) &&
      !db.answers.some(x => x.attempt_id === attemptId && x.question_id === q.id))
      .sort((a, b) => a.position - b.position || a.id - b.id);
  }
  const activeQs = () => db.questions.filter(q => q.active && !q.is_practice);
  function pendingRound(u) {
    const rs = activeQs().map(q => q.round)
      .filter(r => !db.attempts.some(x => x.candidate_id === u && x.round === r && x.finished_at));
    return rs.length ? Math.min(...rs) : null;
  }
  const rpcs = {
    save_settings({ p }) {
      if (role() !== "grader") return err("Only the grader can change settings", "P0001");
      p = p || {};
      if (p.score_max !== undefined && !(Number.isInteger(p.score_max) && p.score_max >= 1 && p.score_max <= 100)) return err("The top score must be a whole number from 1 to 100", "P0001");
      for (const k of ["candidate_can_rewatch", "candidate_sees_grades", "allow_retakes", "breather_after_each", "hide_question_while_answering"]) {
        if (p[k] === undefined) continue;
        if (typeof p[k] !== "boolean") return err("Switches must be on or off", "P0001");
        db.settings[k] = p[k];
      }
      if (p.score_max !== undefined) db.settings.score_max = p.score_max;
      db.calls = (db.calls || []).concat([{ rpc: "save_settings", p }]);
      save();
      return { data: { ...db.settings }, error: null };
    },
    video_storage() {
      if (role() !== "grader") return err("Only the grader can see this", "P0001");
      const rows = db.attempts.map(a => {
        const objs = db.answers.filter(x => x.attempt_id === a.id && x.video_path && db.objects[x.video_path]).map(x => db.objects[x.video_path]);
        return { attempt_id: a.id, round: a.round, started_at: a.started_at, finished_at: a.finished_at, videos: objs.length, bytes: objs.reduce((t, o) => t + (o.size || 0), 0) };
      }).filter(r => r.videos > 0).sort((a, b) => a.started_at < b.started_at ? -1 : 1);
      return { data: rows, error: null };
    },
    video_storage_total() {
      if (role() !== "grader") return err("Only the grader can see this", "P0001");
      return { data: Object.values(db.objects).reduce((t, o) => t + (o.size || 0), 0), error: null };
    },
    mark_videos_deleted({ p_paths }) {
      if (role() !== "grader") return err("Only the grader can do this", "P0001");
      let n = 0;
      db.answers.forEach(x => { if ((p_paths || []).includes(x.video_path) && !x.video_deleted_at && !db.objects[x.video_path]) { x.video_deleted_at = new Date().toISOString(); n++; } });
      save();
      return { data: n, error: null };
    },
    site_logins() {
      if (role() !== "grader") return err("Only the grader can see this", "P0001");
      const rows = db.profiles.map(p => ({ email: db.users.find(u => u.id === p.id).email, role: p.role, display_name: p.display_name, me: p.id === uid() }))
        .sort((a, b) => (b.me - a.me) || (a.role < b.role ? 1 : a.role > b.role ? -1 : 0));
      return { data: rows.map(({ me, ...r }) => r), error: null };
    },
    grader_set_password({ p_email, p_new_password, p_my_password }) {
      if (role() !== "grader") return err("Only the grader can change passwords", "P0001");
      const mine = db.users.find(u => u.id === uid());
      if (!p_my_password || mine.password !== p_my_password) return err("Your current password is wrong", "P0001");
      if (!p_new_password || p_new_password.length < 8) return err("The new password needs at least 8 characters", "P0001");
      const t = db.users.find(u => u.email.toLowerCase() === String(p_email || "").trim().toLowerCase());
      if (!t || !db.profiles.some(p => p.id === t.id)) return err("That account is not on the site", "P0001");
      t.password = p_new_password; save();
      return { data: "Password changed for " + p_email, error: null };
    },
    practice_question() {
      if (!role()) return err("Not allowed", "42501");
      const q = db.questions.filter(x => x.active && x.is_practice)[0];
      return { data: q ? { text: q.text, prep_seconds: q.prep_seconds, answer_seconds: q.answer_seconds } : null, error: null };
    },
    my_status() {
      if (role() !== "candidate") return err("Not allowed", "42501");
      const a = db.attempts.filter(x => x.candidate_id === uid() && !x.finished_at)[0];
      const r = a ? a.round : pendingRound(uid());
      return { data: {
        unfinished: !!a, round: r,
        questions: activeQs().filter(q => q.round === r).length,
        videos: r == null ? null : activeQs().filter(q => q.round === r && q.kind !== "mcq" &&
          !db.answers.some(x => a && x.attempt_id === a.id && x.question_id === q.id && x.submitted_at)).length,
        answered: a ? db.answers.filter(x => x.attempt_id === a.id && x.submitted_at).length : 0,
        any_questions: activeQs().length > 0,
        rounds_done: new Set(db.attempts.filter(x => x.candidate_id === uid() && x.finished_at).map(x => x.round)).size,
        retakes: !!db.settings.allow_retakes }, error: null };
    },
    start_attempt() {
      if (role() !== "candidate") return err("Only the candidate account can take the assessment.", "42501");
      let a = db.attempts.filter(x => x.candidate_id === uid() && !x.finished_at)[0];
      let resumed = !!a;
      if (!a) {
        let r = pendingRound(uid());
        if (r === null) {
          if (!activeQs().length) return err("No questions have been added yet.", "P0001");
          if (!db.settings.allow_retakes) return err("You have done all the questions for now. New ones will appear here once they are added.", "P0001");
          r = Math.max(...activeQs().map(q => q.round));
        }
        a = { id: uuid(), candidate_id: uid(), started_at: now(), finished_at: null, round: r };
        db.attempts.push(a); save();
      }
      const total = db.answers.filter(x => x.attempt_id === a.id).length + remaining(a.id).length;
      const videos = remaining(a.id).filter(q => q.kind !== "mcq").length +
        db.answers.filter(x => x.attempt_id === a.id && !x.submitted_at && x.kind !== "mcq").length;
      return { data: { attempt_id: a.id, resumed, total, round: a.round, answered: 0, videos }, error: null };
    },
    add_question_round({ p_texts, p_prep_seconds, p_answer_seconds }) {
      if (role() !== "grader") return err("Only graders can add questions.", "42501");
      const texts = (p_texts || []).map(t => String(t || "").trim()).filter(Boolean);
      if (!texts.length) return err("Type at least one question.", "22023");
      if (texts.length > 20) return err("Add at most 20 questions at a time.", "22023");
      if (!(p_prep_seconds >= 0 && p_prep_seconds <= 600 && p_answer_seconds >= 5 && p_answer_seconds <= 1800))
        return err("Reading time must be 0 to 600 seconds and answer time 5 to 1800 seconds.", "22023");
      const r = Math.max(0, ...db.questions.filter(q => !q.is_practice).map(q => q.round)) + 1;
      let id = Math.max(0, ...db.questions.map(q => q.id));
      texts.forEach((t, i) => db.questions.push({ id: ++id, round: r, position: i + 1, text: t,
        prep_seconds: p_prep_seconds, answer_seconds: p_answer_seconds, is_practice: false, active: true }));
      save();
      return { data: r, error: null };
    },
    update_question({ p_id, p_text, p_active }) {
      if (role() !== "grader") return err("Only graders can change questions.", "42501");
      const t = String(p_text || "").trim();
      if (!t) return err("The question can't be empty (2000 characters at most).", "22023");
      const q = db.questions.find(x => x.id === Number(p_id));
      if (!q) return err("Question not found.", "P0002");
      q.text = t; if (p_active !== null && p_active !== undefined) q.active = !!p_active;
      save();
      return { data: null, error: null };
    },
    next_question({ p_attempt }) {
      const a = db.attempts.find(x => x.id === p_attempt && x.candidate_id === uid());
      if (!a || role() !== "candidate") return err("Not allowed", "42501");
      if (a.finished_at) return err("This attempt is already finished.", "P0001");
      let ans = db.answers.filter(x => x.attempt_id === p_attempt && !x.submitted_at)[0];
      if (ans) ans.times_shown++;
      else {
        const q = remaining(p_attempt)[0];
        if (!q) return { data: null, error: null };
        ans = { id: uuid(), attempt_id: p_attempt, question_id: q.id,
          number: db.answers.filter(x => x.attempt_id === p_attempt).length + 1,
          question_text: q.text, prep_seconds: q.prep_seconds, answer_seconds: q.answer_seconds,
          shown_at: now(), times_shown: 1, submitted_at: null, seconds_taken: null, timed_out: null,
          video_path: null, video_type: null, upload_failed: false, video_deleted_at: null, away_count: 0, away_seconds: 0,
          kind: q.kind || "video", options: q.kind === "mcq" ? q.options.slice() : null,
          chosen_option: null, correct_option: null, is_correct: null, self_score: null };
        db.answers.push(ans);
      }
      save();
      const total = db.answers.filter(x => x.attempt_id === p_attempt).length + remaining(p_attempt).length;
      return { data: { answer_id: ans.id, number: ans.number, total, text: ans.question_text,
        prep_seconds: ans.prep_seconds, answer_seconds: ans.answer_seconds, times_shown: ans.times_shown,
        kind: ans.kind, options: ans.options }, error: null };
    },
    submit_answer(p) {
      const ans = db.answers.find(x => x.id === p.p_answer);
      if (!ans || !ownAttempt(ans.attempt_id) || role() !== "candidate") return err("Not allowed", "42501");
      if (ans.submitted_at) return { data: null, error: null };
      if (ans.kind === "mcq") return err("This is a multiple-choice question.", "22023");
      if (p.p_video_path && !db.objects[p.p_video_path]) return err("The video has not been uploaded yet", "P0002");
      Object.assign(ans, { submitted_at: now(), seconds_taken: Math.min(p.p_seconds, ans.answer_seconds),
        timed_out: !!p.p_timed_out, video_path: p.p_video_path, video_type: p.p_video_type, upload_failed: !p.p_video_path });
      save();
      return { data: null, error: null };
    },
    set_self_score(p) {
      const ans = db.answers.find(x => x.id === p.p_answer);
      if (!ans || !ownAttempt(ans.attempt_id) || role() !== "candidate") return err("Not allowed", "42501");
      if (ans.kind === "mcq") return err("Multiple-choice answers are marked automatically.", "22023");
      const at = db.attempts.find(a => a.id === ans.attempt_id);
      if (at.finished_at) return err("This round is finished, so your own score is locked.", "22023");
      if (db.grades.some(g => g.answer_id === ans.id)) return err("A grader has already marked this answer, so your own score is locked.", "22023");
      const v = p.p_score;
      if (v !== null && v !== undefined && !(Number.isInteger(v) && v >= 0 && v <= db.settings.score_max)) return err(`Pick a score from 0 to ${db.settings.score_max}.`, "22023");
      ans.self_score = v === undefined ? null : v;
      save();
      return { data: null, error: null };
    },
    submit_mcq(p) {
      const ans = db.answers.find(x => x.id === p.p_answer);
      if (!ans || !ownAttempt(ans.attempt_id) || role() !== "candidate") return err("Not allowed", "42501");
      if (ans.submitted_at) return { data: null, error: null };
      if (ans.kind !== "mcq") return err("This is not a multiple-choice question.", "22023");
      const c = p.p_choice;
      if (c !== null && c !== undefined && !(c >= 0 && c < ans.options.length)) return err("That option doesn't exist.", "22023");
      const q = db.questions.find(x => x.id === ans.question_id);
      const pick = c === undefined ? null : c;
      Object.assign(ans, { submitted_at: now(), seconds_taken: Math.max(0, Math.min(p.p_seconds || 0, ans.answer_seconds)),
        timed_out: !!p.p_timed_out || pick === null, chosen_option: pick, correct_option: q.correct_option,
        is_correct: pick !== null && pick === q.correct_option, upload_failed: false });
      save();
      return { data: null, error: null };
    },
    add_round({ p_items, p_prep_seconds = 140, p_answer_seconds = 80, p_mcq_seconds = 60 }) {
      if (role() !== "grader") return err("Only graders can add questions.", "42501");
      if (!(p_prep_seconds >= 0 && p_prep_seconds <= 600 && p_answer_seconds >= 5 && p_answer_seconds <= 240 && p_mcq_seconds >= 5 && p_mcq_seconds <= 600))
        return err("Reading time must be 0 to 600 seconds, video answers 5 to 240 seconds and multiple choice 5 to 600 seconds.", "22023");
      if (!Array.isArray(p_items)) return err("Type at least one question.", "22023");
      if (p_items.length > 20) return err("Add at most 20 questions at a time.", "22023");
      const out = [];
      for (const it of p_items) {
        const t = String((it && it.text) || "").trim();
        if (!t) continue;
        if (it.kind === "mcq") {
          const raw = it.options || [], opts = [];
          let right = null;
          raw.forEach((o, i) => { const v = String(o || "").trim(); if (!v) return; if (i === it.correct) right = opts.length; opts.push(v); });
          if (opts.length < 2 || opts.length > 6) return err(`Question ${out.length + 1}: A multiple-choice question needs 2 to 6 options.`, "22023");
          if (right === null) return err(`Question ${out.length + 1}: Pick which option is right.`, "22023");
          out.push({ text: t, kind: "mcq", options: opts, correct_option: right, prep_seconds: 0, answer_seconds: p_mcq_seconds });
        } else {
          out.push({ text: t, kind: "video", options: null, correct_option: null, prep_seconds: p_prep_seconds, answer_seconds: p_answer_seconds });
        }
      }
      if (!out.length) return err("Type at least one question.", "22023");
      const r = Math.max(0, ...db.questions.filter(q => !q.is_practice).map(q => q.round)) + 1;
      let id = Math.max(0, ...db.questions.map(q => q.id));
      out.forEach((x, i) => db.questions.push({ id: ++id, round: r, position: i + 1, is_practice: false, active: true, ...x }));
      save();
      return { data: r, error: null };
    },
    update_mcq({ p_id, p_options, p_correct }) {
      if (role() !== "grader") return err("Only graders can change questions.", "42501");
      const q = db.questions.find(x => x.id === Number(p_id) && x.kind === "mcq");
      if (!q) return err("Question not found.", "P0002");
      const opts = (p_options || []).map(o => String(o || "").trim());
      if (opts.some(o => !o)) return err("Leave no option empty.", "22023");
      if (opts.length < 2 || opts.length > 6) return err("A multiple-choice question needs 2 to 6 options.", "22023");
      if (!(p_correct >= 0 && p_correct < opts.length)) return err("Pick which option is right.", "22023");
      q.options = opts; q.correct_option = p_correct;
      save();
      return { data: null, error: null };
    },
    note_away(p) {
      const ans = db.answers.find(x => x.id === p.p_answer);
      if (!ans || !ownAttempt(ans.attempt_id) || role() !== "candidate") return err("Not allowed", "42501");
      if (ans.submitted_at) return { data: null, error: null };
      const open = (Date.now() - new Date(ans.shown_at).getTime()) / 1000;
      ans.away_count = Math.max(ans.away_count || 0, p.p_count || 0);
      ans.away_seconds = Math.max(ans.away_seconds || 0, Math.min(p.p_seconds || 0, open));
      save();
      return { data: null, error: null };
    },
    finish_attempt({ p_attempt }) {
      if (!ownAttempt(p_attempt)) return err("Not allowed", "42501");
      db.attempts.find(x => x.id === p_attempt).finished_at = now();
      save();
      return { data: { missing_videos: db.answers.filter(x => x.attempt_id === p_attempt && x.upload_failed).length }, error: null };
    }
  };

  const listeners = [];
  const auth = {
    async getSession() { await later(); return { data: { session: session() }, error: null }; },
    async signInWithPassword({ email, password }) {
      await later();
      const u = db.users.find(x => x.email.toLowerCase() === String(email).toLowerCase() && x.password === password);
      if (!u) return { data: { session: null }, error: { message: "Invalid login credentials" } };
      const s = { access_token: "mock-token-" + u.id, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: u.id, email: u.email } };
      localStorage.setItem(SKEY, JSON.stringify(s));
      return { data: { session: s, user: s.user }, error: null };
    },
    async signOut() { localStorage.removeItem(SKEY); return { error: null }; },
    async refreshSession() { return { data: { session: session() }, error: null }; },
    onAuthStateChange(cb) { listeners.push(cb); return { data: { subscription: { unsubscribe() {} } } }; }
  };

  const blobUrls = {};
  const storage = {
    from() {
      return {
        async createSignedUrls(paths) {
          await later();
          return { data: paths.map(p => {
            const allowed = role() === "grader" || (db.settings.candidate_can_rewatch && p.startsWith(uid() + "/"));
            if (!allowed || !db.objects[p]) return { path: p, signedUrl: null, error: "Object not found" };
            blobUrls[p] = blobUrls[p] || URL.createObjectURL(new Blob([new Uint8Array(16)], { type: db.objects[p].type }));
            return { path: p, signedUrl: blobUrls[p], error: null };
          }), error: null };
        },
        async remove(paths) {
          await later();
          if (role() !== "grader") return { data: [], error: null };  // only the grader may delete videos
          const gone = paths.filter(p => db.objects[p]);
          gone.forEach(p => { delete db.objects[p]; });
          save();
          return { data: gone.map(name => ({ name })), error: null };
        }
      };
    }
  };

  window.supabase = {
    createClient() {
      return { auth, from, storage, rpc: (name, args) => later().then(() => db.failRpc > 0 ? (db.failRpc--, save(), err("Failed to fetch")) : rpcs[name] ? rpcs[name](args || {}) : err("no such function")) };
    }
  };

  /* ---- fake uploads (only for the storage address) ---- */
  const RealXHR = window.XMLHttpRequest;
  class FakeXHR {
    constructor() { this.upload = {}; this.status = 0; this.responseText = ""; this._h = {}; }
    open(m, url) { this._url = url; this._real = !/\/storage\/v1\/object\/answers\//.test(url); if (this._real) { this._x = new RealXHR(); this._x.open(m, url); } }
    setRequestHeader(k, v) { this._h[k.toLowerCase()] = v; if (this._real) this._x.setRequestHeader(k, v); }
    send(body) {
      if (this._real) { this._x.onload = () => { this.status = this._x.status; this.responseText = this._x.responseText; this.onload && this.onload(); }; this._x.send(body); return; }
      const path = decodeURIComponent(this._url.split("/storage/v1/object/answers/")[1]);
      const steps = 6;
      let i = 0;
      const fail = db.failUploads > 0;
      const t = setInterval(() => {
        i++;
        if (this.upload.onprogress) this.upload.onprogress({ lengthComputable: true, loaded: Math.min(i, steps) * body.size / steps, total: body.size });
        if (fail && i === 3) { clearInterval(t); db.failUploads--; save(); this.onerror && this.onerror(); return; }
        if (i >= steps) {
          clearInterval(t);
          const owner = this._h.authorization === "Bearer mock-token-" + uid();
          const parts = path.split("/");
          const okFolder = parts[0] === uid() && db.attempts.some(a => a.id === parts[1] && a.candidate_id === uid() && !a.finished_at);
          if (!owner || !okFolder) { this.status = 400; this.responseText = '{"statusCode":"403","error":"Unauthorized","message":"new row violates row-level security policy"}'; }
          else if (db.objects[path]) { this.status = 400; this.responseText = '{"statusCode":"409","error":"Duplicate","message":"The resource already exists"}'; }
          else { db.objects[path] = { type: this._h["content-type"], size: body.size }; save(); this.status = 200; this.responseText = '{"Key":"answers/' + path + '"}'; }
          this.onload && this.onload();
        }
      }, Math.max(50, db.uploadMs / steps));
    }
  }
  window.XMLHttpRequest = FakeXHR;

  /* ---- fake camera + recorder ---- */
  function fakeStream() {
    const c = document.createElement("canvas");
    c.width = 360; c.height = 480;
    const g = c.getContext("2d");
    const draw = () => {
      const t = Date.now() / 1000;
      const grd = g.createLinearGradient(0, 0, 360, 480);
      grd.addColorStop(0, "#2b4a7a"); grd.addColorStop(1, "#7aa0c8");
      g.fillStyle = grd; g.fillRect(0, 0, 360, 480);
      g.fillStyle = "#e8c4a0"; g.beginPath(); g.arc(180, 200 + Math.sin(t) * 4, 70, 0, 7); g.fill();
      g.fillRect(105, 290, 150, 190);
      g.fillStyle = "#13294b"; g.fillRect(105, 300, 150, 180);
    };
    draw(); setInterval(draw, 100);
    return c.captureStream ? c.captureStream(10) : { getTracks: () => [], active: true };
  }
  // Our own camera object, so this test browser can't swap its real one back in.
  const fakeDevices = { getUserMedia: async () => { await later(); return fakeStream(); } };
  try { Object.defineProperty(navigator, "mediaDevices", { get: () => fakeDevices, configurable: true }); }
  catch (e) { navigator.mediaDevices.getUserMedia = fakeDevices.getUserMedia; }
  window.MediaRecorder = class {
    constructor(stream, opts) { this.mimeType = (opts && opts.mimeType) || "video/mp4"; this.state = "inactive"; this.opts = opts; }
    static isTypeSupported(t) { return /^video\/mp4/.test(t); }
    start() { this.state = "recording"; this._t = setInterval(() => this.ondataavailable && this.ondataavailable({ data: new Blob([new Uint8Array(150000)], { type: "video/mp4" }) }), 1000); }
    stop() {
      clearInterval(this._t); this.state = "inactive";
      setTimeout(() => { this.ondataavailable && this.ondataavailable({ data: new Blob([new Uint8Array(40000)], { type: "video/mp4" }) }); this.onstop && this.onstop(); }, 30);
    }
  };
})();
