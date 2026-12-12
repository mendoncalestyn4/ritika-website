/* Candidate page: practice question, then the real questions one at a
   time from the server, recording from the front camera, and sending
   each video as soon as recording stops. */
(function () {
  "use strict";
  const { el, fmtTime, cfg } = App;
  const $ = id => document.getElementById(id);
  App.setupTextSizes();

  const SCREENS = ["loading", "welcome", "error", "problem", "question", "mcq", "practice-done",
    "review", "uploading", "upload-failed", "finished", "message", "past"];
  function show(name) {
    SCREENS.forEach(s => $("screen-" + s).classList.toggle("hidden", s !== name));
    window.scrollTo(0, 0);
  }
  function loading(text) { $("loading-text").textContent = text || "Loading…"; show("loading"); }

  const DEFAULT_PRACTICE = {
    text: "Practice: Introduce yourself and tell us why you want to be cabin crew.",
    prep_seconds: 10, answer_seconds: 45
  };

  let me = null;
  let settings = {};
  let canStart = true;
  let practice = DEFAULT_PRACTICE;
  let busy = false;           // true while the real assessment is running
  let stream = null;

  /* ---------- keep the page safe while the assessment runs ---------- */
  window.addEventListener("beforeunload", e => { if (busy) { e.preventDefault(); e.returnValue = ""; } });
  $("btn-signout").addEventListener("click", () => {
    if (busy && !confirm("Leave the assessment now? You can carry on later from the next question.")) return;
    busy = false;
    stopCamera();
    App.signOut();
  });

  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && "wakeLock" in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => { wakeLock = null; });
      } else if (!on && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch (e) { /* not supported: fine */ }
  }
  /* ---------- leaving the site while a question is open ----------
     Counts how often and how long she leaves (switches app, minimises,
     locks the phone) while a real question is open. Also kept in this
     phone's storage, so reloading the page doesn't reset it, and sent to
     the server each time she comes back. The graders see it per answer. */
  const away = {
    id: null, count: 0, seconds: 0, since: null,
    key() { return "away_" + this.id; },
    save() { try { localStorage.setItem(this.key(), JSON.stringify({ c: this.count, s: this.seconds, t: this.since })); } catch (e) {} },
    begin(answerId) {
      this.id = answerId; this.count = 0; this.seconds = 0; this.since = null;
      try {
        const saved = JSON.parse(localStorage.getItem(this.key()) || "null");
        if (saved) {
          this.count = saved.c || 0;
          this.seconds = saved.s || 0;
          // She left and the page was closed or reloaded before she came back.
          if (saved.t) this.seconds += Math.max(0, (Date.now() - saved.t) / 1000);
        }
      } catch (e) {}
      this.save();
      if (this.count) this.report();
    },
    left() {
      if (!this.id || this.since) return;
      this.count++;
      this.since = Date.now();
      this.save();
    },
    back() {
      if (!this.id || !this.since) return;
      this.seconds += (Date.now() - this.since) / 1000;
      this.since = null;
      this.save();
      this.report();
    },
    args() { return { p_answer: this.id, p_count: this.count, p_seconds: Math.round(this.seconds * 10) / 10 }; },
    report() { Promise.resolve().then(rpc("note_away", this.args())).catch(() => {}); },  // best effort; sent again at the end
    async end() {
      if (!this.id) return;
      this.back();
      if (this.count) await call(rpc("note_away", this.args()), "Saving…");
      try { localStorage.removeItem(this.key()); } catch (e) {}
      this.id = null;
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") away.left();
    else { away.back(); if (busy) keepAwake(true); }
  });
  window.addEventListener("pagehide", () => away.left());

  /* ---------- talking to the server ---------- */
  class StopError extends Error {}

  function isConnectionError(err) {
    const msg = (err && (err.message || err.details)) || String(err || "");
    const status = err && (err.status || err.statusCode);
    return /failed to fetch|network|load failed|timeout|aborted/i.test(msg) ||
      navigator.onLine === false || (status >= 500 && status < 600);
  }

  function waitForRetry(title, text) {
    return new Promise(resolve => {
      $("problem-title").textContent = title;
      $("problem-text").textContent = text;
      $("btn-problem-home").classList.add("hidden");
      $("btn-problem-retry").onclick = () => resolve();
      show("problem");
    });
  }

  /* Calls the server. Connection problems show a "Try again" screen and
     wait; any other error is thrown. */
  async function call(fn, loadingText) {
    for (;;) {
      try {
        const { data, error } = await fn();
        if (error) throw error;
        return data;
      } catch (e) {
        if (!isConnectionError(e)) throw e;
        await waitForRetry("Connection problem", "Couldn't reach the server. Check the internet (Wi-Fi or mobile data), then tap Try again.");
        loading(loadingText);
      }
    }
  }
  const rpc = (name, args) => () => App.sb().rpc(name, args);

  function stopWith(title, err) {
    busy = false;
    keepAwake(false);
    stopCamera();
    $("message-title").textContent = title;
    $("message-text").textContent = typeof err === "string" ? err : App.friendlyError(err);
    show("message");
  }

  /* ---------- camera ---------- */
  async function getCamera() {
    if (stream && stream.active) return stream;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      throw new Error("This browser can't record video. Please open the page in Chrome (Android) or Safari (iPhone).");
    }
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 1080 }, height: { ideal: 1440 } },
      audio: true
    });
    $("live").srcObject = stream;
    return stream;
  }
  function stopCamera() {
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  }
  function pickMimeType() {
    const types = ["video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
    return types.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || "";
  }
  function cameraErrorText(err) {
    let msg = err && err.message ? err.message : String(err);
    if (err && err.name === "NotAllowedError") msg = "Camera or microphone permission was blocked. Allow them in your browser settings for this site, then tap Try again.";
    if (err && err.name === "NotFoundError") msg = "No camera or microphone was found on this device.";
    if (err && err.name === "NotReadableError") msg = "The camera is being used by another app. Close other apps that use the camera, then tap Try again.";
    if (location.protocol !== "https:" && location.hostname !== "localhost") msg += " (The page must be opened over https:// for the camera to work.)";
    // Links opened inside WhatsApp, Instagram or Facebook often can't use the camera.
    if (/Instagram|FBAN|FBAV|WhatsApp|; wv\)/i.test(navigator.userAgent || "")) {
      msg += " You seem to have opened this link inside another app. Open it in Chrome (Android) or Safari (iPhone) instead: tap ⋮ or the share button, then Open in browser.";
    }
    return msg;
  }

  /* ---------- one question: reading countdown → record → result ---------- */
  let tick = null;
  function runQuestion(q, label, isPractice) {
    return new Promise((resolve, fail) => {
      show("question");
      $("q-tag").textContent = label;
      $("q-tag").classList.toggle("practice", isPractice);
      $("q-text").textContent = q.text;
      $("q-text").classList.remove("hidden");
      $("q-hidden-note").classList.add("hidden");
      $("prep-overlay").classList.remove("hidden");
      $("prep-controls").classList.remove("hidden");
      $("rec-controls").classList.add("hidden");
      $("rec-badge").classList.add("hidden");
      $("q-phase").textContent = "Reading time";
      $("q-phase").className = "tag";

      const answerSeconds = Number(q.answer_seconds) || 60;
      let prepLeft = Number(q.prep_seconds) || 0;
      $("prep-count").textContent = fmtTime(prepLeft);
      clearInterval(tick);

      const startRecording = () => {
        clearInterval(tick);
        $("btn-start-now").onclick = null;
        $("prep-overlay").classList.add("hidden");
        $("prep-controls").classList.add("hidden");
        $("rec-controls").classList.remove("hidden");
        $("rec-badge").classList.remove("hidden");
        $("q-phase").textContent = "● Recording";
        $("q-phase").className = "tag rec";
        // The question goes away once she starts answering (owner's switch).
        if (settings.hide_question_while_answering !== false) {
          $("q-text").classList.add("hidden");
          $("q-hidden-note").classList.remove("hidden");
        }

        const mimeType = pickMimeType();
        // Clearer video, but a long answer gets a lower rate so it still fits in one upload.
        const AUDIO_BITS = 96000;
        const fitBits = Math.floor(40 * 1048576 * 8 / (answerSeconds + 10)) - AUDIO_BITS;
        const videoBits = Math.max(600000, Math.min(cfg.VIDEO_BITS_PER_SECOND || 2000000, fitBits));
        const opts = { videoBitsPerSecond: videoBits, audioBitsPerSecond: AUDIO_BITS };
        if (mimeType) opts.mimeType = mimeType;
        const makeRecorder = () => {
          try { return new MediaRecorder(stream, opts); }
          catch (e) { return new MediaRecorder(stream, mimeType ? { mimeType } : undefined); }
        };
        let rec;
        try {
          if (!stream || !stream.active) throw new Error("camera stopped");
          rec = makeRecorder();
          rec.start(1000);
        } catch (e) {
          // The camera can stop if she switched app during reading time
          // (mostly on iPhone). Turn it back on once and try again.
          stopCamera();
          getCamera().then(() => {
            if (rec && rec.state === "recording") return;
            startRecording();
          }, err => fail(new Error(cameraErrorText(err))));
          return;
        }
        const chunks = [];
        let bytes = 0;
        const MAX_BYTES = 45 * 1048576;  // stay under the 50 MB upload limit
        rec.ondataavailable = e => {
          if (e.data && e.data.size) { chunks.push(e.data); bytes += e.data.size; }
          if (bytes > MAX_BYTES && !stopped) { timedOut = true; stop(); }
        };
        rec.onerror = () => { if (!stopped) stop(); };  // keep what was recorded
        const startedAt = performance.now();
        const stamp = Date.now();
        let stopped = false;
        let timedOut = false;

        const stop = () => {
          if (stopped) return;
          stopped = true;
          clearInterval(tick);
          $("btn-done").onclick = null;
          try { rec.stop(); } catch (e) { rec.onstop && rec.onstop(); }
        };
        rec.onstop = () => {
          const taken = (performance.now() - startedAt) / 1000;
          const blob = new Blob(chunks, { type: rec.mimeType || mimeType || "video/webm" });
          resolve({
            stamp,
            limit: answerSeconds,
            taken: Math.min(taken, answerSeconds),
            timedOut,
            blob,
            url: URL.createObjectURL(blob)
          });
        };
        const update = () => {
          const left = answerSeconds - (performance.now() - startedAt) / 1000;
          $("timer").textContent = fmtTime(left);
          $("bar-fill").style.width = Math.max(0, left / answerSeconds * 100) + "%";
          const low = left <= 10;
          $("timer").classList.toggle("low", low);
          $("bar").classList.toggle("low", low);
          if (left <= 0) { timedOut = true; stop(); }
        };
        update();
        tick = setInterval(update, 250);
        $("btn-done").onclick = stop;
      };

      $("btn-start-now").onclick = startRecording;
      if (prepLeft <= 0) { startRecording(); return; }
      tick = setInterval(() => {
        prepLeft--;
        $("prep-count").textContent = fmtTime(prepLeft);
        if (prepLeft <= 0) startRecording();
      }, 1000);
    });
  }

  function videoType(blob) { return (blob.type || "").includes("mp4") ? "video/mp4" : "video/webm"; }
  function sizeMB(bytes) { return (bytes / 1048576).toFixed(1) + " MB"; }

  /* ---------- sending a video ---------- */
  function uploadOnce(path, blob, type, token, onProgress) {
    return new Promise((resolve, reject) => {
      const base = App.apiUrl;
      const url = base + "/storage/v1/object/answers/" + path.split("/").map(encodeURIComponent).join("/");
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url);
      xhr.setRequestHeader("apikey", cfg.SUPABASE_ANON_KEY);
      xhr.setRequestHeader("Authorization", "Bearer " + token);
      xhr.setRequestHeader("x-upsert", "false");
      xhr.setRequestHeader("Content-Type", type);
      xhr.setRequestHeader("cache-control", "max-age=3600");
      xhr.timeout = 15 * 60 * 1000;
      xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      xhr.onload = () => {
        const body = xhr.responseText || "";
        if (xhr.status >= 200 && xhr.status < 300) return resolve();
        // Already there from an earlier try that did finish: that's fine.
        if (xhr.status === 409 || /duplicate|already exists/i.test(body)) return resolve();
        const err = new Error(body || ("HTTP " + xhr.status));
        err.status = xhr.status;
        err.body = body;
        reject(err);
      };
      xhr.onerror = () => { const e = new Error("Network error while sending"); e.network = true; reject(e); };
      xhr.ontimeout = () => { const e = new Error("Sending took too long"); e.network = true; reject(e); };
      xhr.send(blob);
    });
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // Sending progress, shown on the sending screen and the breather screen.
  function upStatus(text, pct) {
    $("up-text").textContent = text;
    $("rv-status").textContent = text;
    if (pct != null) { $("up-fill").style.width = pct + "%"; $("rv-fill").style.width = pct + "%"; }
  }

  async function uploadWithRetries(path, blob, type) {
    const waits = [0, 2000, 5000, 10000];
    let lastErr = null;
    for (let i = 0; i < waits.length; i++) {
      if (waits[i]) {
        upStatus(`Weak connection. Trying again (${i + 1} of ${waits.length})…`);
        await sleep(waits[i]);
      }
      try {
        let { data: { session } } = await App.sb().auth.getSession();
        if (!session) throw new StopError("You've been logged out. Please log in again.");
        if (session.expires_at && session.expires_at * 1000 - Date.now() < 120000) {
          const r = await App.sb().auth.refreshSession();
          if (r.data && r.data.session) session = r.data.session;
        }
        upStatus(`Sending ${sizeMB(blob.size)}…`, 0);
        await uploadOnce(path, blob, type, session.access_token, p => {
          upStatus(`Sent ${Math.round(p * 100)}% of ${sizeMB(blob.size)}`, Math.round(p * 100));
        });
        upStatus("Saving…", 100);
        return;
      } catch (e) {
        if (e instanceof StopError) throw e;
        lastErr = e;
        if (e.status === 413 || /maximum allowed size|too large|payload/i.test(e.body || "")) {
          throw Object.assign(new Error(`The video is too big to send (${sizeMB(blob.size)}; the limit is 50 MB).`), { final: true });
        }
        if (e.status === 401 || /jwt|token/i.test(e.body || "")) {
          await App.sb().auth.refreshSession().catch(() => {});
          continue;
        }
        if (e.status === 400 || e.status === 403) {
          throw Object.assign(new Error("The server didn't accept the video" + (e.body ? ": " + e.body : ".")), { final: true });
        }
        // network problems and 5xx: wait and try again
      }
    }
    throw lastErr || new Error("Couldn't send the video.");
  }

  function askAfterFailedUpload(message, result, number, ext) {
    return new Promise(resolve => {
      $("upfail-text").textContent = message;
      const save = $("btn-up-save");
      save.href = result.url;
      save.setAttribute("download", `answer-question-${number}.${ext}`);
      $("btn-up-retry").onclick = () => resolve("retry");
      $("btn-up-skip").onclick = () => {
        if (confirm("Carry on without sending this answer? Save the video to your phone first if you haven't.")) resolve("skip");
      };
      show("upload-failed");
    });
  }

  function answerPaths(attemptId, q, result) {
    const type = videoType(result.blob);
    const ext = type === "video/mp4" ? "mp4" : "webm";
    // Each recording gets its own name, so a new take after a reload never
    // gets mixed up with an older upload of the same question.
    return { type, ext, path: `${me.session.user.id}/${attemptId}/${q.answer_id}-${result.stamp}.${ext}` };
  }
  /* ---------- one multiple-choice question: tap an answer, submit ---------- */
  const LETTERS = "ABCDEF";
  function runMcq(q, label) {
    return new Promise(resolve => {
      show("mcq");
      $("mcq-tag").textContent = label;
      $("mcq-text").textContent = q.text;
      const box = $("mcq-options"), btn = $("btn-mcq-submit");
      let choice = null;
      const buttons = (q.options || []).map((opt, i) => el("button", {
        class: "mcq-opt", type: "button", role: "radio", "aria-checked": "false",
        onclick: () => {
          choice = i;
          buttons.forEach((b, j) => { b.classList.toggle("on", j === i); b.setAttribute("aria-checked", String(j === i)); });
          btn.disabled = false;
        } }, el("span", { class: "letter", "aria-hidden": "true", text: LETTERS[i] }), el("span", { class: "opt-text", text: opt })));
      box.replaceChildren(...buttons);
      btn.disabled = true;

      const limit = Number(q.answer_seconds) || 60;
      const startedAt = performance.now();
      let done = false;
      const finish = timedOut => {
        if (done) return;
        done = true;
        clearInterval(tick);
        btn.onclick = null;
        buttons.forEach(b => { b.disabled = true; });
        const taken = Math.min((performance.now() - startedAt) / 1000, limit);
        resolve({ choice, taken, limit, timedOut });
      };
      const update = () => {
        const left = limit - (performance.now() - startedAt) / 1000;
        $("mcq-timer").textContent = fmtTime(left);
        $("mcq-fill").style.width = Math.max(0, left / limit * 100) + "%";
        const low = left <= 10;
        $("mcq-timer").classList.toggle("low", low);
        $("mcq-bar").classList.toggle("low", low);
        if (left <= 0) finish(true);  // time's up: whatever she picked counts
      };
      clearInterval(tick);
      update();
      tick = setInterval(update, 250);
      btn.onclick = () => { if (choice !== null) finish(false); };
    });
  }

  function submitArgs(q, result) {
    return { p_answer: q.answer_id, p_seconds: Math.round(result.taken * 10) / 10, p_timed_out: !!result.timedOut };
  }

  /* First try at sending, started straight away so it runs while she
     watches her answer back. No screens of its own: if it fails, sendAnswer
     below takes over when she taps Next. */
  function sendInBackground(attemptId, q, result) {
    const { type, path } = answerPaths(attemptId, q, result);
    return (async () => {
      if (!result.blob.size) throw Object.assign(new Error("The recording is empty. The camera may have stopped."), { final: true });
      await uploadWithRetries(path, result.blob, type);
      const { error } = await rpc("submit_answer", { ...submitArgs(q, result), p_video_path: path, p_video_type: type })();
      if (error) throw error;
      upStatus("Your answer has been sent ✅", 100);
    })();
  }

  /* Upload one answer, then tell the server it's done. Returns true if the
     video arrived, false if she chose to carry on without it. If firstTry
     is given (the background send), wait for that before trying again. */
  async function sendAnswer(attemptId, q, result, firstTry) {
    const { type, ext, path } = answerPaths(attemptId, q, result);
    const args = submitArgs(q, result);
    for (;;) {
      try {
        if (firstTry) {
          const p = firstTry;
          firstTry = null;
          show("uploading");
          await p;
          return true;
        }
        show("uploading");
        upStatus(`Sending ${sizeMB(result.blob.size)}…`);
        if (!result.blob.size) throw Object.assign(new Error("The recording is empty. The camera may have stopped."), { final: true });
        await uploadWithRetries(path, result.blob, type);
        upStatus("Saving…");
        await call(rpc("submit_answer", { ...args, p_video_path: path, p_video_type: type }), "Saving…");
        return true;
      } catch (e) {
        if (e instanceof StopError) throw e;
        const msg = e.final ? e.message : (e.network || isConnectionError(e))
          ? "The connection is too weak to send the video right now."
          : App.friendlyError(e);
        const choice = await askAfterFailedUpload(msg, result, q.number, ext);
        if (choice === "skip") {
          loading("Saving…");
          await call(rpc("submit_answer", { ...args, p_video_path: null, p_video_type: null }), "Saving…");
          return false;
        }
      }
    }
  }

  /* The break after each question: she can watch her answer back while it
     sends, and ticks when she's ready for the next one. */
  function breather(q, result, sending) {
    return new Promise(resolve => {
      const last = q.number >= q.total;
      $("rv-tag").textContent = `Question ${q.number} of ${q.total} done`;
      $("rv-video").src = result.url;
      App.put($("rv-meta"), 
        el("span", null, "Time taken: ", el("b", { text: fmtTime(result.taken) })),
        el("span", null, "Time limit: ", el("b", { text: fmtTime(result.limit) })),
        el("span", { text: result.timedOut ? "⏱ Ran out of time" : "✅ Finished early" }));
      upStatus("Sending your answer…", 0);
      sending.then(() => {}, () => upStatus("Your answer didn't send yet. You can try again after you tap Next.", 0));
      const selfSaving = selfScorePicker(q);
      $("rv-ready-text").textContent = last ? "I'm ready to finish" : "I'm ready for the next question";
      $("btn-rv-next").textContent = last ? "Finish" : "Next question";
      const box = $("rv-ready"), btn = $("btn-rv-next");
      const tickLabel = box.closest("label");
      box.checked = false;
      btn.disabled = true;
      tickLabel.classList.remove("checked");
      box.onchange = () => { btn.disabled = !box.checked; tickLabel.classList.toggle("checked", box.checked); };
      btn.onclick = async () => {
        if (!box.checked) return;
        btn.onclick = null;
        box.onchange = null;
        // Let her own score finish saving before the round can be finished.
        btn.disabled = true;
        await Promise.race([selfSaving.wait(), new Promise(r => setTimeout(r, 8000))]);
        $("rv-video").pause();
        $("rv-video").removeAttribute("src");
        $("rv-video").load();
        resolve();
      };
      show("review");
    });
  }

  /* On the break screen she can score her own answer (0 to the top score)
     before seeing any marks. Optional; tap the same number again to clear.
     Returns { wait() } that resolves once the last tap has been saved. */
  function selfScorePicker(q) {
    const max = settings.score_max || 10;
    const chips = $("rv-self-chips"), msg = $("rv-self-msg");
    let chosen = null, saving = Promise.resolve();
    const intro = "Score yourself honestly. Later you can compare it with the graders' marks.";
    msg.textContent = intro;
    const sync = () => chips.querySelectorAll(".score-chip").forEach(c => {
      const on = Number(c.dataset.v) === chosen;
      c.classList.toggle("on", on);
      c.setAttribute("aria-pressed", on ? "true" : "false");
    });
    chips.replaceChildren();
    for (let i = 0; i <= max; i++) {
      chips.appendChild(el("button", { type: "button", class: "score-chip", "data-v": String(i), text: String(i),
        "aria-label": `${i} out of ${max}`,
        onclick: () => {
          chosen = chosen === i ? null : i;
          sync();
          const value = chosen;
          msg.textContent = "Saving…";
          saving = saving.then(async () => {
            const { error } = await App.sb().rpc("set_self_score", { p_answer: q.answer_id, p_score: value });
            if (error) throw error;
          }).then(() => {
            if (value === chosen) msg.textContent = value === null ? intro : `Saved: you gave yourself ${value} out of ${max}.`;
          }, e => {
            msg.textContent = "Couldn't save your score: " + App.friendlyError(e);
            saving = Promise.resolve();
          });
        } }));
    }
    sync();
    $("rv-self").classList.toggle("hidden", q.kind === "mcq");
    return { wait: () => saving.catch(() => {}) };
  }

  /* ---------- the flow ---------- */
  let running = false;  // stops a double tap starting things twice
  async function startPractice() {
    if (running) return;
    running = true;
    try { await practiceOnce(); } finally { running = false; }
  }
  async function practiceOnce() {
    $("btn-retry").onclick = startPractice;
    try { await getCamera(); }
    catch (err) { $("error-text").textContent = cameraErrorText(err); show("error"); return; }
    let r;
    try { r = await runQuestion(practice, "Practice question", true); }
    catch (err) { $("error-text").textContent = err.message || String(err); show("error"); return; }
    const old = $("practice-video").src;
    if (old && old.startsWith("blob:")) URL.revokeObjectURL(old);
    $("practice-video").src = r.url;
    App.put($("practice-meta"), 
      el("span", null, "Time taken: ", el("b", { text: fmtTime(r.taken) })),
      el("span", null, "Time limit: ", el("b", { text: fmtTime(r.limit) })),
      el("span", { text: r.timedOut ? "⏱ Ran out of time" : "✅ Finished early" }),
      el("span", null, "Size: ", el("b", { text: sizeMB(r.blob.size) }))
    );
    show("practice-done");
  }

  async function startReal() {
    if (running) return;
    running = true;
    try { await realOnce(); } finally { running = false; }
  }
  async function realOnce() {
    // Ask for the camera first, unless what's left of this round is all multiple choice.
    if (!(lastStatus && lastStatus.round && lastStatus.videos === 0)) {
      try { await getCamera(); }
      catch (err) {
        $("error-text").textContent = cameraErrorText(err);
        $("btn-retry").onclick = startReal;
        show("error");
        return;
      }
    }
    loading("Starting the assessment…");
    let missing = 0;
    try {
      const attempt = await call(rpc("start_attempt"), "Starting the assessment…");
      busy = true;
      keepAwake(true);
      $("finish-title").textContent = attempt.round ? `Round ${attempt.round} done! 🎉` : "All done! 🎉";
      for (;;) {
        loading("Getting the next question…");
        const q = await call(rpc("next_question", { p_attempt: attempt.attempt_id }), "Getting the next question…");
        if (!q) break;
        const label = `Question ${q.number} of ${q.total}`;
        if (q.kind === "mcq") {
          away.begin(q.answer_id);
          const r = await runMcq(q, label);
          await away.end();
          loading("Saving your answer…");
          await call(rpc("submit_mcq", { p_answer: q.answer_id, p_choice: r.choice,
            p_seconds: Math.round(r.taken * 10) / 10, p_timed_out: !!r.timedOut }), "Saving your answer…");
          continue;
        }
        if (!stream || !stream.active) {
          try { await getCamera(); } catch (err) { throw new Error(cameraErrorText(err)); }
        }
        away.begin(q.answer_id);
        const result = await runQuestion(q, label, false);
        await away.end();
        let firstTry = null;
        if (settings.breather_after_each !== false) {
          firstTry = sendInBackground(attempt.attempt_id, q, result);
          firstTry.catch(() => {});  // handled in sendAnswer
          await breather(q, result, firstTry);
        }
        const arrived = await sendAnswer(attempt.attempt_id, q, result, firstTry);
        if (!arrived) missing++;
        URL.revokeObjectURL(result.url);
      }
      loading("Finishing…");
      const fin = await call(rpc("finish_attempt", { p_attempt: attempt.attempt_id }), "Finishing…");
      if (fin && fin.missing_videos > missing) missing = fin.missing_videos;
    } catch (e) {
      stopWith("The assessment can't continue", e);
      return;
    }
    busy = false;
    keepAwake(false);
    stopCamera();
    $("finish-warn").textContent = missing
      ? `${missing} video${missing > 1 ? "s" : ""} didn't send. If you saved ${missing > 1 ? "them" : "it"} to your phone, you can send ${missing > 1 ? "them" : "it"} to the graders another way.`
      : "";
    $("finish-warn").classList.toggle("hidden", !missing);
    $("btn-finish-past").classList.toggle("hidden", !(settings.candidate_can_rewatch || settings.candidate_sees_grades));
    show("finished");
  }

  /* ---------- past answers (only if the owner switched it on) ---------- */
  async function showPast() {
    loading("Loading your answers…");
    const list = $("past-list");
    list.replaceChildren();
    try {
      const attempts = await call(() => App.sb().from("attempts").select("id, round, started_at, finished_at").order("started_at", { ascending: false }));
      const answers = attempts.length ? await call(() => App.sb().from("answers")
        .select("id, attempt_id, number, question_text, seconds_taken, answer_seconds, timed_out, video_path, upload_failed, submitted_at, kind, options, chosen_option, correct_option, is_correct, self_score")
        .in("attempt_id", attempts.map(a => a.id)).order("number")) : [];
      let grades = [];
      if (settings.candidate_sees_grades && answers.length) {
        grades = await call(() => Progress.loadGrades(c => App.sb().from("grades").select("answer_id, score, comment, improvement, skills" + c).in("answer_id", answers.map(a => a.id))));
      }
      const urls = {};
      const paths = settings.candidate_can_rewatch ? answers.filter(a => a.video_path).map(a => a.video_path) : [];
      if (paths.length) {
        const signed = await call(() => App.sb().storage.from("answers").createSignedUrls(paths, cfg.SIGNED_URL_SECONDS || 900));
        (signed || []).forEach(s => { if (s.signedUrl) urls[s.path] = s.signedUrl; });
      }
      if (!attempts.length) list.appendChild(el("p", { class: "muted", text: "No answers yet." }));
      if (attempts.length && settings.candidate_sees_grades) {
        list.appendChild(Progress.card(Progress.compute(attempts, answers, grades), settings.score_max || 10,
          { reportLink: true, selfLabel: "Your own score", empty: "Your chart appears once your answers have scores." }));
      }
      attempts.forEach((a, i) => {
        list.appendChild(el("h2", { class: "past-head", text: `${a.round ? "Round " + a.round : "Attempt " + (attempts.length - i)} · ${App.fmtDate(a.started_at)}` }));
        answers.filter(x => x.attempt_id === a.id && x.submitted_at).forEach(x => {
          const box = el("div", { class: "result" },
            el("span", { class: "tag", text: `Question ${x.number}` }),
            el("div", { class: "question", text: x.question_text }));
          if (x.kind === "mcq") {
            // With retakes on she could get the same round again, so the
            // right option isn't shown, only whether she got it right.
            box.appendChild(App.mcqResult(x, "You", !settings.allow_retakes));
          } else if (settings.candidate_can_rewatch) {
            box.appendChild(urls[x.video_path]
              ? el("video", { class: "player", controls: true, playsinline: true, preload: "metadata", src: urls[x.video_path] })
              : el("div", { class: "novideo", text: x.upload_failed ? "This video didn't send." : "Video not available." }));
          }
          box.appendChild(el("div", { class: "meta" },
            el("span", null, "Time taken: ", el("b", { text: fmtTime(x.seconds_taken) })),
            el("span", null, "Time limit: ", el("b", { text: fmtTime(x.answer_seconds) })),
            x.kind !== "mcq" && x.self_score !== null && x.self_score !== undefined
              ? el("span", null, "Your own score: ", el("b", { text: `${x.self_score} / ${settings.score_max || 10}` })) : null));
          if (settings.candidate_sees_grades) {
            const mine = grades.filter(g => g.answer_id === x.id &&
              (g.score !== null && g.score !== undefined || g.comment || g.improvement || Progress.skillsText(g.skills) || Progress.bodyText(g.body)));
            if (!mine.length) box.appendChild(el("div", { class: "feedback waiting", text: "Not reviewed yet." }));
            mine.forEach((g, gi) => box.appendChild(el("div", { class: "feedback" },
              el("div", { class: "fb-head" },
                el("span", { text: mine.length > 1 ? `Feedback ${gi + 1}` : "Feedback" }),
                g.score !== null && g.score !== undefined
                  ? el("span", { class: "fb-score", text: `${g.score} / ${settings.score_max || 10}` }) : null),
              Progress.skillsText(g.skills) ? el("div", { class: "fb-part" }, el("b", { text: "Skills (out of 5)" }), el("p", { text: Progress.skillsText(g.skills) })) : null,
              Progress.bodyText(g.body) ? el("div", { class: "fb-part" }, el("b", { text: "Body language" }), el("p", { text: Progress.bodyText(g.body) })) : null,
              g.comment ? el("div", { class: "fb-part" }, el("b", { text: "Comment" }), el("p", { text: g.comment })) : null,
              g.improvement ? el("div", { class: "fb-part" }, el("b", { text: "How to improve" }), el("p", { text: g.improvement })) : null)));
          }
          list.appendChild(box);
        });
      });
      show("past");
    } catch (e) {
      stopWith("Couldn't load your answers", e);
    }
  }

  /* ---------- buttons ---------- */
  $("btn-start").onclick = startPractice;
  $("btn-retry").onclick = startPractice;  // changed to startReal if the camera fails there
  $("btn-practice-again").onclick = startPractice;
  $("btn-real").onclick = startReal;
  $("btn-skip-practice").onclick = startReal;
  $("btn-past").onclick = showPast;
  $("btn-finish-past").onclick = showPast;
  async function backToStart() {
    loading();
    try { await showStatus(); } catch (e) { if (e instanceof StopError) return; }
    await showFocus();
    show("welcome");
  }
  $("btn-past-back").onclick = backToStart;
  $("btn-finish-home").onclick = backToStart;
  $("btn-message-home").onclick = () => { location.reload(); };

  /* ---------- start ---------- */
  /* What the welcome screen says: carry on, the next round is ready, or
     nothing new yet. */
  let lastStatus = null;
  async function showStatus() {
    const st = await call(rpc("my_status"));
    lastStatus = st;
    const note = $("round-note"), resume = $("resume-note");
    note.classList.add("hidden");
    resume.classList.add("hidden");
    $("btn-skip-practice").classList.add("hidden");
    $("btn-real").classList.remove("hidden");
    canStart = true;
    const qs = n => `${n} question${n === 1 ? "" : "s"}`;
    if (st.unfinished) {
      note.textContent = `Round ${st.round}: ${st.answered} of ${qs(st.questions)} done`;
      resume.textContent = "You started this round before. You can practise first, or carry on from the next question.";
      resume.classList.remove("hidden");
      $("btn-skip-practice").classList.remove("hidden");
    } else if (st.round) {
      note.textContent = st.rounds_done
        ? `Round ${st.round} is ready: ${qs(st.questions)}`
        : `Your assessment is ready: ${qs(st.questions)}`;
    } else if (!st.any_questions) {
      canStart = false;
      resume.textContent = "There are no questions yet. You can still use the practice question.";
      resume.classList.remove("hidden");
    } else if (st.retakes) {
      note.textContent = "You've done every round so far.";
      resume.textContent = "New questions will appear here once they're added. If you start now, you'll redo the latest round.";
      resume.classList.remove("hidden");
    } else {
      canStart = false;
      note.textContent = "You've done every round so far 🎉";
      resume.textContent = "New questions will appear here once they're added. You can still use the practice question.";
      resume.classList.remove("hidden");
    }
    note.classList.toggle("hidden", !note.textContent);
    $("btn-real").classList.toggle("hidden", !canStart);
  }

  /* "Focus for your next round" on the welcome screen, from the
     grader's skill ratings and body language ticks. Quietly skipped
     if anything goes wrong or she can't see grades. */
  async function showFocus() {
    const box = $("focus-note");
    box.classList.add("hidden");
    if (!settings.candidate_sees_grades) return;
    try {
      const sb = App.sb();
      const at = await sb.from("attempts").select("id, round, started_at");
      if (at.error || !at.data || !at.data.length) return;
      const an = await sb.from("answers").select("id, attempt_id, kind, submitted_at, self_score, is_correct").in("attempt_id", at.data.map(a => a.id));
      if (an.error || !an.data || !an.data.length) return;
      const gr = await Progress.loadGrades(c => sb.from("grades").select("answer_id, score, skills" + c).in("answer_id", an.data.map(a => a.id)));
      if (gr.error) return;
      const f = Progress.focusBox(Progress.compute(at.data, an.data, gr.data || []));
      if (!f) return;
      box.replaceChildren(f);
      box.classList.remove("hidden");
    } catch (e) { /* not important enough to stop her */ }
  }

  async function init() {
    me = await App.requireRole("candidate");
    if (!me) return;
    $("welcome-title").textContent = me.name ? `Welcome, ${me.name} 👋` : "Welcome 👋";
    try {
      const s = await call(() => App.sb().from("settings").select("*").eq("id", 1).maybeSingle());
      settings = s || {};
      const p = await call(rpc("practice_question"));
      if (p && p.text) practice = p;
      await showStatus();
      await showFocus();
      $("btn-past").classList.toggle("hidden", !(settings.candidate_can_rewatch || settings.candidate_sees_grades));
    } catch (e) {
      stopWith("Couldn't load the assessment", e);
      return;
    }
    show("welcome");
  }
  init();
})();
