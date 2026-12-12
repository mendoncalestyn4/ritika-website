/* Grader page: list of attempts → each answer with its video (short-lived
   link), the question, time taken, time limit, and a score + comment. */
(function () {
  "use strict";
  const { el, fmtTime, fmtDate, cfg } = App;
  const $ = id => document.getElementById(id);
  App.setupTextSizes();

  const SCREENS = ["loading", "problem", "list", "attempt", "questions", "settings"];
  function show(name) {
    SCREENS.forEach(s => $("screen-" + s).classList.toggle("hidden", s !== name));
    if (["questions", "settings", "list", "attempt"].includes(name)) {
      $("tab-questions").classList.toggle("active", name === "questions");
      $("tab-settings").classList.toggle("active", name === "settings");
      $("tab-answers").classList.toggle("active", name === "list" || name === "attempt");
    }
  }

  let me = null;
  let settings = { score_max: 10 };
  let names = {};          // user id → display name
  let currentAttempt = null;

  $("btn-signout").addEventListener("click", () => App.signOut());

  /* ---------- change a password (grader only) ----------
     The database checks the grader's own current password first
     (grader_set_password in supabase/4-change-passwords.sql). */
  const pwDialog = $("pw-dialog");
  function pwMsg(id, text) {
    ["pw-error", "pw-ok"].forEach(x => { $(x).classList.add("hidden"); $(x).textContent = ""; });
    if (text) { $(id).textContent = text; $(id).classList.remove("hidden"); }
  }
  function pwUser() { $("pw-user").value = $("pw-who").value; }
  async function openPassword() {
    pwMsg();
    ["pw-new", "pw-new2", "pw-mine"].forEach(x => { $(x).value = ""; });
    $("pw-save").disabled = true;
    const who = $("pw-who");
    App.put(who, el("option", { value: "", text: "Loading…" }));
    if (typeof pwDialog.showModal === "function") pwDialog.showModal(); else pwDialog.setAttribute("open", "");
    try {
      const rows = await q(() => App.sb().rpc("site_logins"));
      const mine = me && me.session && me.session.user ? (me.session.user.email || "").toLowerCase() : "";
      App.put(who, (rows || []).map(r => el("option", { value: r.email,
        text: `${r.display_name || r.email}${(r.email || "").toLowerCase() === mine ? " (you)" : r.role === "candidate" ? " (candidate)" : ""}` })));
      if (!who.options.length) throw new Error("No accounts found.");
      pwUser();
      $("pw-save").disabled = false;
      $("pw-new").focus();
    } catch (e) {
      App.put(who, el("option", { value: "", text: "Couldn't load the accounts" }));
      pwMsg("pw-error", /function|schema cache|could not find/i.test(String(e && e.message))
        ? "Password changing isn't switched on yet. Run supabase/4-change-passwords.sql in Supabase first."
        : App.friendlyError(e));
    }
  }
  function closePassword() {
    ["pw-new", "pw-new2", "pw-mine"].forEach(x => { $(x).value = ""; });
    if (typeof pwDialog.close === "function") pwDialog.close(); else pwDialog.removeAttribute("open");
  }
  $("btn-password").addEventListener("click", openPassword);
  $("pw-close").addEventListener("click", closePassword);
  $("pw-who").addEventListener("change", () => { pwUser(); pwMsg(); });
  $("pw-form").addEventListener("submit", async e => {
    e.preventDefault();
    const email = $("pw-who").value, np = $("pw-new").value, np2 = $("pw-new2").value, mine = $("pw-mine").value;
    if (!email) return pwMsg("pw-error", "Pick whose password to change.");
    if (np.length < 8) return pwMsg("pw-error", "The new password needs at least 8 characters.");
    if (np !== np2) return pwMsg("pw-error", "The two new passwords don't match.");
    if (!mine) return pwMsg("pw-error", "Type your own current password.");
    pwMsg();
    $("pw-save").disabled = true;
    try {
      await q(() => App.sb().rpc("grader_set_password", { p_email: email, p_new_password: np, p_my_password: mine }));
      const name = $("pw-who").selectedOptions[0] ? $("pw-who").selectedOptions[0].textContent : email;
      ["pw-new", "pw-new2", "pw-mine"].forEach(x => { $(x).value = ""; });
      pwMsg("pw-ok", `Done. ${name.replace(/ \((you|candidate)\)$/, "")}'s password is changed. Use the new one at the next login.`);
    } catch (err) {
      pwMsg("pw-error", App.friendlyError(err));
    } finally {
      $("pw-save").disabled = false;
    }
  });

  function problem(err, retry) {
    $("problem-text").textContent = App.friendlyError(err);
    $("btn-problem-retry").onclick = retry;
    show("problem");
  }

  async function q(fn) {
    const { data, error } = await fn();
    if (error) throw error;
    return data;
  }

  /* ---------- list ---------- */
  async function loadList() {
    show("loading");
    try {
      const [attempts, answers, grades] = await Promise.all([
        q(() => App.sb().from("attempts").select("id, candidate_id, round, started_at, finished_at").order("started_at", { ascending: false })),
        q(() => App.sb().from("answers").select("id, attempt_id, submitted_at, away_count, kind, self_score, is_correct")),
        q(() => Progress.loadGrades(c => App.sb().from("grades").select("answer_id, grader_id, score, skills" + c)))
      ]);
      App.put($("progress-slot"), attempts.length
        ? Progress.card(Progress.compute(attempts, answers, grades), settings.score_max || 10, { reportLink: true })
        : document.createTextNode(""));
      const box = $("attempt-list");
      box.replaceChildren();
      if (!attempts.length) {
        box.appendChild(el("p", { class: "notice", text: "No attempts yet. They'll appear here as soon as the candidate starts the real assessment." }));
      }
      attempts.forEach(a => {
        const mine = answers.filter(x => x.attempt_id === a.id);
        const sent = mine.filter(x => x.submitted_at).length;
        const awayOn = mine.filter(x => x.away_count > 0).length;
        const gradedByMe = mine.filter(x => grades.some(g => g.answer_id === x.id && g.grader_id === me.session.user.id)).length;
        const who = names[a.candidate_id] || "Candidate";
        box.appendChild(el("button", { class: "attempt-row", onclick: () => openAttempt(a.id) },
          el("span", { class: "avatar", "aria-hidden": "true", text: (who.trim()[0] || "C").toUpperCase() }),
          el("div", { class: "row-main" },
          el("div", { class: "who", text: `${who}${a.round ? " · Round " + a.round : ""}` }),
          el("div", { class: "meta" },
            el("span", { text: fmtDate(a.started_at) }),
            el("span", { class: a.finished_at ? "tag ok" : "tag warn", text: a.finished_at ? "Finished" : "Not finished" }),
            el("span", null, "Answers: ", el("b", { text: String(sent) })),
            sent - gradedByMe > 0 ? el("span", { class: "tag new", text: `${sent - gradedByMe} to review` }) : null,
            el("span", null, "Graded by you: ", el("b", { text: `${gradedByMe} of ${sent}` })),
            awayOn ? el("span", { class: "tag warn", text: `Left the site on ${awayOn} answer${awayOn > 1 ? "s" : ""}` }) : null)),
          el("span", { class: "chev", "aria-hidden": "true", text: "›" })));
      });
      show("list");
    } catch (e) {
      problem(e, loadList);
    }
  }

  /* ---------- one attempt ---------- */
  async function openAttempt(id) {
    currentAttempt = id;
    if (location.hash !== "#" + id) history.pushState(null, "", "#" + id);
    show("loading");
    try {
      const attempt = await q(() => App.sb().from("attempts").select("*").eq("id", id).maybeSingle());
      if (!attempt) { await loadList(); return; }
      const answers = await q(() => App.sb().from("answers").select("*").eq("attempt_id", id).order("number"));
      const grades = answers.length
        ? await q(() => App.sb().from("grades").select("*").in("answer_id", answers.map(a => a.id)))
        : [];
      const urls = await signVideos(answers);

      $("attempt-title").textContent = `${names[attempt.candidate_id] || "Candidate"}${attempt.round ? " · Round " + attempt.round : ""} · ${fmtDate(attempt.started_at)}`;
      App.put($("attempt-meta"), 
        el("span", { class: attempt.finished_at ? "tag ok" : "tag warn", text: attempt.finished_at ? `Finished ${fmtDate(attempt.finished_at)}` : "Not finished yet" }),
        el("span", null, "Answers: ", el("b", { text: String(answers.filter(a => a.submitted_at).length) })),
        mcqScore(answers));
      $("link-note").textContent = `Video links stop working after ${Math.round((cfg.SIGNED_URL_SECONDS || 900) / 60)} minutes. Tap "Reload videos" if one won't play.`;

      const list = $("answer-list");
      list.replaceChildren();
      if (!answers.length) list.appendChild(el("div", { class: "card" }, el("p", { class: "muted", text: "No answers in this attempt yet." })));
      answers.forEach(a => list.appendChild(answerCard(a, grades.filter(g => g.answer_id === a.id), urls[a.video_path])));
      show("attempt");
      window.scrollTo(0, 0);
    } catch (e) {
      problem(e, () => openAttempt(id));
    }
  }

  function mcqScore(answers) {
    const mc = answers.filter(a => a.kind === "mcq" && a.submitted_at);
    if (!mc.length) return null;
    return el("span", null, "Multiple choice right: ", el("b", { text: `${mc.filter(a => a.is_correct).length} of ${mc.length}` }));
  }

  async function signVideos(answers) {
    const paths = answers.filter(a => a.video_path).map(a => a.video_path);
    const urls = {};
    if (!paths.length) return urls;
    const signed = await q(() => App.sb().storage.from("answers").createSignedUrls(paths, cfg.SIGNED_URL_SECONDS || 900));
    (signed || []).forEach(s => { if (s.signedUrl && !s.error) urls[s.path] = s.signedUrl; });
    return urls;
  }

  function answerCard(a, grades, videoUrl) {
    const card = el("div", { class: "card" },
      el("span", { class: "tag", text: `Question ${a.number}` }),
      el("div", { class: "question", text: a.question_text }));

    if (a.kind === "mcq") card.firstChild.after(el("span", { class: "tag mcq", text: "Multiple choice" }));
    if (!a.submitted_at) {
      card.appendChild(el("div", { class: "novideo", text: "Not answered yet (the question was opened but no answer was sent)." }));
    } else if (a.kind === "mcq") {
      card.appendChild(App.mcqResult(a, "She"));
    } else if (videoUrl) {
      card.appendChild(el("video", { class: "player", controls: true, playsinline: true, preload: "metadata", src: videoUrl }));
    } else if (a.video_deleted_at) {
      card.appendChild(el("div", { class: "novideo", text: `Video deleted on ${fmtDate(a.video_deleted_at)}.` }));
    } else if (a.upload_failed) {
      card.appendChild(el("div", { class: "novideo", text: "This video didn't upload (weak connection). She may have saved it on her phone." }));
    } else {
      card.appendChild(el("div", { class: "novideo", text: "Video not available." }));
    }

    if (a.away_count > 0) card.appendChild(awayNote(a));

    if (a.submitted_at) {
      const serverSecs = (new Date(a.submitted_at) - new Date(a.shown_at)) / 1000;
      card.appendChild(el("div", { class: "meta" },
        el("span", null, "Time taken: ", el("b", { text: fmtTime(a.seconds_taken) })),
        el("span", null, "Time limit: ", el("b", { text: fmtTime(a.answer_seconds) })),
        el("span", { text: a.timed_out ? "⏱ Ran out of time" : a.kind === "mcq" ? "Answered in time" : "✅ Finished early" }),
        el("span", { title: "From when the question appeared (including reading time and sending the video) to when the answer was saved, by the server's clock" },
          "Question open → saved: ", el("b", { text: fmtTime(serverSecs) })),
        a.times_shown > 1 ? el("span", { class: "tag warn", text: `Page reloaded: question shown ${a.times_shown} times` }) : null,
        a.kind !== "mcq" ? el("span", { title: "She picked this on the break screen, before seeing any marks" },
          "Her own score: ", el("b", { text: a.self_score === null || a.self_score === undefined ? "not given" : `${a.self_score} / ${settings.score_max || 10}` })) : null));
      if (a.kind === "mcq") card.appendChild(el("p", { class: "muted small", text: "Marked automatically. A score and comment are optional here." }));
      card.appendChild(gradeBox(a, grades));
    }
    return card;
  }

  /* She switched app, minimised the site or locked the phone while this
     question was open (reading time or recording). Measured by her phone. */
  function awayNote(a) {
    const secs = Math.round(Number(a.away_seconds) || 0);
    const long = secs < 60 ? `${secs} second${secs === 1 ? "" : "s"}`
      : `${Math.floor(secs / 60)} min ${secs % 60} s`;
    const times = a.away_count === 1 ? "once" : `${a.away_count} times`;
    return el("div", { class: "away-note", title: "Counted from when the question appeared until she stopped recording. Measured by her phone." },
      "⚠️ Left the site ", el("b", { text: times }), " while this question was open, ",
      el("b", { text: long }), " away in total.");
  }

  function gradeBox(a, grades) {
    const myId = me.session.user.id;
    const mine = grades.find(g => g.grader_id === myId) || {};
    const others = grades.filter(g => g.grader_id !== myId);
    const max = settings.score_max || 10;

    const select = el("select", { "aria-label": "Score" }, el("option", { value: "", text: "–" }));
    for (let i = 0; i <= max; i++) select.appendChild(el("option", { value: String(i), text: String(i) }));
    select.value = mine.score === null || mine.score === undefined ? "" : String(mine.score);
    const comment = el("textarea", { "aria-label": "Comment", placeholder: "What went well, what didn't (optional)" });
    comment.value = mine.comment || "";
    const improve = el("textarea", { "aria-label": "How to improve", placeholder: "One or two things to work on (optional)" });
    improve.value = mine.improvement || "";
    const saved = el("span", { class: "saved-msg" });
    const btn = el("button", { class: "btn small-btn", text: "Save" });

    /* Tap-to-score buttons (0 to max). The dropdown stays underneath and
       holds the value; it's only shown when the scale is too long for buttons. */
    let chips = null;
    if (max <= 20) {
      const syncChips = () => chips.querySelectorAll(".score-chip").forEach(c =>
        c.classList.toggle("on", c.dataset.v !== "" && c.dataset.v === select.value));
      chips = el("div", { class: "score-chips", role: "group", "aria-label": "Score" });
      for (let i = 0; i <= max; i++) chips.appendChild(el("button", { type: "button", class: "score-chip", "data-v": String(i), text: String(i),
        onclick: () => { select.value = String(i); select.dispatchEvent(new Event("change")); } }));
      chips.appendChild(el("button", { type: "button", class: "score-chip clear", "data-v": "", text: "Clear",
        onclick: () => { select.value = ""; select.dispatchEvent(new Event("change")); } }));
      select.classList.add("visually-hidden");
      select.setAttribute("tabindex", "-1");
      select.addEventListener("change", syncChips);
      syncChips();
    }

    /* Five skills, 1 to 5 each (video answers only). Tap again to clear. */
    const skills = Object.assign({}, mine.skills || {});
    let skillBox = null;
    if (a.kind !== "mcq") {
      skillBox = el("div", { class: "skill-rate" },
        el("label", { text: "Skills, 1 to 5 (optional)" }),
        Progress.SKILLS.map(([k, name]) => {
          const row = el("div", { class: "skill-pick", role: "group", "aria-label": name },
            el("span", { class: "skill-name", text: name }));
          const sync = () => row.querySelectorAll(".skill-chip").forEach(c => {
            const on = Number(c.dataset.v) === skills[k];
            c.classList.toggle("on", on);
            c.setAttribute("aria-pressed", on ? "true" : "false");
          });
          for (let v = 1; v <= 5; v++) {
            row.appendChild(el("button", { type: "button", class: "skill-chip", "data-v": String(v), text: String(v),
              "aria-label": `${name}: ${v} out of 5`,
              onclick: () => { if (skills[k] === v) delete skills[k]; else skills[k] = v; sync(); markDirty(); } }));
          }
          sync();
          return row;
        }));
    }

    /* Body language ticks (video answers only). Tap to tick, tap again to untick. */
    const body = new Set(mine.body || []);
    let bodyBox = null;
    if (a.kind !== "mcq") {
      const chip = ([k, name, good]) => {
        const c = el("button", { type: "button", class: "body-chip " + (good ? "good" : "bad"), "data-k": k,
          text: (good ? "✓ " : "✗ ") + name });
        const sync = () => { c.classList.toggle("on", body.has(k)); c.setAttribute("aria-pressed", body.has(k) ? "true" : "false"); };
        c.addEventListener("click", () => { if (body.has(k)) body.delete(k); else body.add(k); sync(); markDirty(); });
        sync();
        return c;
      };
      bodyBox = el("div", { class: "body-rate" },
        el("label", { text: "Body language (tick what you saw, optional)" }),
        el("div", { class: "body-chips", role: "group", "aria-label": "Went well" }, Progress.BODY.filter(b => b[2]).map(chip)),
        el("div", { class: "body-chips", role: "group", "aria-label": "To work on" }, Progress.BODY.filter(b => !b[2]).map(chip)));
    }

    const markDirty = () => { saved.textContent = ""; };
    select.addEventListener("change", markDirty);
    comment.addEventListener("input", markDirty);
    improve.addEventListener("input", markDirty);

    btn.addEventListener("click", async () => {
      btn.disabled = true;
      saved.textContent = "Saving…";
      try {
        const row = {
          answer_id: a.id,
          grader_id: myId,
          score: select.value === "" ? null : Number(select.value),
          comment: comment.value.trim(),
          improvement: improve.value.trim(),
          skills,
          updated_at: new Date().toISOString()
        };
        if (bodyBox) row.body = Progress.BODY.map(b => b[0]).filter(k => body.has(k));
        const send = r => App.sb().from("grades").upsert(r, { onConflict: "answer_id,grader_id" });
        let res = await send(row);
        if (res.error && "body" in row && /body/i.test(String(res.error.message || ""))) {
          // The body language step (7-body-language.sql) isn't in Supabase yet.
          const { body: _skip, ...rest } = row;
          res = await send(rest);
          if (!res.error) alert("Saved, but the body language ticks weren't, because that part isn't switched on in Supabase yet.");
        }
        if (res.error) throw res.error;
        saved.textContent = "Saved ✓";
      } catch (e) {
        saved.textContent = "";
        alert("Couldn't save: " + App.friendlyError(e));
      }
      btn.disabled = false;
    });

    return el("div", { class: "grade-box" },
      el("div", { class: "grade-row" },
        el("div", null, el("label", { text: `Your score (out of ${max})` }), select, chips)),
      skillBox,
      bodyBox,
      el("label", { text: "Comment" }),
      comment,
      el("label", { text: "How to improve" }),
      improve,
      settings.candidate_sees_grades ? el("p", { class: "muted small", text: "She can see your score, skill ratings, body language ticks, comment and tips when she logs in." }) : null,
      el("div", { class: "save-row" }, btn, saved),
      others.map(g => el("div", { class: "other-grade" },
        el("b", { text: `${names[g.grader_id] || "Other grader"}: ${g.score ?? "–"} / ${max}` }),
        Progress.skillsText(g.skills) ? el("div", { class: "muted small", text: Progress.skillsText(g.skills) }) : null,
        Progress.bodyText(g.body) ? el("div", { class: "muted small", text: Progress.bodyText(g.body) }) : null,
        g.comment ? el("div", { text: g.comment }) : null,
        g.improvement ? el("div", null, el("i", { text: "To improve: " }), g.improvement) : null)));
  }

  $("btn-back").addEventListener("click", () => { history.pushState(null, "", location.pathname); currentAttempt = null; loadList(); });
  $("btn-refresh").addEventListener("click", loadList);
  $("btn-reload-videos").addEventListener("click", () => openAttempt(currentAttempt));
  window.addEventListener("popstate", () => {
    const id = location.hash.slice(1);
    if (id === "questions") loadQuestions();
    else if (id === "settings") loadSettings();
    else if (/^[0-9a-f-]{36}$/i.test(id)) openAttempt(id); else { currentAttempt = null; loadList(); }
  });

  /* ---------- questions ---------- */
  const DRAFT_KEY = "question_round_draft_v2";
  const BOXES = 8;
  const MAX_OPTS = 6;
  const LETTERS = "ABCDEF";
  function timeOptions(select, from, to, step, value) {
    select.replaceChildren();
    for (let t = from; t <= to; t += step) select.appendChild(el("option", { value: String(t), text: fmtTime(t) }));
    select.value = String(value);
  }

  /* Option boxes for a multiple-choice question, each with a "right
     answer" button. Used when adding a round and when editing. */
  function optionEditor(name, options, correct, onChange) {
    const wrap = el("div", { class: "opt-editor" });
    const rows = [];
    const addRow = (value) => {
      const i = rows.length;
      const radio = el("input", { type: "radio", name, value: String(i), "aria-label": `Option ${LETTERS[i]} is the right answer` });
      const input = el("input", { type: "text", class: "opt-in", maxlength: "300", placeholder: `Option ${LETTERS[i]}`, "aria-label": `Option ${LETTERS[i]}` });
      input.value = value || "";
      radio.addEventListener("change", onChange);
      input.addEventListener("input", onChange);
      const row = el("label", { class: "opt-row" }, radio, el("span", { class: "letter", text: LETTERS[i] }), input);
      rows.push({ radio, input, row });
      wrap.insertBefore(row, more);
      more.classList.toggle("hidden", rows.length >= MAX_OPTS);
    };
    const more = el("button", { type: "button", class: "link-small", text: "+ Add option", onclick: () => { addRow(""); onChange(); } });
    wrap.appendChild(el("p", { class: "muted small opt-hint", text: "Tick the circle next to the right answer." }));
    wrap.appendChild(more);
    const start = Math.max(4, (options || []).length);
    for (let i = 0; i < Math.min(start, MAX_OPTS); i++) addRow((options || [])[i]);
    if (correct !== null && correct !== undefined && rows[correct]) rows[correct].radio.checked = true;
    return {
      node: wrap,
      values: () => rows.map(r => r.input.value),
      correct: () => { const r = rows.findIndex(x => x.radio.checked); return r < 0 ? null : r; }
    };
  }

  /* Checks one multiple-choice question before saving. Returns the empty
     boxes removed and the right answer moved to match, or an error. */
  function tidyMcq(values, correct) {
    const opts = [];
    let right = null;
    values.forEach((v, i) => {
      const t = v.trim();
      if (!t) return;
      if (i === correct) right = opts.length;
      opts.push(t);
    });
    if (opts.length < 2) return { error: "needs at least 2 options." };
    if (right === null) return { error: correct === null ? "pick which option is right (tick its circle)." : "the option ticked as right is empty." };
    return { options: opts, correct: right };
  }

  const slots = [];
  function buildNewRoundForm() {
    const box = $("new-qs");
    if (box.childElementCount) return;
    let draft = {};
    try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || "{}"); } catch (e) {}
    const items = draft.items || [];
    for (let i = 0; i < BOXES; i++) {
      const d = items[i] || {};
      const ta = el("textarea", { class: "new-q", maxlength: "2000", "aria-label": `Question ${i + 1}`, placeholder: `Question ${i + 1}` });
      ta.value = d.text || "";
      ta.addEventListener("input", saveDraft);
      const editor = optionEditor(`new-right-${i}`, d.options, d.correct, saveDraft);
      const slot = { ta, editor, kind: d.kind === "mcq" ? "mcq" : "video" };
      const vBtn = el("button", { type: "button", class: "kind-btn", text: "🎥 Video" });
      const mBtn = el("button", { type: "button", class: "kind-btn", text: "☑ Multiple choice" });
      const setKind = k => {
        slot.kind = k;
        vBtn.classList.toggle("on", k === "video"); vBtn.setAttribute("aria-pressed", String(k === "video"));
        mBtn.classList.toggle("on", k === "mcq"); mBtn.setAttribute("aria-pressed", String(k === "mcq"));
        editor.node.classList.toggle("hidden", k !== "mcq");
      };
      vBtn.addEventListener("click", () => { setKind("video"); saveDraft(); });
      mBtn.addEventListener("click", () => { setKind("mcq"); saveDraft(); });
      setKind(slot.kind);
      slot.setKind = setKind;
      slots.push(slot);
      box.appendChild(el("div", { class: "q-input" }, el("span", { class: "num", text: String(i + 1) }),
        el("div", { class: "slot-body" },
          el("div", { class: "kind-pick", role: "group", "aria-label": `Question ${i + 1} type` }, vBtn, mBtn),
          ta, editor.node)));
    }
    timeOptions($("new-prep"), 0, 300, 10, draft.prep ?? 140);
    timeOptions($("new-answer"), 30, 240, 10, Math.min(draft.answer ?? 80, 240));
    timeOptions($("new-mcq"), 10, 180, 5, draft.mcq ?? 60);
    ["new-prep", "new-answer", "new-mcq"].forEach(id => $(id).addEventListener("change", saveDraft));
  }
  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        items: slots.map(s => ({ kind: s.kind, text: s.ta.value, options: s.editor.values(), correct: s.editor.correct() })),
        prep: Number($("new-prep").value), answer: Number($("new-answer").value), mcq: Number($("new-mcq").value) }));
    } catch (e) {}
  }
  function clearRoundForm() {
    $("new-qs").replaceChildren();
    slots.length = 0;
    const keep = { prep: Number($("new-prep").value), answer: Number($("new-answer").value), mcq: Number($("new-mcq").value) };
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(keep)); } catch (e) {}
    buildNewRoundForm();
  }

  async function loadQuestions() {
    if (location.hash !== "#questions") history.pushState(null, "", "#questions");
    currentAttempt = null;
    show("loading");
    try {
      const [qs, attempts] = await Promise.all([
        q(() => App.sb().from("questions").select("*").order("position")),
        q(() => App.sb().from("attempts").select("id, round, started_at, finished_at"))
      ]);
      buildNewRoundForm();
      const rounds = [...new Set(qs.filter(x => !x.is_practice).map(x => x.round))].sort((a, b) => b - a);
      const next = (rounds[0] || 0) + 1;
      $("new-round-title").textContent = `Add round ${next}`;
      $("btn-add-round").textContent = `Save round ${next}`;
      $("btn-add-round").dataset.round = String(next);

      const list = $("round-list");
      list.replaceChildren();
      rounds.forEach(r => {
        const inRound = qs.filter(x => !x.is_practice && x.round === r).sort((a, b) => a.position - b.position || a.id - b.id);
        const att = attempts.filter(a => a.round === r);
        const done = att.filter(a => a.finished_at).sort((a, b) => (a.finished_at < b.finished_at ? 1 : -1))[0];
        const status = done ? el("span", { class: "tag ok", text: `Done ${fmtDate(done.finished_at)}` })
          : att.length ? el("span", { class: "tag warn", text: "In progress" })
          : el("span", { class: "tag", text: "Not started yet" });
        const on = inRound.filter(x => x.active).length;
        const vid = inRound.find(x => x.kind !== "mcq"), mcq = inRound.find(x => x.kind === "mcq");
        const parts = [`${on} question${on === 1 ? "" : "s"}`];
        if (vid) parts.push(`video: ${fmtTime(vid.prep_seconds)} reading, ${fmtTime(vid.answer_seconds)} answer`);
        if (mcq) parts.push(`multiple choice: ${fmtTime(mcq.answer_seconds)} each`);
        list.appendChild(el("div", { class: "card round-card" },
          el("div", { class: "round-head" }, el("h2", { text: `Round ${r}` }), status),
          el("p", { class: "muted small", text: parts.join(" · ") }),
          inRound.map((x, i) => questionItem(x, i + 1))));
      });
      const practice = qs.filter(x => x.is_practice);
      if (practice.length) {
        list.appendChild(el("div", { class: "card" },
          el("div", { class: "round-head" }, el("h2", { text: "Practice question" }), el("span", { class: "tag practice", text: "Not marked" })),
          el("p", { class: "muted small", text: "She can try this as often as she likes. It's never sent to you." }),
          practice.map((x, i) => questionItem(x, i + 1))));
      }
      show("questions");
    } catch (e) {
      problem(e, loadQuestions);
    }
  }

  function questionItem(x, n) {
    const item = el("div", { class: "q-item" + (x.active ? "" : " off") });
    const isMcq = x.kind === "mcq";
    const view = () => {
      App.put(item,
        el("div", { class: "q-text" }, el("b", { text: `${n}. ` }), x.text,
          isMcq ? el("span", { class: "tag mcq inline", text: "Multiple choice" }) : null),
        isMcq ? el("ol", { class: "mcq-list small-list" }, (x.options || []).map((o, i) =>
          el("li", { class: "mcq-row" + (i === x.correct_option ? " right" : "") },
            el("span", { class: "letter", "aria-hidden": "true", text: LETTERS[i] }),
            el("span", { class: "opt-text", text: o }),
            i === x.correct_option ? el("span", { class: "mark ok", text: "Right answer" }) : null))) : null,
        el("div", { class: "q-actions" },
          el("button", { class: "link-small", text: "Edit", onclick: edit }),
          el("button", { class: "link-small", text: x.active ? "Turn off" : "Turn on", onclick: toggle }),
          x.active ? null : el("span", { class: "muted small", text: "Off: she won't get this one" })));
    };
    const edit = () => {
      const ta = el("textarea", { maxlength: "2000", "aria-label": "Question text" });
      ta.value = x.text;
      const msg = el("span", { class: "muted small" });
      const editor = isMcq ? optionEditor(`edit-right-${x.id}`, x.options, x.correct_option, () => {}) : null;
      App.put(item, ta, editor ? editor.node : null, el("div", { class: "q-actions" },
        el("button", { class: "btn small-btn", text: "Save", onclick: async e => {
          let tidy = null;
          if (editor) {
            tidy = tidyMcq(editor.values(), editor.correct());
            if (tidy.error) { msg.textContent = "This question " + tidy.error; return; }
          }
          e.target.disabled = true;
          msg.textContent = "Saving…";
          try {
            await q(() => App.sb().rpc("update_question", { p_id: x.id, p_text: ta.value, p_active: x.active }));
            x.text = ta.value.trim();
            if (tidy) {
              await q(() => App.sb().rpc("update_mcq", { p_id: x.id, p_options: tidy.options, p_correct: tidy.correct }));
              x.options = tidy.options;
              x.correct_option = tidy.correct;
            }
            view();
          } catch (err) { msg.textContent = App.friendlyError(err); e.target.disabled = false; }
        } }),
        el("button", { class: "link-small", text: "Cancel", onclick: view }), msg));
      ta.focus();
    };
    const toggle = async e => {
      e.target.disabled = true;
      try {
        await q(() => App.sb().rpc("update_question", { p_id: x.id, p_text: x.text, p_active: !x.active }));
        x.active = !x.active;
        item.classList.toggle("off", !x.active);
        view();
      } catch (err) { alert("Couldn't change it: " + App.friendlyError(err)); e.target.disabled = false; }
    };
    view();
    return item;
  }

  $("btn-add-round").addEventListener("click", async () => {
    const btn = $("btn-add-round"), errBox = $("add-round-error");
    errBox.classList.add("hidden");
    const fail = text => { errBox.textContent = text; errBox.classList.remove("hidden"); };
    const items = [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i], text = s.ta.value.trim();
      if (!text) continue;
      if (s.kind === "mcq") {
        const tidy = tidyMcq(s.editor.values(), s.editor.correct());
        if (tidy.error) { fail(`Question ${i + 1} ${tidy.error}`); s.ta.focus(); return; }
        items.push({ kind: "mcq", text, options: tidy.options, correct: tidy.correct });
      } else {
        items.push({ kind: "video", text });
      }
    }
    if (!items.length) { fail("Type at least one question."); return; }
    const r = btn.dataset.round;
    const m = items.filter(x => x.kind === "mcq").length;
    const kinds = m === 0 ? "" : m === items.length ? " (all multiple choice)" : ` (${m} multiple choice)`;
    if (!confirm(`Save round ${r} with ${items.length} question${items.length === 1 ? "" : "s"}${kinds}? She'll get ${items.length === 1 ? "it" : "them"} after the rounds before it.`)) return;
    btn.disabled = true;
    try {
      await q(() => App.sb().rpc("add_round", {
        p_items: items, p_prep_seconds: Number($("new-prep").value),
        p_answer_seconds: Number($("new-answer").value), p_mcq_seconds: Number($("new-mcq").value) }));
      clearRoundForm();
      await loadQuestions();
      window.scrollTo(0, 0);
    } catch (e) {
      fail("Couldn't save: " + App.friendlyError(e));
    }
    btn.disabled = false;
  });


  /* ---------- settings + video storage ----------
     save_settings, video_storage and mark_videos_deleted are in
     supabase/6-videos-and-settings.sql. */
  const SWITCHES = [
    ["candidate_can_rewatch", "She can watch her answers again", "After a round she can replay her own videos."],
    ["candidate_sees_grades", "She sees your scores", "Your score, skill ratings, body language ticks, comment and tips show when she logs in."],
    ["allow_retakes", "She can redo a round", "Lets her start a finished round again."],
    ["breather_after_each", "Short break after each question", "A pause screen before the next question starts."],
    ["hide_question_while_answering", "Hide the question while she answers", "The question disappears when recording starts."]
  ];
  const FREE_BYTES = 1024 * 1024 * 1024;   // Supabase free plan: 1 GB of files
  const notReady = e => /function|schema cache|could not find/i.test(String(e && e.message));
  const NOT_READY = "This isn't switched on yet. Run supabase/6-videos-and-settings.sql in Supabase first.";
  function mb(bytes) {
    const m = bytes / (1024 * 1024);
    return m >= 100 ? `${Math.round(m)} MB` : `${m.toFixed(1)} MB`;
  }
  function setMsg(id, text) {
    const box = $(id);
    box.textContent = text || "";
    box.classList.toggle("hidden", !text);
  }
  let savedTimer = null;
  async function saveSetting(patch, control) {
    setMsg("settings-error"); $("settings-saved").classList.add("hidden");
    control.disabled = true;
    try {
      const row = await q(() => App.sb().rpc("save_settings", { p: patch }));
      if (row) settings = row;
      $("settings-saved").classList.remove("hidden");
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => $("settings-saved").classList.add("hidden"), 2500);
    } catch (e) {
      setMsg("settings-error", notReady(e) ? NOT_READY : "Couldn't save: " + App.friendlyError(e));
    }
    control.disabled = false;
    drawSwitches();
  }
  function drawSwitches() {
    App.put($("settings-list"), SWITCHES.map(([key, title, note]) => {
      const sw = el("button", { class: "switch", type: "button", role: "switch", id: "set-" + key,
        "aria-checked": settings[key] ? "true" : "false", "aria-label": title });
      sw.addEventListener("click", () => saveSetting({ [key]: !settings[key] }, sw));
      return el("div", { class: "set-row" },
        el("label", { class: "set-text", for: "set-" + key }, el("b", { text: title }), el("span", { class: "muted small", text: note })),
        sw);
    }));
    const sel = $("set-score-max");
    const cur = settings.score_max || 10;
    const opts = [...new Set([5, 10, 20, 100, cur])].sort((a, b) => a - b);
    sel.replaceChildren(...opts.map(n => el("option", { value: String(n), text: `Out of ${n}` })));
    sel.value = String(cur);
  }
  $("set-score-max").addEventListener("change", e => saveSetting({ score_max: Number(e.target.value) }, e.target));

  async function drawStorage() {
    setMsg("storage-error");
    const list = $("storage-list");
    try {
      const [rows, total] = await Promise.all([
        q(() => App.sb().rpc("video_storage")),
        q(() => App.sb().rpc("video_storage_total"))
      ]);
      const used = Number(total) || 0;
      const pct = Math.min(100, used / FREE_BYTES * 100);
      $("storage-fill").style.width = pct.toFixed(1) + "%";
      $("storage-fill").parentElement.classList.toggle("full", pct >= 85);
      const finished = (rows || []).filter(r => r.finished_at && r.videos > 0);
      const perRound = finished.length ? finished.reduce((t, r) => t + Number(r.bytes), 0) / finished.length : 0;
      const room = perRound > 0 ? Math.max(0, Math.floor((FREE_BYTES - used) / perRound)) : null;
      $("storage-text").textContent = `${mb(used)} of 1 GB used` +
        (room === null ? "." : `, room for about ${room} more round${room === 1 ? "" : "s"}.`);
      if (!rows || !rows.length) { App.put(list, el("p", { class: "muted small", text: "No videos saved yet." })); return; }
      App.put(list, rows.slice().reverse().map(r => {
        const who = el("div", { class: "row-main" },
          el("div", { class: "who", text: `Round ${r.round || "?"} · ${fmtDate(r.started_at)}` }),
          el("div", { class: "muted small", text: `${r.videos} video${r.videos === 1 ? "" : "s"} · ${mb(Number(r.bytes))}` }));
        if (!r.finished_at) return el("div", { class: "store-row" }, who, el("span", { class: "tag", text: "Not finished" }));
        const btn = el("button", { class: "btn outline small-btn", type: "button", text: "Delete videos" });
        btn.addEventListener("click", () => deleteRound(r, btn));
        return el("div", { class: "store-row" }, who, btn);
      }));
    } catch (e) {
      $("storage-text").textContent = "";
      list.replaceChildren();
      setMsg("storage-error", notReady(e) ? NOT_READY : "Couldn't check storage: " + App.friendlyError(e));
    }
  }

  async function deleteRound(r, btn) {
    if (!confirm(`Delete the ${r.videos} video${r.videos === 1 ? "" : "s"} from round ${r.round}? Scores, comments and tips stay. This can't be undone.`)) return;
    setMsg("storage-error");
    btn.disabled = true; btn.textContent = "Deleting…";
    try {
      const rows = await q(() => App.sb().from("answers").select("video_path")
        .eq("attempt_id", r.attempt_id).is("video_deleted_at", null).not("video_path", "is", null));
      const paths = rows.map(x => x.video_path);
      if (paths.length) {
        await q(() => App.sb().storage.from("answers").remove(paths));
        await q(() => App.sb().rpc("mark_videos_deleted", { p_paths: paths }));
      }
    } catch (e) {
      setMsg("storage-error", notReady(e) ? NOT_READY : "Couldn't delete: " + App.friendlyError(e));
    }
    drawStorage();
  }

  async function loadSettings() {
    if (location.hash !== "#settings") history.pushState(null, "", "#settings");
    currentAttempt = null;
    setMsg("settings-error"); $("settings-saved").classList.add("hidden");
    drawSwitches();
    show("settings");
    drawStorage();
  }
  $("tab-settings").addEventListener("click", loadSettings);

  $("tab-questions").addEventListener("click", loadQuestions);
  $("tab-answers").addEventListener("click", () => { history.pushState(null, "", location.pathname); currentAttempt = null; loadList(); });

  async function init() {
    me = await App.requireRole("grader");
    if (!me) return;
    $("hello").textContent = me.name ? `Hi ${me.name}: answers to grade` : "Answers to grade";
    try {
      const [s, profiles] = await Promise.all([
        q(() => App.sb().from("settings").select("*").eq("id", 1).maybeSingle()),
        q(() => App.sb().from("profiles").select("id, display_name"))
      ]);
      if (s) settings = s;
      profiles.forEach(p => { names[p.id] = p.display_name; });
    } catch (e) {
      problem(e, init);
      return;
    }
    const id = location.hash.slice(1);
    if (id === "questions") loadQuestions();
    else if (id === "settings") loadSettings();
    else if (/^[0-9a-f-]{36}$/i.test(id)) openAttempt(id); else loadList();
  }
  init();
})();
