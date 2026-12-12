"""TEST ONLY: clicks through the whole site in a real browser engine
(WebKit, the engine Safari uses) at an iPhone-sized screen (390 x 844),
using the fake Supabase, and saves screenshots.

Run (needs Xvfb, python3-gi, gir1.2-webkit2-4.1, python3-gi-cairo):
  python3 tests/browser/serve.py 8801 mock &  python3 tests/browser/serve.py 8802 plain &
  GDK_SCALE=2 xvfb-run -a python3 tests/browser/phone_test.py OUTPUT_DIR
"""
import gi, json, os, sys, time
gi.require_version("Gtk", "3.0"); gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, WebKit2, GLib

OUT = sys.argv[1] if len(sys.argv) > 1 else "shots"
os.makedirs(OUT, exist_ok=True)
MOCK, PLAIN = "http://127.0.0.1:8801/", "http://127.0.0.1:8802/"
W, H = 390, 844

ctx = WebKit2.WebContext.new_ephemeral()
view = WebKit2.WebView.new_with_context(ctx)
s = view.get_settings()
s.set_property("enable-developer-extras", True)
s.set_user_agent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1")
dialogs = []
def on_dialog(v, d):
    dialogs.append(d.get_message())
    if d.get_dialog_type() == WebKit2.ScriptDialogType.CONFIRM:
        d.confirm_set_confirmed(True)
    elif d.get_dialog_type() == WebKit2.ScriptDialogType.BEFORE_UNLOAD_CONFIRM:
        dialogs.append("leave-page warning")
        d.confirm_set_confirmed(True)
    return True
view.connect("script-dialog", on_dialog)
view.connect("permission-request", lambda v, r: (r.allow(), True)[1])
win = Gtk.OffscreenWindow(); win.set_default_size(W, H); win.add(view); win.show_all()

results = []
def pump(sec):
    end = time.time() + sec
    while time.time() < end:
        Gtk.main_iteration_do(False)
        time.sleep(0.01)

def js(code):
    box = {}
    def done(v, res):
        try:
            val = v.evaluate_javascript_finish(res)
            box["v"] = val.to_json(0) if val is not None else "null"
        except Exception as e:
            box["v"] = json.dumps({"__error": str(e)})
    view.evaluate_javascript("(() => {" + code + "})()", -1, None, None, None, done)
    t = time.time()
    while "v" not in box and time.time() - t < 10:
        Gtk.main_iteration_do(False); time.sleep(0.005)
    try:
        return json.loads(box.get("v", "null") or "null")
    except Exception:
        return box.get("v")

def go(url, wait=1.5):
    view.load_uri(url); pump(wait)

def screen():
    return js("const s=[...document.querySelectorAll('main > section')].find(x=>!x.classList.contains('hidden')); return s ? s.id : null")

def check(name, cond, detail=""):
    if not cond and not detail:
        detail = "screen=" + str(screen())
        if detail == "screen=screen-loading":
            detail += " / " + str(js("const e=document.getElementById('loading-text'); return e ? e.textContent : ''"))
    results.append((bool(cond), name, detail))
    print(("PASS " if cond else "FAIL ") + name + (" (" + str(detail) + ")" if detail and not cond else ""), flush=True)

def wait_for(code, timeout=30):
    t = time.time()
    while time.time() - t < timeout:
        if js("return !!(" + code + ")"):
            return True
        pump(0.2)
    return False

BAD_WORDS = []
def shot(name, full=True):
    bad = js("const t = document.body.innerText; const m = t.match(/\\b(null|undefined|NaN|\\[object Object\\])\\b/); return m ? m[0] + ' near: ' + t.slice(Math.max(0, m.index - 40), m.index + 20).replace(/\\s+/g, ' ') : ''")
    if bad: BAD_WORDS.append(name + ": " + bad)
    box = {}
    def done(v, res):
        box["s"] = v.get_snapshot_finish(res)
    view.get_snapshot(WebKit2.SnapshotRegion.FULL_DOCUMENT if full else WebKit2.SnapshotRegion.VISIBLE,
                      WebKit2.SnapshotOptions.NONE, None, done)
    t = time.time()
    while "s" not in box and time.time() - t < 10:
        Gtk.main_iteration_do(False); time.sleep(0.005)
    path = os.path.join(OUT, name + ".png")
    box["s"].write_to_png(path)

def click(sel):
    return js(f"const e=document.querySelector({json.dumps(sel)}); if(!e) return false; e.click(); return true")

def fill(sel, val):
    js(f"const e=document.querySelector({json.dumps(sel)}); e.value={json.dumps(val)}; e.dispatchEvent(new Event('input'));")

def ensure_fake_camera():
    # This test browser sometimes keeps its own (cameraless, never-answering)
    # camera on a page; reload until the test's fake camera is in place.
    for _ in range(5):
        if js("return String(navigator.mediaDevices && navigator.mediaDevices.getUserMedia).includes('fakeStream')"):
            return True
        view.reload(); pump(2)
        wait_for("document.querySelector('main > section:not(.hidden)') && !document.getElementById('screen-loading').classList.contains('hidden') === false", 10)
    return False

def errors():
    return js("return window.__errors || []") or []

def no_overflow():
    return js("return document.documentElement.scrollWidth <= window.innerWidth + 1")


def visible(sec_id):
    return f"!document.getElementById('{sec_id}').classList.contains('hidden')"

def visible_now(el_id):
    return js(f"const e=document.getElementById('{el_id}'); return !!e && !e.classList.contains('hidden') && e.offsetParent !== null")

def txt(sel):
    return js(f"const e=document.querySelector({json.dumps(sel)}); return e ? e.textContent : ''") or ""

def set_hidden(hidden):
    state = "hidden" if hidden else "visible"
    js(f"Object.defineProperty(document,'visibilityState',{{configurable:true,get:()=>'{state}'}}); Object.defineProperty(document,'hidden',{{configurable:true,get:()=>{'true' if hidden else 'false'}}}); document.dispatchEvent(new Event('visibilitychange'));")

def login(email):
    click("#btn-signout")
    wait_for("document.getElementById('email') && " + visible("screen-login"), 10)
    pump(0.5)
    fill("#email", email); fill("#password", "pass1234"); click("#btn-login")
    if not wait_for("!location.pathname.endsWith('index.html') && location.pathname !== '/'", 10):
        print("  login stuck:", view.get_uri(), txt("#login-error"), txt("#login-notice"), screen(), flush=True)

def answer_and_next(expect_sent=True, record=1.0):
    """Record, then on the break screen tick and tap Next."""
    click("#btn-start-now"); pump(record); click("#btn-done")
    ok = wait_for(visible("screen-review"), 8)
    if expect_sent:
        wait_for("/sent ✅/.test(document.getElementById('rv-status').textContent)", 15)
    js("const b=document.getElementById('rv-ready'); b.checked=true; b.dispatchEvent(new Event('change'));")
    click("#btn-rv-next")
    return ok

def dbget():
    return js("return window.__mock.db()")

# ---------------------------------------------------------------
# 1. Not set up yet (placeholders in config.js)
go(PLAIN + "index.html", 3)
check("plain site: shows 'Almost ready' when config.js is not filled in", screen() == "screen-setup", screen())
shot("01-not-set-up")
go(PLAIN + "assessment.html")
check("plain site: assessment page sends you back to the start", "index.html" in view.get_uri(), view.get_uri())

# ---------------------------------------------------------------
# 2. Login
go(MOCK + "index.html")
js("window.__mock.reset()"); go(MOCK + "index.html")
js("window.__mock.set(d => { d.settings.allow_retakes = false; })")
check("login page shows", screen() == "screen-login", screen())
check("login page fits the phone width", no_overflow())
shot("02-login")
click("#pick-grader"); pump(0.2)
check("login: 'I'm grading' changes the heading", txt("#login-title") == "Log in to grade")
shot("02b-login-grader")
click("#pick-candidate"); pump(0.2)
check("login: back to the candidate heading", txt("#login-title") == "Log in to your assessment")
fill("#email", "ritika@test.com"); fill("#password", "wrong")
click("#btn-login"); pump(1)
check("wrong password shows a message", txt("#login-error") == "Wrong email or password.")
fill("#email", "norole@test.com"); fill("#password", "pass1234"); click("#btn-login"); pump(1.5)
check("account without a role is refused", "role yet" in txt("#login-notice"))
fill("#email", "ritika@test.com"); fill("#password", "pass1234"); click("#btn-login")
check("candidate goes to the assessment page", wait_for("location.pathname.endsWith('assessment.html') && " + visible("screen-welcome"), 10), view.get_uri())
go(MOCK + "assessment.html", 2)  # fresh load: this test browser keeps its real (cameraless) camera after a redirect
wait_for(visible("screen-welcome"), 10)
check("welcome uses her name", "Ritika" in txt("#welcome-title"))
check("welcome says round 1 is ready with 2 questions", txt("#round-note") == "Your assessment is ready: 2 questions", txt("#round-note"))
check("welcome explains no pause / no re-record and the break", "no re-recording" in txt("#screen-welcome") and "break" in txt("#screen-welcome"))
check("welcome fits the width", no_overflow())
shot("03-candidate-welcome")
go(MOCK + "grader.html", 2)
check("candidate can't open the grader page", view.get_uri().endswith("assessment.html"), view.get_uri())
go(MOCK + "assessment.html", 2)
wait_for(visible("screen-welcome"), 10)
click("#btn-size"); pump(0.3)
check("Aa opens the text size menu", js("return document.querySelector('.size-menu').classList.contains('open')"))
shot("03b-text-size-menu", full=False)
click(".sizes .a4"); pump(0.3)
check("extra large text works and still fits", js("return getComputedStyle(document.documentElement).fontSize") == "24px" and no_overflow())
js("document.body.click()"); pump(0.2)
check("tapping elsewhere closes the size menu", not js("return document.querySelector('.size-menu').classList.contains('open')"))
shot("03c-extra-large-text", full=False)
click(".sizes .a2"); pump(0.3)



# ---------------------------------------------------------------
# 3. Practice
ensure_fake_camera()
click("#btn-start")
check("practice question shows", wait_for(visible("screen-question"), 5))
pump(1.2)
check("reading countdown shows minutes:seconds and runs", txt("#prep-count") in ("0:04", "0:03"), txt("#prep-count"))
check("question visible while reading", js("return !document.getElementById('q-text').classList.contains('hidden')"))
shot("04-practice-reading", full=False)
click("#btn-start-now"); pump(2.2)
check("recording started (REC badge + timer)", js("return !document.getElementById('rec-badge').classList.contains('hidden')"))
check("question disappears once recording starts", js("return document.getElementById('q-text').classList.contains('hidden') && !document.getElementById('q-hidden-note').classList.contains('hidden')"))
check("no pause or re-record button while recording", js("return [...document.querySelectorAll('#rec-controls button')].map(b=>b.id).join()") == "btn-done")
shot("05-practice-recording", full=False)
click("#btn-done")
check("practice finished screen", wait_for(visible("screen-practice-done"), 5))
shot("06-practice-finished")

# ---------------------------------------------------------------
# 4. Round 1. Q1: she leaves the site for ~2 s while reading. Q2: weak connection.
js("window.__mock.set(d => { d.uploadMs = 2500; d.failRpc = 1; })")
click("#btn-real")
check("connection drop: shows 'Try again' instead of breaking", wait_for(visible("screen-problem"), 8), screen())
shot("06b-connection-problem")
click("#btn-problem-retry")
check("question 1 of 2 shows", wait_for("document.getElementById('q-tag').textContent === 'Question 1 of 2' && " + visible("screen-question"), 8))
check("question text came from the server", "customer service" in txt("#q-text"))
shot("07-question-1-reading", full=False)
set_hidden(True); pump(2.0); set_hidden(False); pump(0.5)
click("#btn-start-now"); pump(2.0)
check("question hidden during the real answer", js("return document.getElementById('q-text').classList.contains('hidden')"))
shot("08-question-1-recording", full=False)
click("#btn-done")
check("break screen shows after the answer", wait_for(visible("screen-review"), 6))
check("break screen plays back her answer", (js("return document.getElementById('rv-video').getAttribute('src')") or "").startswith("blob:"))
check("Next is locked until she ticks", js("return document.getElementById('btn-rv-next').disabled"))
check("video sends in the background while she watches", wait_for("parseFloat(document.getElementById('rv-fill').style.width) > 0 && /Sent \\d+%/.test(document.getElementById('rv-status').textContent)", 5), txt("#rv-status"))
shot("09-break-screen-sending")
check("break screen says when it's sent", wait_for("/sent ✅/.test(document.getElementById('rv-status').textContent)", 15), txt("#rv-status"))
pump(2)
check("she can stay on the break as long as she likes", js("return " + visible("screen-review")))
check("break screen asks her to score herself, 0 to 10", js("return document.querySelectorAll('#rv-self-chips .score-chip').length") == 11 and visible_now("rv-self"))
js("document.querySelector('#rv-self-chips .score-chip[data-v=\"5\"]').click()"); pump(0.3)
js("document.querySelector('#rv-self-chips .score-chip[data-v=\"7\"]').click()")
check("her own score saves", wait_for("/gave yourself 7 out of 10/.test(document.getElementById('rv-self-msg').textContent)", 5), txt("#rv-self-msg"))
check("only the last pick is kept", [a.get("self_score") for a in dbget()["answers"] if a.get("self_score") is not None] == [7], [a.get("self_score") for a in dbget()["answers"]])
shot("40-break-screen-own-score")
js("const b=document.getElementById('rv-ready'); b.checked=true; b.dispatchEvent(new Event('change'));")
check("ticking unlocks Next", not js("return document.getElementById('btn-rv-next').disabled"))
shot("10-break-screen-ready")
click("#btn-rv-next")
check("question 2 of 2 shows after she taps Next", wait_for("document.getElementById('q-tag').textContent === 'Question 2 of 2' && " + visible("screen-question"), 8))
js("window.__mock.set(d => { d.failUploads = 99; d.uploadMs = 400; })")
click("#btn-start-now"); pump(1.2); click("#btn-done")
wait_for(visible("screen-review"), 6)
check("last question: button says Finish", txt("#btn-rv-next") == "Finish")
check("next break screen starts with no score picked", js("return document.querySelectorAll('#rv-self-chips .score-chip.on').length") == 0)
check("weak connection: it retries on its own during the break", wait_for("/Trying again/.test(document.getElementById('rv-status').textContent)", 10))
check("break screen says it didn't send yet", wait_for("/didn't send yet/.test(document.getElementById('rv-status').textContent)", 40), txt("#rv-status"))
shot("11-break-screen-not-sent")
js("const b=document.getElementById('rv-ready'); b.checked=true; b.dispatchEvent(new Event('change'));"); click("#btn-rv-next")
check("after Finish it offers choices for the unsent video", wait_for(visible("screen-upload-failed"), 10))
check("save-to-phone link is ready", (js("return document.getElementById('btn-up-save').getAttribute('href')") or "").startswith("blob:"))
shot("12-upload-failed-choices")
js("window.__mock.set(d => { d.failUploads = 0; })")
click("#btn-up-retry")
check("'Try sending again' works and the round finishes", wait_for(visible("screen-finished"), 15))
check("finished title names the round", txt("#finish-title").startswith("Round 1 done"), txt("#finish-title"))
check("no 'missing video' warning when all arrived", js("return document.getElementById('finish-warn').classList.contains('hidden')"))
check("she's offered her answers and feedback", js("return !document.getElementById('btn-finish-past').classList.contains('hidden')"))
shot("13-round-done")
db = dbget()
att = db["attempts"][-1]
ans = sorted([a for a in db["answers"] if a["attempt_id"] == att["id"]], key=lambda a: a["number"])
check("attempt is round 1 and finished", att["round"] == 1 and bool(att["finished_at"]))
check("both answers saved with their videos", all(a["submitted_at"] and a["video_path"] for a in ans))
check("videos saved in her own folder", all(a["video_path"].startswith(att["candidate_id"] + "/" + att["id"] + "/") for a in ans))
check("leaving the site was recorded on answer 1", ans[0]["away_count"] == 1 and 1.5 <= ans[0]["away_seconds"] <= 4, (ans[0]["away_count"], ans[0]["away_seconds"]))
check("nothing recorded on answer 2", ans[1]["away_count"] == 0)
click("#btn-finish-home")
check("back to start: says every round is done", wait_for(visible("screen-welcome"), 5) and "every round" in txt("#round-note"), txt("#round-note"))
check("no start button when there's nothing new", js("return document.getElementById('btn-real').classList.contains('hidden')"))
shot("14-welcome-nothing-new")
cand_errors = errors()

# ---------------------------------------------------------------
# 5. Grader reviews round 1 and adds round 2
login("lestyn@test.com")
check("grader goes to the grader page", wait_for("location.pathname.endsWith('grader.html') && " + visible("screen-list"), 10), view.get_uri())
check("attempt shows its round and how many to review", "Round 1" in txt("#attempt-list") and "2 to review" in txt("#attempt-list"), txt("#attempt-list"))
check("list flags that she left the site", "Left the site on 1 answer" in txt("#attempt-list"))
check("grader page fits the phone width", no_overflow())
shot("15-grader-list")
# Change a password (grader only)
check("candidate page has no password button", "btn-password" not in open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "assessment.html")).read())
click("#btn-password")
check("password box opens with the accounts", wait_for("document.getElementById('pw-dialog').open && document.querySelectorAll('#pw-who option').length === 3", 5), txt("#pw-who"))
check("own account listed first as (you)", js("return document.querySelector('#pw-who option').textContent") == "Lestyn (you)", txt("#pw-who"))
check("password box fits the phone width", no_overflow())
shot("15b-password-box")
js("const w = document.getElementById('pw-who'); w.value = 'ritika@test.com'; w.dispatchEvent(new Event('change'));")
fill("#pw-new", "short"); fill("#pw-new2", "short"); fill("#pw-mine", "pass1234")
click("#pw-save"); pump(0.3)
check("short new password refused", "at least 8" in txt("#pw-error"), txt("#pw-error"))
fill("#pw-new", "newpass99"); fill("#pw-new2", "newpass98")
click("#pw-save"); pump(0.3)
check("mismatched passwords refused", "don't match" in txt("#pw-error"), txt("#pw-error"))
fill("#pw-new2", "newpass99"); fill("#pw-mine", "wrong-one")
click("#pw-save")
check("wrong own password refused", wait_for("document.getElementById('pw-error').textContent.includes('current password is wrong')", 5), txt("#pw-error"))
fill("#pw-new", "newpass99"); fill("#pw-new2", "newpass99"); fill("#pw-mine", "pass1234")
click("#pw-save")
check("her password changed", wait_for("document.getElementById('pw-ok').textContent.includes(\"Ritika's password is changed\")", 5), txt("#pw-ok") + txt("#pw-error"))
check("mock db has her new password", js("return __mock.db().users.find(u => u.email === 'ritika@test.com').password") == "newpass99")
check("password fields cleared after saving", js("return ['pw-new','pw-new2','pw-mine'].every(i => !document.getElementById(i).value)"))
click("#pw-close"); pump(0.2)
check("password box closes", js("return !document.getElementById('pw-dialog').open"))
js("__mock.set(d => { d.users.find(u => u.email === 'ritika@test.com').password = 'pass1234'; })")
go(MOCK + "assessment.html", 2)
check("grader can't open the candidate page", view.get_uri().endswith("grader.html"), view.get_uri())
wait_for(visible("screen-list"), 5)
js("document.querySelectorAll('.attempt-row')[0].click()")
check("attempt opens", wait_for(visible("screen-attempt"), 5))
t = txt("#answer-list")
check("away note on answer 1: once, about 2 seconds", "Left the site once" in t and "seconds away in total" in t, t[:400])
check("each answer has a video player", js("return document.querySelectorAll('#answer-list video').length") == 2)
check("question, time taken and time limit shown", all(k in t for k in ["customer service", "Time taken", "Time limit"]))
check("grade box has comment and 'how to improve'", js("return document.querySelectorAll('.grade-box textarea').length") == 4)
check("grader sees her own score on the answer", "Her own score: 7 / 10" in t and "Her own score: not given" in t, t[:600])
check("grade box has five skills to rate, 1 to 5", js("return document.querySelector('.grade-box').querySelectorAll('.skill-pick').length") == 5 and js("return document.querySelector('.grade-box').querySelectorAll('.skill-chip').length") == 25)
shot("16-grader-attempt-away-note")
js("""const b=document.querySelector('.grade-box'); const s=b.querySelector('select'); s.value='8'; s.dispatchEvent(new Event('change'));
const t=b.querySelectorAll('textarea'); t[0].value='Clear and calm. Good eye contact.'; t[0].dispatchEvent(new Event('input'));
t[1].value='Give one specific example with a result.'; t[1].dispatchEvent(new Event('input'));
const pick=(k,v)=>b.querySelectorAll('.skill-pick')[k].querySelector('.skill-chip[data-v="'+v+'"]').click();
pick(0,4); pick(1,5); pick(2,3); pick(3,2); pick(3,2); pick(3,4); pick(4,3);
b.querySelector('.body-chip[data-k="fidget"]').click(); b.querySelector('.body-chip[data-k="slouch"]').click(); b.querySelector('.body-chip[data-k="slouch"]').click();
b.querySelector('.body-chip[data-k="posture"]').click();
b.querySelector('.btn').click();""")
check("score, comment and tip save", wait_for("document.querySelector('.saved-msg').textContent.includes('Saved')", 5))
g1 = [g for g in dbget()["grades"]][0]
check("body language ticks: 8 to pick, only video answers", js("return document.querySelector('.grade-box').querySelectorAll('.body-chip').length") == 8)
check("body language ticks saved (tap twice unticks)", dbget()["grades"][0].get("body") == ["posture", "fidget"], dbget()["grades"][0].get("body"))
check("body language chips share rows", js("return new Set([...document.querySelector('.grade-box').querySelectorAll('.body-chip')].map(c => Math.round(c.getBoundingClientRect().top))).size") <= 5, js("return new Set([...document.querySelector('.grade-box').querySelectorAll('.body-chip')].map(c => Math.round(c.getBoundingClientRect().top))).size"))
check("ticked chips look on", js("return [...document.querySelector('.grade-box').querySelectorAll('.body-chip.on')].map(c=>c.dataset.k).join()") == "posture,fidget")
check("skill ratings saved (tap twice clears, then re-pick)", g1.get("skills") == {"eye_contact": 4, "smile": 5, "confidence": 3, "english": 4, "content": 3}, g1.get("skills"))
shot("17-grader-scored")
js("history.back()")
check("grader list shows a progress chart", wait_for(visible("screen-list") + " && !!document.querySelector('#progress-slot svg.chart')", 6))
pg = txt("#progress-slot")
check("progress shows the graders' average and her own score", "Latest round, graders: 8 / 10" in pg and "Her own score: 7 / 10" in pg, pg[:300])
check("progress lists the skills", all(k in pg for k in ["Eye contact", "Smile", "Confidence", "English", "Answer content", "4 / 5"]), pg[:400])
check("progress shows her focus: weakest skill and habit", "Her focus for the next round" in pg and "Confidence (3 / 5 lately)" in pg and "Fidgeting (in 1 of 1 marked answers)" in pg, pg[-500:])
check("progress fits the width", no_overflow())
js("document.getElementById('progress-slot').scrollIntoView()"); pump(0.3)
shot("41-grader-progress")
js("document.querySelector('#progress-slot a.btn').click()")
check("report opens for the grader", wait_for("location.pathname.endsWith('report.html') && " + visible("screen-report"), 8), view.get_uri())
r = txt("#report")
check("grader's report has her name, rounds and marks", all(k in r for k in ["Ritika's progress report", "Round 1", "Lestyn", "8 / 10", "Eye contact 4", "Her own score: 7 / 10", "Give one specific example"]), r[:500])
check("report summary: own score compared with graders'", "1 lower" in r, r[:600])
check("report fits the width", no_overflow())
shot("42-report-grader")
js("document.getElementById('btn-back').click()")
wait_for("location.pathname.endsWith('grader.html') && " + visible("screen-list"), 8)
js("document.querySelectorAll('.attempt-row')[0].click()")
wait_for(visible("screen-attempt"), 5)
db = dbget()
check("grade stored with the improvement tip", any(g["score"] == 8 and g.get("improvement", "").startswith("Give one") for g in db["grades"]))

# Questions page
click("#tab-questions")
check("questions page opens", wait_for(visible("screen-questions"), 5))
check("it offers round 2 with 8 boxes", txt("#new-round-title") == "Add round 2" and js("return document.querySelectorAll('.new-q').length") == 8, txt("#new-round-title"))
check("default timing is 2:20 reading, 1:20 answer", js("return document.getElementById('new-prep').selectedOptions[0].text + '/' + document.getElementById('new-answer').selectedOptions[0].text") == "2:20/1:20")
check("round 1 shows as done", "Done" in txt("#round-list"))
shot("18-questions-page")
LONG = "Describe, step by step, how you would handle a medical emergency at 35,000 feet when the passenger does not speak English, the nearest airport is two hours away, and other passengers are getting anxious. " * 4
EVIL = "<img src=x onerror=alert('hacked')> Why this airline?"
qs = ["How do you stay calm with a rude passenger?", "", "What does teamwork mean on a long-haul flight?", LONG, EVIL,
      "Tell us about a mistake you made and what you learned.", "How would you welcome a nervous first-time flyer?", "Why should we pick you?"]
js("const t=document.querySelectorAll('.new-q');" + "".join(f"t[{i}].value={json.dumps(q)}; t[{i}].dispatchEvent(new Event('input'));" for i, q in enumerate(qs)))
go(MOCK + "grader.html#questions", 2); wait_for(visible("screen-questions"), 5)
check("typed questions survive a page reload (draft kept)", js("return document.querySelectorAll('.new-q')[0].value") == qs[0])
js("const s=document.getElementById('new-prep'); s.value='10'; s.dispatchEvent(new Event('change'));")
js("const s=document.getElementById('new-answer'); s.value='30'; s.dispatchEvent(new Event('change'));")
shot("19-questions-typed")
click("#btn-add-round")
check("saving asks first", wait_for("document.getElementById('new-round-title').textContent === 'Add round 3'", 8) and any("Save round 2 with 7 questions" in d for d in dialogs), dialogs[-1:] )
check("boxes are cleared after saving", js("return [...document.querySelectorAll('.new-q')].every(t => !t.value)"))
check("round 2 listed with 7 questions, not started", "Round 2" in txt("#round-list") and "Not started yet" in txt("#round-list") and "7 questions" in txt("#round-list"))
check("odd text shown as text, not run", EVIL in txt("#round-list") and not any("hacked" in d and "Save" not in d for d in dialogs))
check("long question fits the width", no_overflow())
shot("20-round-2-saved")
db = dbget()
r2 = sorted([q for q in db["questions"] if q.get("round") == 2], key=lambda q: q["position"])
check("round 2 stored in order with chosen timing", [q["text"] for q in r2] == [q.strip() for q in qs if q.strip()] and all(q["prep_seconds"] == 10 and q["answer_seconds"] == 30 for q in r2))
# Edit question 1 of round 2 and turn off the 'why should we pick you' one
js("""const card=[...document.querySelectorAll('.round-card')].find(c=>c.textContent.includes('Round 2'));
card.querySelector('.q-item .link-small').click();""")
pump(0.3)
js("""const card=[...document.querySelectorAll('.round-card')].find(c=>c.textContent.includes('Round 2'));
const ta=card.querySelector('.q-item textarea'); ta.value='How do you stay calm with a rude or angry passenger?'; card.querySelector('.q-item .btn').click();""")
pump(1)
js("""const card=[...document.querySelectorAll('.round-card')].find(c=>c.textContent.includes('Round 2'));
const it=[...card.querySelectorAll('.q-item')].find(i=>i.textContent.includes('Why should we pick you'));
[...it.querySelectorAll('button')].find(b=>b.textContent==='Turn off').click();""")
pump(1)
check("edit and turn off work", "rude or angry" in txt("#round-list") and "Off: she won't get this one" in txt("#round-list"))
shot("21-question-edited-and-off")
grader_errors = errors()

# ---------------------------------------------------------------
# 6. She logs back in: sees feedback, then does round 2
login("ritika@test.com")
wait_for(visible("screen-welcome"), 10)
go(MOCK + "assessment.html", 2); wait_for(visible("screen-welcome"), 10)
check("welcome says round 2 is ready with 6 questions", txt("#round-note") == "Round 2 is ready: 6 questions", txt("#round-note"))
check("welcome shows her focus for the next round", wait_for("!document.getElementById('focus-note').classList.contains('hidden')", 5) and "Focus for your next round" in txt("#focus-note") and "Confidence" in txt("#focus-note") and "Fidgeting" in txt("#focus-note"), txt("#focus-note"))
check("welcome with focus fits the width", no_overflow())
shot("22-welcome-round-2-ready")
click("#btn-past")
check("her answers show", wait_for(visible("screen-past"), 5))
p = txt("#past-list")
check("she sees score, comment and how to improve", all(k in p for k in ["8 / 10", "Clear and calm", "How to improve", "Give one specific example"]), p[:300])
check("unreviewed answer says so", "Not reviewed yet." in p)
check("she sees her own score and the skill ratings", "Your own score: 7 / 10" in p and "Skills (out of 5)" in p and "Eye contact 4 · Smile 5" in p, p[:600])
check("she sees the body language ticks", "Body language" in p and "✓ Good posture · ✗ Fidgeting" in p, p[:800])
check("her page has the progress chart", js("return !!document.querySelector('#past-list svg.chart')") and "Your own score" in p)
check("feedback page fits the width", no_overflow())
shot("23-her-feedback")
js("document.querySelector('#past-list a.btn').click()")
check("report opens for her", wait_for("location.pathname.endsWith('report.html') && " + visible("screen-report"), 8), view.get_uri())
r = txt("#report")
check("her report: her name, scores and tips, no grader names", "Ritika's progress report" in r and "8 / 10" in r and "Your own score: 7 / 10" in r and "Lestyn" not in r, r[:500])
check("Save as PDF button is there", visible_now("btn-print"))
shot("43-report-her")
js("document.getElementById('btn-back').click()")
wait_for("location.pathname.endsWith('assessment.html') && " + visible("screen-welcome"), 10)
ensure_fake_camera()
js("window.__mock.set(d => { d.uploadMs = 300; })")
click("#btn-real")
check("round 2 question 1 of 6 shows the edited wording", wait_for("document.getElementById('q-tag').textContent === 'Question 1 of 6'", 8) and "rude or angry" in txt("#q-text"), txt("#q-tag"))
js("window.__mock.set(d => { d.failUploads = 99; d.uploadMs = 200; })")
click("#btn-start-now"); pump(1); click("#btn-done")
wait_for(visible("screen-review"), 6)
wait_for("/didn't send yet/.test(document.getElementById('rv-status').textContent)", 40)
js("const b=document.getElementById('rv-ready'); b.checked=true; b.dispatchEvent(new Event('change'));"); click("#btn-rv-next")
wait_for(visible("screen-upload-failed"), 10)
click("#btn-up-skip")
check("'Carry on without sending' moves to question 2", wait_for("document.getElementById('q-tag').textContent === 'Question 2 of 6' && " + visible("screen-question"), 10))
js("window.__mock.set(d => { d.failUploads = 0; })")
# She switches app during question 2 and the page gets reloaded before she comes back.
set_hidden(True); pump(1.5)
go(MOCK + "assessment.html", 2.5)
check("leaving mid-assessment shows a 'leave page?' warning", "leave-page warning" in dialogs)
wait_for(visible("screen-welcome"), 10)
check("after a reload: 'Round 2: 1 of 6 questions done' and carry on", txt("#round-note") == "Round 2: 1 of 6 questions done" and js("return !document.getElementById('btn-skip-practice').classList.contains('hidden')"), txt("#round-note"))
shot("24-welcome-resume")
ensure_fake_camera()
click("#btn-skip-practice")
check("she gets question 2 again", wait_for("document.getElementById('q-tag').textContent === 'Question 2 of 6' && " + visible("screen-question"), 8))
answer_and_next()
check("question 3 shows", wait_for("document.getElementById('q-tag').textContent === 'Question 3 of 6'", 8))
check("question text is long text and the page still fits", "medical emergency" in txt("#q-text") and no_overflow())
shot("25-long-question", full=False)
answer_and_next()
check("odd text shown as plain text to her", wait_for("document.getElementById('q-tag').textContent === 'Question 4 of 6'", 8) and EVIL in txt("#q-text"))
answer_and_next()
for n in (5, 6):
    wait_for(f"document.getElementById('q-tag').textContent === 'Question {n} of 6'", 8)
    answer_and_next(record=0.5)
check("round 2 finishes", wait_for(visible("screen-finished"), 15))
check("finished says Round 2 and warns 1 video didn't send", txt("#finish-title").startswith("Round 2 done") and "1 video didn't send" in txt("#finish-warn"), txt("#finish-warn"))
shot("26-round-2-done-missing-video")
db = dbget()
a2 = [a for a in db["attempts"] if a["round"] == 2][0]
ans2 = sorted([a for a in db["answers"] if a["attempt_id"] == a2["id"]], key=lambda a: a["number"])
check("6 answers saved in order, turned-off question left out", len(ans2) == 6 and not any("pick you" in a["question_text"] for a in ans2))
check("time away kept across the reload (question 2)", ans2[1]["away_count"] >= 1 and ans2[1]["away_seconds"] >= 1, (ans2[1]["away_count"], ans2[1]["away_seconds"]))
check("reload counted on question 2", ans2[1]["times_shown"] == 2)
check("no alert ever ran from question text", not any("hacked" in d and "Save round" not in d for d in dialogs))
cand_errors += errors()

# ---------------------------------------------------------------
# 7. Second grader sees the first grader's score and tip
login("aunty@test.com")
wait_for(visible("screen-list"), 10)
check("second grader sees both rounds", js("return document.querySelectorAll('.attempt-row').length") == 2)
js("[...document.querySelectorAll('.attempt-row')].find(r=>r.textContent.includes('Round 1')).click()")
wait_for(visible("screen-attempt"), 5)
t = txt("#answer-list")
check("second grader sees Lestyn's score and tip", "Lestyn: 8 / 10" in t and "Give one specific example" in t)
shot("27-second-grader")
js("history.back()"); pump(1.5)
js("[...document.querySelectorAll('.attempt-row')].find(r=>r.textContent.includes('Round 2')).click()")
wait_for(visible("screen-attempt"), 5)
t = txt("#answer-list")
check("round 2 review: missing video and reload explained", "didn't upload" in t and "shown 2 times" in t)
check("round 2 review: away note on question 2", "Left the site" in t)
shot("28-grader-round-2", full=True)
grader_errors += errors()

# ---------------------------------------------------------------
# 8. Owner switches: no break screen, question stays visible
js("window.__mock.set(d => { d.settings.breather_after_each = false; d.settings.hide_question_while_answering = false; d.settings.allow_retakes = true; })")
login("ritika@test.com")
wait_for(visible("screen-welcome"), 10)
go(MOCK + "assessment.html", 2); wait_for(visible("screen-welcome"), 10)
check("all done + retakes on: offers to redo the latest round", "redo the latest round" in txt("#resume-note"))
ensure_fake_camera()
click("#btn-real"); click("#btn-real")  # a double tap
wait_for("document.getElementById('q-tag').textContent === 'Question 1 of 6'", 8)
pump(1)
d8 = dbget(); open8 = [a for a in d8["attempts"] if not a["finished_at"]]
check("double tap on Start starts only once", len(open8) == 1 and [a["times_shown"] for a in d8["answers"] if a["attempt_id"] == open8[0]["id"]] == [1], [a["times_shown"] for a in d8["answers"] if open8 and a["attempt_id"] == open8[0]["id"]])
js("window.__mock.set(d => { d.uploadMs = 3000; })")
click("#btn-start-now"); pump(1)
check("switch off: question stays visible while recording", js("return !document.getElementById('q-text').classList.contains('hidden')"))
shot("29-break-off-question-visible", full=False)
click("#btn-done")
check("switch off: 'sending' screen shows", wait_for(visible("screen-uploading"), 5))
pump(0.8); shot("30-sending-screen", full=False)
check("switch off: no break screen, goes straight to sending and on", wait_for("document.getElementById('q-tag').textContent === 'Question 2 of 6'", 10) and not js("return " + visible("screen-review")))
cand_errors += errors()

# ---------------------------------------------------------------
# 9. Lots of data: 40 rounds of 8 questions, 40 attempts, 320 graded answers
js("""window.__mock.set(d => {
  const cand = d.profiles.find(p => p.role === 'candidate').id, g = d.profiles.find(p => p.display_name === 'Lestyn').id;
  let qid = 1000;
  for (let r = 10; r < 50; r++) {
    const a = { id: 'stress-a-' + r, candidate_id: cand, round: r, started_at: new Date(Date.now() - (60 - r) * 86400000).toISOString(), finished_at: new Date().toISOString() };
    d.attempts.push(a);
    for (let i = 1; i <= 8; i++) {
      const q = { id: ++qid, round: r, position: i, text: 'Stress round ' + r + ' question ' + i, prep_seconds: 140, answer_seconds: 80, is_practice: false, active: true };
      d.questions.push(q);
      const ans = { id: 'stress-x-' + qid, attempt_id: a.id, question_id: q.id, number: i, question_text: q.text, prep_seconds: 140, answer_seconds: 80,
        shown_at: a.started_at, times_shown: 1, submitted_at: a.started_at, seconds_taken: 61.5, timed_out: false, video_path: null, video_type: null,
        upload_failed: true, video_deleted_at: null, away_count: i % 3 === 0 ? 1 : 0, away_seconds: i % 3 === 0 ? 12 : 0,
        kind: 'video', self_score: (r + i) % 11 };
      d.answers.push(ans);
      d.grades.push({ answer_id: ans.id, grader_id: g, score: Math.min(10, 2 + Math.floor((r - 10) / 6) + i % 3), comment: 'Stress comment ' + i, improvement: 'Stress tip ' + i,
        skills: { eye_contact: 1 + (r + i) % 5, smile: 1 + Math.floor((r - 10) / 8), confidence: 1 + i % 5, english: 3, content: 1 + (r % 5) } });
    }
  }
});""")
login("lestyn@test.com")
t0 = time.time()
check("grader list loads with 40+ attempts", wait_for("document.querySelectorAll('.attempt-row').length >= 42", 15), js("return document.querySelectorAll('.attempt-row').length"))
print(f"      (list shown in {time.time() - t0:.1f} s)", flush=True)
check("big list still fits the width", no_overflow())
t0 = time.time()
click("#tab-questions")
check("questions page loads with 40+ rounds", wait_for(visible("screen-questions") + " && document.querySelectorAll('.round-card').length >= 42", 15), js("return document.querySelectorAll('.round-card').length"))
print(f"      (questions page shown in {time.time() - t0:.1f} s)", flush=True)
check("next round number is right after 40+ rounds", txt("#new-round-title") == "Add round 50", txt("#new-round-title"))
grader_errors += errors()
login("ritika@test.com")
wait_for(visible("screen-welcome"), 10)
go(MOCK + "assessment.html", 2); wait_for(visible("screen-welcome"), 10)
t0 = time.time()
click("#btn-past")
check("her feedback page loads with 320+ answers", wait_for(visible("screen-past") + " && document.querySelectorAll('.feedback').length >= 320", 20), js("return document.querySelectorAll('.feedback').length"))
print(f"      (feedback page shown in {time.time() - t0:.1f} s)", flush=True)
check("big feedback page fits the width", no_overflow())
check("chart with 40+ rounds draws every point", js("return document.querySelectorAll('#past-list svg.chart circle').length") >= 80, js("return document.querySelectorAll('#past-list svg.chart circle').length"))
js("window.scrollTo(0,0)"); pump(0.3)
shot("44-progress-many-rounds", full=False)
t0 = time.time()
go(MOCK + "report.html", 1)
check("report loads with 40+ rounds", wait_for(visible("screen-report") + " && document.querySelectorAll('.report-round').length >= 42", 20), js("return document.querySelectorAll('.report-round').length"))
print(f"      (report shown in {time.time() - t0:.1f} s)", flush=True)
check("big report fits the width", no_overflow())
cand_errors += errors()
go(MOCK + "assessment.html", 2); wait_for(visible("screen-welcome"), 10)

# ---------------------------------------------------------------
# 10. Multiple-choice questions
js("window.__mock.set(d => { d.settings.breather_after_each = true; d.settings.hide_question_while_answering = true; d.attempts.forEach(a => { if (!a.finished_at) a.finished_at = new Date().toISOString(); }); })")
login("lestyn@test.com")
wait_for(visible("screen-list"), 10)
click("#tab-questions")
wait_for(visible("screen-questions") + " && document.querySelectorAll('.round-card').length >= 42", 15)
def slot_js(i, body):
    return js(f"const s=document.querySelectorAll('#new-qs .q-input')[{i}]; {body}")
check("each question box has a Video / Multiple choice switch", js("return document.querySelectorAll('#new-qs .kind-pick').length") == 8)
check("option boxes hidden until multiple choice is picked", slot_js(0, "return s.querySelector('.opt-editor').classList.contains('hidden')"))
slot_js(0, "s.querySelectorAll('.kind-btn')[1].click();")
check("picking multiple choice shows 4 option boxes", slot_js(0, "return !s.querySelector('.opt-editor').classList.contains('hidden') && s.querySelectorAll('.opt-in').length === 4"))
slot_js(0, "s.querySelector('.opt-editor .link-small').click();")
check("'Add option' adds a fifth box", slot_js(0, "return s.querySelectorAll('.opt-in').length === 5"))
def type_mcq(i, text, opts, right):
    slot_js(i, f"""const t=s.querySelector('.new-q'); t.value={json.dumps(text)}; t.dispatchEvent(new Event('input'));
      const o=s.querySelectorAll('.opt-in'); {json.dumps(opts)}.forEach((v,j)=>{{ o[j].value=v; o[j].dispatchEvent(new Event('input')); }});
      {'' if right is None else f"const r=s.querySelectorAll('input[type=radio]')[{right}]; r.checked=true; r.dispatchEvent(new Event('change'));"}""")
type_mcq(0, "Which phonetic code word stands for the letter B?", ["Bravo", "", "Beta", "Bingo", "Baker"], 0)
slot_js(1, "const t=s.querySelector('.new-q'); t.value='Tell us about a time you helped a stranger.'; t.dispatchEvent(new Event('input'));")
slot_js(2, "s.querySelectorAll('.kind-btn')[1].click();")
type_mcq(2, "What should you do first if the cabin loses pressure?", ["Put on your own oxygen mask", "Help passengers first", "Call the captain"], None)
js("const s=document.getElementById('new-mcq'); s.value='10'; s.dispatchEvent(new Event('change'));")
check("multiple-choice time can be set", js("return document.getElementById('new-mcq').selectedOptions[0].text") == "0:10")
js("document.querySelectorAll('#new-qs .q-input')[0].scrollIntoView()"); pump(0.3)
shot("32-grader-adding-multiple-choice", full=False)
n_dialogs = len(dialogs)
click("#btn-add-round"); pump(0.5)
check("missing right answer is caught before saving", "Question 3 pick which option is right" in txt("#add-round-error") and len(dialogs) == n_dialogs, txt("#add-round-error"))
js("document.getElementById('add-round-error').scrollIntoView({block:'center'})"); pump(0.3)
shot("33-multiple-choice-needs-right-answer", full=False)
slot_js(2, "const r=s.querySelectorAll('input[type=radio]')[0]; r.checked=true; r.dispatchEvent(new Event('change'));")
click("#btn-add-round")
check("mixed round saves", wait_for("document.getElementById('new-round-title').textContent === 'Add round 51'", 8) and any("Save round 50 with 3 questions (2 multiple choice)" in d for d in dialogs), dialogs[-1:])
check("form is cleared and back to video", js("return [...document.querySelectorAll('.new-q')].every(t => !t.value) && [...document.querySelectorAll('.opt-editor')].every(e => e.classList.contains('hidden'))"))
db = dbget()
r50 = sorted([q for q in db["questions"] if q.get("round") == 50], key=lambda q: q["position"])
check("round 50 stored: empty option dropped, right answer kept", [q.get("kind") for q in r50] == ["mcq", "video", "mcq"] and r50[0]["options"] == ["Bravo", "Beta", "Bingo", "Baker"] and r50[0]["correct_option"] == 0 and r50[0]["answer_seconds"] == 10, r50[:1])
card50 = "[...document.querySelectorAll('.round-card')].find(c=>c.querySelector('h2').textContent==='Round 50')"
check("round card shows options and the right answer", js(f"const c={card50}; return c.querySelectorAll('.mcq-row').length === 7 && c.querySelectorAll('.mcq-row.right').length === 2 && c.textContent.includes('multiple choice: 0:10 each')"))
# Edit: make 'Beta' the right answer, then put it back
js(f"const c={card50}; c.querySelector('.q-item .link-small').click();"); pump(0.3)
js(f"const c={card50}; const r=c.querySelectorAll('.q-item input[type=radio]')[1]; r.checked=true; c.querySelector('.q-item .btn').click();"); pump(1)
check("editing changes the right answer", [q for q in dbget()["questions"] if q.get("round") == 50][0]["correct_option"] == 1)
js(f"const c={card50}; c.querySelector('.q-item .link-small').click();"); pump(0.3)
js(f"const c={card50}; const o=c.querySelectorAll('.q-item .opt-in'); o[1].value=''; c.querySelectorAll('.q-item input[type=radio]')[1].checked=true; c.querySelector('.q-item .btn').click();"); pump(0.5)
check("editing refuses an empty right answer", "the option ticked as right is empty" in js(f"return {card50}.querySelector('.q-item').textContent"))
js(f"const c={card50}; const o=c.querySelectorAll('.q-item .opt-in'); o[1].value='Beta'; c.querySelectorAll('.q-item input[type=radio]')[0].checked=true; c.querySelector('.q-item .btn').click();"); pump(1)
check("right answer put back", [q for q in dbget()["questions"] if q.get("round") == 50][0]["correct_option"] == 0)
js(f"{card50}.scrollIntoView()"); pump(0.3)
shot("34-round-with-multiple-choice", full=False)
grader_errors += errors()

login("ritika@test.com")
wait_for(visible("screen-welcome"), 10)
go(MOCK + "assessment.html", 2); wait_for(visible("screen-welcome"), 10)
check("welcome mentions multiple choice", "multiple choice" in txt("#screen-welcome"))
check("welcome says round 50 is ready", txt("#round-note") == "Round 50 is ready: 3 questions", txt("#round-note"))
for _ in range(5):  # the fake camera must still be in place after the page settles
    ensure_fake_camera(); pump(1)
    if js("return String(navigator.mediaDevices.getUserMedia).includes('fakeStream')"):
        break
click("#btn-real")
check("multiple-choice screen shows", wait_for(visible("screen-mcq"), 8) and txt("#mcq-tag") == "Question 1 of 3")
check("4 options, Submit off until she picks", js("return document.querySelectorAll('.mcq-opt').length") == 4 and js("return document.getElementById('btn-mcq-submit').disabled"))
check("multiple choice fits the width", no_overflow())
shot("35-multiple-choice-question", full=False)
js("document.querySelectorAll('.mcq-opt')[2].click()"); pump(0.2)
js("document.querySelectorAll('.mcq-opt')[0].click()"); pump(0.2)
check("only the last tap stays picked", js("return [...document.querySelectorAll('.mcq-opt')].map(b=>b.getAttribute('aria-checked')).join()") == "true,false,false,false" and not js("return document.getElementById('btn-mcq-submit').disabled"))
shot("36-multiple-choice-picked", full=False)
click("#btn-mcq-submit")
check("after multiple choice, the video question comes next", wait_for("document.getElementById('q-tag').textContent === 'Question 2 of 3'", 8))
js("document.getElementById('live').srcObject.getTracks().forEach(t => t.stop())")  # camera stops, as when she switches app on an iPhone
click("#btn-start-now")
check("if the camera stopped, recording still starts", wait_for("document.getElementById('q-phase').textContent.includes('Recording') && !document.getElementById('rec-controls').classList.contains('hidden')", 8))
pump(1); click("#btn-done")
wait_for(visible("screen-review"), 8)
wait_for("/sent ✅/.test(document.getElementById('rv-status').textContent)", 15)
js("const b=document.getElementById('rv-ready'); b.checked=true; b.dispatchEvent(new Event('change'));")
click("#btn-rv-next")
check("second multiple-choice question shows", wait_for(visible("screen-mcq") + " && document.getElementById('mcq-tag').textContent === 'Question 3 of 3'", 10))
check("its timer counts down from 0:10", txt("#mcq-timer") in ("0:10", "0:09"), txt("#mcq-timer"))
pump(4); shot("37-multiple-choice-time-running-low", full=False)
check("time running out with no pick moves on by itself", wait_for(visible("screen-finished"), 15))
db = dbget()
mans = [a for a in db["answers"] if a.get("kind") == "mcq"]
check("the video got its own file name", any(a.get("video_path") and __import__("re").search(r"/[0-9a-f-]{36}-[0-9]+\.mp4$", a["video_path"]) for a in dbget()["answers"] if a.get("kind") == "video"))
check("answers marked: first right, second no answer", len(mans) == 2 and mans[0]["is_correct"] is True and mans[0]["chosen_option"] == 0 and mans[1]["chosen_option"] is None and mans[1]["timed_out"] is True, mans)
click("#btn-finish-past")
check("her feedback shows multiple-choice results", wait_for(visible("screen-past") + " && document.querySelectorAll('.mcq-result').length === 2", 15) and "✅ Right" in txt("#past-list") and "No answer: time ran out" in txt("#past-list"))
js("document.querySelector('.mcq-result').closest('.result').scrollIntoView()"); pump(0.3)
shot("38-her-multiple-choice-feedback", full=False)
cand_errors += errors()

login("lestyn@test.com")
wait_for(visible("screen-list"), 10)
js("[...document.querySelectorAll('.attempt-row')].find(r=>r.textContent.includes('Round 50')).click()")
check("grader sees her pick and the right answer", wait_for(visible("screen-attempt") + " && document.querySelectorAll('.mcq-result').length === 2", 10) and "Multiple choice right: 1 of 2" in txt("#attempt-meta") and "She picked" in txt("#answer-list"), txt("#attempt-meta"))
shot("39-grader-multiple-choice-answers")
# A round that's all multiple choice: no camera needed
click("#tab-questions")
wait_for(visible("screen-questions") + " && document.getElementById('new-round-title').textContent === 'Add round 51'", 15)
slot_js(0, "s.querySelectorAll('.kind-btn')[1].click();")
type_mcq(0, "How many emergency exits must you count to?", ["The nearest two", "Only the front ones"], 0)
click("#btn-add-round")
wait_for("document.getElementById('new-round-title').textContent === 'Add round 52'", 8)
grader_errors += errors()
login("ritika@test.com")
wait_for(visible("screen-welcome"), 10)
go(MOCK + "assessment.html", 2); wait_for(visible("screen-welcome"), 10)
js("window.__camAsked = 0; navigator.mediaDevices.getUserMedia = () => { window.__camAsked++; return Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })); }")
click("#btn-real")
check("all-multiple-choice round starts without the camera", wait_for(visible("screen-mcq"), 8) and js("return window.__camAsked") == 0, screen())
js("document.querySelectorAll('.mcq-opt')[1].click()"); click("#btn-mcq-submit")
check("...and finishes", wait_for(visible("screen-finished"), 8))
cand_errors += errors()

# Settings tab: switches and video storage
login("lestyn@test.com")
wait_for(visible("screen-list"), 10)
click("#tab-settings")
check("settings tab opens with 5 switches", wait_for(visible("screen-settings") + " && document.querySelectorAll('#settings-list .switch').length === 5", 8), screen())
check("settings tab is highlighted", js("return document.getElementById('tab-settings').classList.contains('active') && !document.getElementById('tab-answers').classList.contains('active')"))
check("rewatch switch starts off", js("return document.getElementById('set-candidate_can_rewatch').getAttribute('aria-checked')") == "false")
click("#set-candidate_can_rewatch")
check("rewatch switch turns on and saves", wait_for("document.getElementById('set-candidate_can_rewatch').getAttribute('aria-checked') === 'true' && !document.getElementById('settings-saved').classList.contains('hidden')", 5) and dbget()["settings"]["candidate_can_rewatch"] is True)
js("const s=document.getElementById('set-score-max'); s.value='20'; s.dispatchEvent(new Event('change'))")
check("top score changes to 20", wait_for("window.__mock.db().settings.score_max === 20", 5))
js("const s=document.getElementById('set-score-max'); s.value='10'; s.dispatchEvent(new Event('change'))")
wait_for("window.__mock.db().settings.score_max === 10", 5)
check("storage shows how much is used", wait_for("/MB of 1 GB used/.test(document.getElementById('storage-text').textContent)", 8), txt("#storage-text"))
check("each round with videos is listed", js("return document.querySelectorAll('#storage-list .store-row').length") >= 1, txt("#storage-list"))
check("settings tab fits the phone width", no_overflow())
shot("40-settings")
r1paths = [a["video_path"] for a in dbget()["answers"] if a.get("video_path") and any(t["id"] == a["attempt_id"] and t["round"] == 1 for t in dbget()["attempts"])]
before_rows = js("return document.querySelectorAll('#storage-list .store-row').length")
js("[...document.querySelectorAll('#storage-list .store-row')].find(r => r.textContent.includes('Round 1 ')).querySelector('button').click()")
check("deleting asks first and says scores stay", wait_for("true", 1) and any("Scores, comments and tips stay" in d for d in dialogs), dialogs[-1:] if dialogs else "")
check("round 1 videos deleted", wait_for("document.querySelectorAll('#storage-list .store-row').length === %d" % (before_rows - 1), 8) and all(p not in dbget()["objects"] for p in r1paths), txt("#storage-list"))
check("round 1 answers marked video deleted, scores kept", all(a.get("video_deleted_at") for a in dbget()["answers"] if a.get("video_path") in r1paths) and len(dbget()["grades"]) >= 1)
click("#tab-answers")
wait_for(visible("screen-list"), 8)
js("[...document.querySelectorAll('.attempt-row')].find(r=>/Round 1(?![0-9])/.test(r.textContent)).click()")
check("round 1 now says the video was deleted", wait_for(visible("screen-attempt") + " && document.querySelectorAll('.novideo').length >= 1", 8) and "Video deleted on" in txt("#answer-list"), txt("#answer-list")[:300])
go(MOCK + "grader.html#settings", 2)
check("grader.html#settings opens the settings tab", wait_for(visible("screen-settings"), 8))
grader_errors += errors()
login("ritika@test.com")
wait_for(visible("screen-welcome"), 10)

# camera blocked (last, so the test's fake camera doesn't need putting back)
go(MOCK + "assessment.html", 2); wait_for(visible("screen-welcome"), 10)
js("navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }))")
click("#btn-start")
check("camera blocked: explains what to do", wait_for(visible("screen-error"), 5) and len(txt("#error-text")) > 20, txt("#error-text"))
shot("31-camera-blocked")
cand_errors += errors()

all_errors = cand_errors + grader_errors
check("no script errors on any page", not all_errors, all_errors)
check("no stray 'null', 'undefined' or 'NaN' on any screen", not BAD_WORDS, BAD_WORDS)

passed = sum(1 for r in results if r[0]); failed = len(results) - passed
print(f"\nTOTAL: {passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
