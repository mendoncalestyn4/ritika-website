(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  App.setupTextSizes();

  /* Two choices on the login page. They only change the wording: where
     someone ends up is always decided by the role on their account. */
  const PICK = {
    candidate: ["Log in to your assessment", "Use the email and password you were given."],
    grader: ["Log in to grade", "Watch her answers, give scores and add new questions."]
  };
  function pick(who) {
    if (!PICK[who]) who = "candidate";
    ["candidate", "grader"].forEach(w => {
      $("pick-" + w).classList.toggle("active", w === who);
      $("pick-" + w).setAttribute("aria-pressed", w === who ? "true" : "false");
    });
    $("login-title").textContent = PICK[who][0];
    $("login-sub").textContent = PICK[who][1];
    try { localStorage.setItem("loginPick", who); } catch (e) { /* ignore */ }
  }
  $("pick-candidate").addEventListener("click", () => pick("candidate"));
  $("pick-grader").addEventListener("click", () => pick("grader"));
  try { pick(localStorage.getItem("loginPick") || "candidate"); } catch (e) { pick("candidate"); }

  function show(name) {
    ["loading", "setup", "login"].forEach(s => $("screen-" + s).classList.toggle("hidden", s !== name));
  }
  function showError(msg) {
    $("login-error").textContent = msg;
    $("login-error").classList.toggle("hidden", !msg);
  }
  function notice(msg) {
    $("login-notice").textContent = msg;
    $("login-notice").classList.toggle("hidden", !msg);
  }

  async function goHome() {
    const me = await App.whoAmI();
    if (!me.session) return false;
    if (!me.role) {
      await App.sb().auth.signOut();
      notice("This account doesn't have a role yet. Ask the owner to set it up (SETUP.md, step 5).");
      return false;
    }
    location.replace(App.homeFor(me.role));
    return true;
  }

  async function start() {
    if (!App.configured) { show("setup"); return; }
    const params = new URLSearchParams(location.search);
    if (params.has("norole")) notice("This account doesn't have a role yet. Ask the owner to set it up (SETUP.md, step 5).");
    if (params.has("problem")) notice("Couldn't reach the server. Check the internet and log in again.");
    try {
      if (await goHome()) return;
    } catch (e) {
      notice(App.friendlyError(e));
    }
    show("login");
    $("email").focus();
  }

  $("login-form").addEventListener("submit", async ev => {
    ev.preventDefault();
    showError("");
    const email = $("email").value.trim();
    const password = $("password").value;
    if (!email || !password) { showError("Please type your email and password."); return; }
    const btn = $("btn-login");
    btn.disabled = true;
    btn.textContent = "Logging in…";
    try {
      const { error } = await App.sb().auth.signInWithPassword({ email, password });
      if (error) throw error;
      $("password").value = "";
      if (!(await goHome())) { btn.disabled = false; btn.textContent = "Log in"; }
    } catch (e) {
      showError(App.friendlyError(e));
      btn.disabled = false;
      btn.textContent = "Log in";
    }
  });

  start();
})();
