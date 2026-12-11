/* Shared helpers for every page: Supabase connection, who is logged in,
   text sizes, and small DOM helpers. */
(function () {
  "use strict";
  const cfg = window.APP_CONFIG || {};

  const configured =
    typeof cfg.SUPABASE_URL === "string" && /^https:\/\/[^\s]+$/.test(cfg.SUPABASE_URL) &&
    typeof cfg.SUPABASE_ANON_KEY === "string" && cfg.SUPABASE_ANON_KEY.length > 20 &&
    !cfg.SUPABASE_ANON_KEY.startsWith("PASTE");

  /* Where the site talks to Supabase. Some internet providers in India
     (Jio Wi-Fi among them) block *.supabase.co, so the site can go
     through a Cloudflare Worker instead (API_PROXY_URL in config.js,
     code in proxy/cloudflare-worker.js). */
  const proxy = typeof cfg.API_PROXY_URL === "string" ? cfg.API_PROXY_URL.trim().replace(/\/+$/, "") : "";
  const apiUrl = /^https:\/\/[a-z0-9.-]+\.workers\.dev$/i.test(proxy) ? proxy
    : (typeof cfg.SUPABASE_URL === "string" ? cfg.SUPABASE_URL.replace(/\/+$/, "") : "");

  let client = null;
  function sb() {
    if (!configured) throw new Error("Supabase details are missing in config.js");
    if (!client) {
      client = window.supabase.createClient(apiUrl, cfg.SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
      });
    }
    return client;
  }

  /* Who is logged in, and their role ("candidate" / "grader" / null). */
  async function whoAmI() {
    const { data: { session } } = await sb().auth.getSession();
    if (!session) return { session: null, role: null, name: "" };
    const { data, error } = await sb().from("profiles")
      .select("role, display_name").eq("id", session.user.id).maybeSingle();
    if (error) throw error;
    return { session, role: data ? data.role : null, name: data ? data.display_name : "" };
  }

  function homeFor(role) {
    if (role === "candidate") return "assessment.html";
    if (role === "grader") return "grader.html";
    return "index.html";
  }

  /* Use at the top of a page: sends people who shouldn't be here back
     to the login page. Returns {session, role, name} when allowed. */
  async function requireRole(role) {
    if (!configured) { location.replace("index.html"); return null; }
    let me;
    try { me = await whoAmI(); }
    catch (e) { location.replace("index.html?problem=1"); return null; }
    if (!me.session) { location.replace("index.html"); return null; }
    if (me.role !== role) { location.replace(me.role ? homeFor(me.role) : "index.html?norole=1"); return null; }
    return me;
  }

  async function signOut() {
    try { await sb().auth.signOut(); } catch (e) { /* ignore */ }
    location.replace("index.html");
  }

  /* Text size buttons (the A buttons) */
  function setSize(size) {
    document.documentElement.dataset.size = size;
    try { localStorage.setItem("fontSize", size); } catch (e) { /* private mode */ }
    document.querySelectorAll(".sizes button").forEach(b =>
      b.setAttribute("aria-pressed", b.dataset.size === size ? "true" : "false"));
  }
  function setupTextSizes() {
    document.querySelectorAll(".sizes button").forEach(b => b.addEventListener("click", () => setSize(b.dataset.size)));
    const menu = document.querySelector(".size-menu");
    const toggle = document.getElementById("btn-size");
    if (menu && toggle) {
      const setOpen = open => { menu.classList.toggle("open", open); toggle.setAttribute("aria-expanded", open ? "true" : "false"); };
      toggle.addEventListener("click", e => { e.stopPropagation(); setOpen(!menu.classList.contains("open")); });
      document.addEventListener("click", e => { if (!menu.contains(e.target)) setOpen(false); });
      document.addEventListener("keydown", e => { if (e.key === "Escape") setOpen(false); });
    }
    let saved = "medium";
    try { saved = localStorage.getItem("fontSize") || "medium"; } catch (e) { /* ignore */ }
    setSize(saved);
  }

  /* Build an element safely (text is always set as text, never as HTML). */
  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
    }
    return node;
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
  }
  function fmtDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  /* Turn a Supabase/network error into a plain sentence. */
  function friendlyError(err) {
    const msg = (err && (err.message || err.error_description || err.error)) || String(err || "");
    if (/failed to fetch|network|load failed|timeout|offline/i.test(msg) || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      return "Connection problem. Check the internet and try again.";
    }
    if (/invalid login credentials/i.test(msg)) return "Wrong email or password.";
    if (/email not confirmed/i.test(msg)) return "This account isn't confirmed yet. Ask the owner to confirm it in Supabase.";
    if (/jwt|expired|not authenticated|401/i.test(msg)) return "You've been logged out. Please log in again.";
    return msg || "Something went wrong.";
  }

  /* A marked multiple-choice answer: every option, with the one she
     picked and (if showRight) the right one shown. who is "You" or "She". */
  function mcqResult(a, who, showRight = true) {
    const opts = a.options || [];
    const picked = a.chosen_option, right = showRight ? a.correct_option : null;
    const verdict = picked === null || picked === undefined
      ? el("span", { class: "tag warn", text: "No answer: time ran out" })
      : a.is_correct ? el("span", { class: "tag ok", text: "✅ Right" })
      : el("span", { class: "tag bad", text: "❌ Wrong" });
    return el("div", { class: "mcq-result" },
      el("div", { class: "mcq-verdict" }, verdict),
      el("ol", { class: "mcq-list" }, opts.map((o, i) => el("li", {
        class: "mcq-row" + (i === right ? " right" : "") + (i === picked && i !== right ? " wrong" : "") },
        el("span", { class: "letter", "aria-hidden": "true", text: "ABCDEF"[i] }),
        el("span", { class: "opt-text", text: o }),
        i === picked ? el("span", { class: "mark", text: `${who} picked` }) : null,
        i === right ? el("span", { class: "mark ok", text: "Right answer" }) : null))));
  }

  /* replaceChildren that skips empty parts (null would show as "null"). */
  function put(node, ...kids) {
    node.replaceChildren(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false && k !== ""));
  }

  window.App = { put, cfg, configured, apiUrl, sb, whoAmI, homeFor, requireRole, signOut, setupTextSizes, el, fmtTime, fmtDate, friendlyError, mcqResult };
})();
