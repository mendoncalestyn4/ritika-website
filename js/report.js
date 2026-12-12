/* A printable report of every round: scores, her own scores, skill
   ratings, comments and tips. "Save as PDF" uses the phone's or
   computer's print screen. Works for the candidate and the graders. */
(function () {
  "use strict";
  const { el, fmtDate } = App;
  const $ = id => document.getElementById(id);
  const SCREENS = ["loading", "problem", "report"];
  const show = name => SCREENS.forEach(s => $("screen-" + s).classList.toggle("hidden", s !== name));

  async function q(fn) {
    const { data, error } = await fn();
    if (error) throw error;
    return data;
  }

  async function load() {
    show("loading");
    if (!App.configured) { location.replace("index.html"); return; }
    let me;
    try { me = await App.whoAmI(); }
    catch (e) { return problem(e); }
    if (!me.session) { location.replace("index.html"); return; }
    if (me.role !== "candidate" && me.role !== "grader") { location.replace("index.html?norole=1"); return; }
    const grader = me.role === "grader";
    $("btn-back").href = App.homeFor(me.role);

    try {
      const settings = (await q(() => App.sb().from("settings").select("*").maybeSingle())) || {};
      const max = settings.score_max || 10;
      let attempts = await q(() => App.sb().from("attempts").select("id, candidate_id, round, started_at, finished_at").order("started_at"));
      const names = {};
      if (grader) {
        (await q(() => App.sb().from("profiles").select("id, display_name, role"))).forEach(p => { names[p.id] = p.display_name; });
        // One report per candidate: the one who answered most recently.
        const latest = attempts[attempts.length - 1];
        if (latest) attempts = attempts.filter(a => a.candidate_id === latest.candidate_id);
      }
      const canSee = grader || settings.candidate_can_rewatch || settings.candidate_sees_grades;
      const seesGrades = grader || settings.candidate_sees_grades;
      const answers = attempts.length && canSee ? await q(() => App.sb().from("answers")
        .select("id, attempt_id, number, question_text, kind, options, chosen_option, correct_option, is_correct, submitted_at, seconds_taken, answer_seconds, timed_out, self_score, upload_failed")
        .in("attempt_id", attempts.map(a => a.id)).order("number")) : [];
      const grades = answers.length && seesGrades ? await q(() => Progress.loadGrades(c => App.sb().from("grades")
        .select("answer_id, grader_id, score, comment, improvement, skills" + c)
        .in("answer_id", answers.map(a => a.id)))) : [];

      const who = grader ? (names[attempts[0] && attempts[0].candidate_id] || "Candidate") : (me.name || "My");
      render({ grader, settings, max, attempts, answers, grades, names, who, seesGrades, canSee });
      show("report");
    } catch (e) {
      problem(e);
    }
  }

  function problem(e) {
    $("problem-text").textContent = App.friendlyError(e);
    $("btn-try").onclick = load;
    show("problem");
  }

  function render(d) {
    const box = $("report");
    box.replaceChildren();
    const sent = d.answers.filter(a => a.submitted_at);
    const rows = Progress.compute(d.attempts, d.answers, d.grades);
    const scored = rows.filter(r => r.graders !== null);
    const mcq = sent.filter(a => a.kind === "mcq");
    // Gap between her own score and the graders' average, per answer.
    const gaps = sent.filter(a => a.kind !== "mcq" && a.self_score !== null && a.self_score !== undefined).map(a => {
      const s = d.grades.filter(g => g.answer_id === a.id && g.score !== null && g.score !== undefined).map(g => g.score);
      return s.length ? a.self_score - s.reduce((x, y) => x + y, 0) / s.length : null;
    }).filter(v => v !== null);
    const gap = gaps.length ? Math.round(gaps.reduce((x, y) => x + y, 0) / gaps.length * 10) / 10 : null;
    const selfWord = d.grader ? "her" : "your";

    const title = d.grader ? `${d.who}'s progress report` : (d.who === "My" ? "My progress report" : `${d.who}'s progress report`);
    box.appendChild(el("div", { class: "card report-cover" },
      el("div", { class: "report-logo", "aria-hidden": "true", text: "✈" }),
      el("h1", { text: title }),
      el("p", { class: "muted", text: `Cabin crew assessment · made on ${fmtDate(new Date().toISOString())}` }),
      el("ul", { class: "summary" },
        el("li", null, el("b", { text: String(d.attempts.filter(a => a.finished_at).length) }), d.attempts.filter(a => a.finished_at).length === 1 ? " round finished" : " rounds finished"),
        el("li", null, el("b", { text: String(sent.length) }), sent.length === 1 ? " answer sent" : " answers sent"),
        d.seesGrades ? el("li", null, el("b", { text: scored.length ? `${scored[scored.length - 1].graders} / ${d.max}` : "–" }), " graders' average in the latest marked round") : null,
        d.seesGrades && scored.length ? el("li", null, el("b", { text: `${Math.max(...scored.map(r => r.graders))} / ${d.max}` }), " best round average") : null,
        mcq.length ? el("li", null, el("b", { text: `${mcq.filter(a => a.is_correct).length} of ${mcq.length}` }), " multiple-choice answers right") : null,
        gap !== null ? el("li", null, el("b", { text: gap > 0 ? `${gap} higher` : gap < 0 ? `${-gap} lower` : "the same" }),
          ` on average: ${selfWord} own score compared with the graders'`) : null)));

    if (!d.canSee) {
      box.appendChild(el("div", { class: "card" }, el("p", { class: "muted", text: "Your answers and feedback aren't switched on yet, so there's nothing to show here." })));
      return;
    }
    if (d.seesGrades) {
      box.appendChild(Progress.card(rows, d.max, { selfLabel: d.grader ? "Her own score" : "Your own score" }));
    } else {
      box.appendChild(el("div", { class: "card" }, el("p", { class: "muted", text: "Scores and feedback aren't switched on yet. The report shows your answers only." })));
    }

    const showRight = d.grader || !d.settings.allow_retakes;
    d.attempts.forEach((at, i) => {
      const mine = d.answers.filter(a => a.attempt_id === at.id);
      if (!mine.length) return;
      const sec = el("section", { class: "card report-round" },
        el("h2", { text: `${at.round ? "Round " + at.round : "Attempt " + (i + 1)} · ${fmtDate(at.started_at)}` }),
        el("p", { class: "muted small", text: at.finished_at ? `Finished ${fmtDate(at.finished_at)}` : "Not finished" }));
      mine.forEach(a => {
        const item = el("div", { class: "report-item" },
          el("div", { class: "report-q" },
            el("span", { class: "tag", text: `Question ${a.number}` }),
            a.kind === "mcq" ? el("span", { class: "tag mcq", text: "Multiple choice" }) : null),
          el("p", { class: "question small-q", text: a.question_text }));
        if (!a.submitted_at) {
          item.appendChild(el("p", { class: "muted", text: "Not answered." }));
        } else if (a.kind === "mcq") {
          item.appendChild(App.mcqResult(a, d.grader ? "She" : "You", showRight));
        } else {
          item.appendChild(el("p", { class: "meta" },
            el("span", null, (d.grader ? "Her" : "Your") + " own score: ",
              el("b", { text: a.self_score === null || a.self_score === undefined ? "not given" : `${a.self_score} / ${d.max}` })),
            a.upload_failed ? el("span", { class: "tag warn", text: "Video didn't send" }) : null));
          const gs = d.grades.filter(g => g.answer_id === a.id &&
            (g.score !== null && g.score !== undefined || g.comment || g.improvement || Progress.skillsText(g.skills) || Progress.bodyText(g.body)));
          if (d.seesGrades && !gs.length) item.appendChild(el("p", { class: "muted", text: "Not marked yet." }));
          gs.forEach((g, gi) => item.appendChild(el("div", { class: "feedback" },
            el("div", { class: "fb-head" },
              el("span", { text: d.grader ? (d.names[g.grader_id] || "Grader") : (gs.length > 1 ? `Feedback ${gi + 1}` : "Feedback") }),
              g.score !== null && g.score !== undefined ? el("span", { class: "fb-score", text: `${g.score} / ${d.max}` }) : null),
            Progress.skillsText(g.skills) ? el("div", { class: "fb-part" }, el("b", { text: "Skills (out of 5)" }), el("p", { text: Progress.skillsText(g.skills) })) : null,
            Progress.bodyText(g.body) ? el("div", { class: "fb-part" }, el("b", { text: "Body language" }), el("p", { text: Progress.bodyText(g.body) })) : null,
            g.comment ? el("div", { class: "fb-part" }, el("b", { text: "Comment" }), el("p", { text: g.comment })) : null,
            g.improvement ? el("div", { class: "fb-part" }, el("b", { text: "How to improve" }), el("p", { text: g.improvement })) : null)));
        }
        sec.appendChild(item);
      });
      box.appendChild(sec);
    });
  }

  $("btn-print").addEventListener("click", () => window.print());
  load();
})();
