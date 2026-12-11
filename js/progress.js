/* Progress across rounds: average scores, her own scores and skill
   ratings, worked out from what the page could read. Used by the
   grader page, her feedback page and the report. */
(function () {
  "use strict";
  const el = App.el;
  const SVG = "http://www.w3.org/2000/svg";

  const SKILLS = [
    ["eye_contact", "Eye contact"],
    ["smile", "Smile"],
    ["confidence", "Confidence"],
    ["english", "English"],
    ["content", "Answer content"]
  ];

  const avg = list => list.length ? list.reduce((s, v) => s + v, 0) / list.length : null;
  const round1 = v => v === null ? null : Math.round(v * 10) / 10;
  const num = v => v === null || v === undefined ? null : Number(v);

  /* One row per attempt that has anything in it, oldest first.
     attempts: id, round, started_at.  answers: id, attempt_id, kind,
     submitted_at, self_score, is_correct.  grades: answer_id, score, skills. */
  function compute(attempts, answers, grades) {
    const sorted = attempts.slice().sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
    const seen = {};
    const rows = [];
    sorted.forEach(at => {
      const mine = answers.filter(x => x.attempt_id === at.id && x.submitted_at);
      if (!mine.length) return;
      const video = mine.filter(x => x.kind !== "mcq");
      const mcq = mine.filter(x => x.kind === "mcq");
      const vg = grades.filter(g => video.some(x => x.id === g.answer_id));
      const skills = {};
      SKILLS.forEach(([k]) => {
        skills[k] = round1(avg(vg.map(g => g.skills && g.skills[k]).filter(v => typeof v === "number")));
      });
      const key = at.round || "?";
      seen[key] = (seen[key] || 0) + 1;
      rows.push({
        id: at.id,
        round: at.round,
        label: (at.round ? "R" + at.round : "A" + (rows.length + 1)) + (seen[key] > 1 ? " (" + seen[key] + ")" : ""),
        date: at.started_at,
        graders: round1(avg(vg.map(g => num(g.score)).filter(v => v !== null))),
        self: round1(avg(video.map(x => num(x.self_score)).filter(v => v !== null))),
        skills,
        videos: video.length,
        mcqRight: mcq.filter(x => x.is_correct).length,
        mcqTotal: mcq.length
      });
    });
    return rows;
  }

  function svg(tag, attrs, text) {
    const n = document.createElementNS(SVG, tag);
    Object.entries(attrs || {}).forEach(([k, v]) => n.setAttribute(k, String(v)));
    if (text !== undefined) n.textContent = text;
    return n;
  }

  /* Line chart: graders' average score per round, and her own score. */
  function chart(rows, max, selfLabel = "Her own score") {
    const W = 340, H = 190, L = 30, R = 12, T = 12, B = 30;
    const pts = rows.filter(r => r.graders !== null || r.self !== null);
    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img",
      "aria-label": "Scores round by round. " + pts.map(r =>
        `${r.label}: graders ${r.graders ?? "none"}, ${selfLabel.toLowerCase()} ${r.self ?? "none"}`).join(". ") });
    const x = i => pts.length === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (pts.length - 1);
    const y = v => T + (1 - v / max) * (H - T - B);
    [0, max / 2, max].forEach(v => {
      s.appendChild(svg("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "grid" }));
      s.appendChild(svg("text", { x: L - 6, y: y(v) + 4, class: "axis", "text-anchor": "end" }, String(Math.round(v * 10) / 10)));
    });
    const step = Math.max(1, Math.ceil(pts.length / 8));
    pts.forEach((r, i) => {
      if (i % step === 0 || i === pts.length - 1) {
        s.appendChild(svg("text", { x: x(i), y: H - 10, class: "axis", "text-anchor": "middle" }, r.label));
      }
    });
    [["graders", "line-graders"], ["self", "line-self"]].forEach(([key, cls]) => {
      const p = pts.map((r, i) => r[key] === null ? null : [x(i), y(r[key])]).filter(Boolean);
      if (p.length > 1) s.appendChild(svg("polyline", { points: p.map(q => q.join(",")).join(" "), class: cls }));
      p.forEach(q => s.appendChild(svg("circle", { cx: q[0], cy: q[1], r: 4, class: cls + " dot" })));
    });
    return el("div", { class: "chart-box" }, s,
      el("div", { class: "legend" },
        el("span", { class: "key graders", text: "Graders' average" }),
        el("span", { class: "key self", text: selfLabel })));
  }

  /* Each skill: first rated round against the latest, out of 5. */
  function skillTable(rows) {
    const items = SKILLS.map(([k, name]) => {
      const rated = rows.filter(r => r.skills[k] !== null);
      if (!rated.length) return null;
      const first = rated[0], last = rated[rated.length - 1];
      const diff = rated.length > 1 ? Math.round((last.skills[k] - first.skills[k]) * 10) / 10 : null;
      const bar = el("span", { class: "skill-bar" }, el("span", { class: "skill-fill" }));
      bar.firstChild.style.width = (last.skills[k] / 5 * 100) + "%";
      return el("li", { class: "skill-row" },
        el("span", { class: "skill-name", text: name }),
        bar,
        el("b", { class: "skill-val", text: `${last.skills[k]} / 5` }),
        diff === null ? el("span", { class: "skill-diff", text: "" })
          : el("span", { class: "skill-diff " + (diff > 0 ? "up" : diff < 0 ? "down" : ""),
              text: diff > 0 ? `▲ ${diff}` : diff < 0 ? `▼ ${-diff}` : "same" }));
    }).filter(Boolean);
    if (!items.length) return null;
    return el("div", { class: "skills-box" },
      el("p", { class: "muted small", text: "Skills in the latest rated round, out of 5. The arrow compares it with the first rated round." }),
      el("ul", { class: "skill-list" }, items));
  }

  /* "Eye contact 4 · Smile 5" for one grade. */
  function skillsText(skills) {
    if (!skills) return "";
    return SKILLS.filter(([k]) => typeof skills[k] === "number").map(([k, n]) => `${n} ${skills[k]}`).join(" · ");
  }

  /* The whole progress card, or a short note when there's nothing yet. */
  function card(rows, max, opts = {}) {
    const scored = rows.filter(r => r.graders !== null || r.self !== null);
    const parts = [el("h2", { text: "Progress" })];
    if (!scored.length) {
      parts.push(el("p", { class: "muted", text: opts.empty || "The chart appears once answers have scores." }));
    } else {
      const last = scored[scored.length - 1];
      parts.push(el("div", { class: "meta" },
        el("span", null, "Latest round, graders: ", el("b", { text: last.graders === null ? "–" : `${last.graders} / ${max}` })),
        el("span", null, (opts.selfLabel || "Her own score") + ": ", el("b", { text: last.self === null ? "–" : `${last.self} / ${max}` }))));
      parts.push(chart(scored, max, opts.selfLabel));
      const st = skillTable(rows);
      if (st) parts.push(st);
    }
    if (opts.reportLink) parts.push(el("a", { class: "btn outline", href: "report.html", text: "📄 Open report (save as PDF)" }));
    return el("div", { class: "card progress-card" }, parts);
  }

  window.Progress = { SKILLS, compute, chart, skillTable, skillsText, card };
})();
