// Online course screens: sign in / sign up, course dashboard, lesson player, assessment player.
// Built with the same safe DOM builder as the rest of the app (text only, never innerHTML).
import { api, signIn, signUp, signOut, resetPassword, currentSession, getMe, CloudError } from "./cloud.js";
import { initAdmin } from "./online-admin.js";
import { isStaff } from "./online-admin-logic.js";
import { levelPct, nextOpenItem, siblings, formatStudyTime, secondsLeft, optionLabel, isArabicText, mmss, fill } from "./online-logic.js";

export function initOnline(env) {
  const { h, btn, ar, bar, t, loc, shell, go, flash, langToggle } = env;
  let seq = 0;                     // every screen load bumps this; a late reply for an older screen is ignored
  let timer = null;
  const stopTimer = () => { if (timer) { clearInterval(timer); timer = null; } };
  const mine = (name, n) => n === seq && env.view() === name;

  const errText = e => (e instanceof CloudError ? (e.code === "server" ? e.message : e.message.startsWith("on.") ? t(e.message) : e.code === "network" ? t("on.err.network") : t("on.err.generic")) : t("on.err.generic"));
  // An expired login sends the learner back to the sign-in screen; anything else shows the message and a way back.
  function failed(e, name) {
    if (e instanceof CloudError && e.code === "signin") { go("onlineLogin", { mode: "signin" }); return; }
    shell([h("div", { class: "row sb" }, btn("← " + t("back"), () => go(env.hasProfile() ? "home" : "profiles")), langToggle()), h("h1", {}, t("on.title")),
      h("p", { class: "note", role: "alert" }, errText(e)), btn(t("on.retry"), () => go(name, env.ctx()), "primary")]);
  }
  const accountBar = () => { const s = currentSession(); return h("div", { class: "row sb" }, h("small", { class: "muted", dir: "ltr" }, s ? t("on.account", { e: s.email }) : ""),
    btn(t("on.signout"), async () => { await signOut(); go(env.hasProfile() ? "home" : "profiles"); })); };
  const loading = (name) => { stopTimer(); shell([h("div", { class: "row sb" }, btn("← " + t("back"), () => go(name === "onlineHome" ? (env.hasProfile() ? "home" : "profiles") : "onlineHome")), langToggle()), h("p", { class: "muted", role: "status" }, t("on.loading"))]); };
  const text = (o, cls = "") => { const s = loc(o); return isArabicText(s) && !/[A-Za-z]/.test(s) ? ar(s, cls) : h("span", { class: cls, dir: "auto" }, s); };

  // ------------------------------------------------------------------ sign in / sign up / reset
  function onlineLogin() {
    stopTimer(); seq++;
    const mode = (env.ctx() || {}).mode || "signin";
    const email = h("input", { id: "oe", type: "email", autocomplete: "email", inputmode: "email", dir: "ltr" });
    const pass = h("input", { id: "op", type: "password", autocomplete: mode === "signup" ? "new-password" : "current-password", dir: "ltr" });
    const name = h("input", { id: "on", maxlength: 60, autocomplete: "name" });
    const msg = h("p", { role: "alert", class: "note", hidden: true });
    const say = (s, ok) => { msg.textContent = s; msg.hidden = !s; msg.style.background = ok ? "" : "rgba(232,131,122,.25)"; };
    const run = async fn => { say(""); try { await fn(); } catch (e) { say(errText(e)); } };
    const submit = async () => {
      const em = email.value.trim();
      if (mode === "reset") { if (!em) return email.focus(); return run(async () => { await resetPassword(em); say(t("on.resetSent"), true); }); }
      if (!em || !pass.value) return say(t("on.err.fill"));
      if (mode === "signup") {
        if (pass.value.length < 8) return say(t("on.err.weak"));
        return run(async () => { const r = await signUp(em, pass.value, name.value.trim()); if (r.signedIn) go("onlineHome"); else say(t("on.checkEmail"), true); });
      }
      return run(async () => { await signIn(em, pass.value); go("onlineHome"); });
    };
    shell([h("div", { class: "row sb" }, btn("← " + t("back"), () => go(env.hasProfile() ? "home" : "profiles")), langToggle()),
      h("h1", {}, t(mode === "signup" ? "on.signup" : mode === "reset" ? "on.forgot" : "on.signin")),
      mode === "signup" ? [h("label", { for: "on" }, t("on.fullname")), name] : null,
      h("label", { for: "oe" }, t("on.email")), email,
      mode !== "reset" ? [h("label", { for: "op" }, t(mode === "signup" ? "on.password" : "on.passwordShort")), pass] : null,
      msg,
      h("div", { class: "row", style: "margin-top:1rem" }, btn(t(mode === "signup" ? "on.signup" : mode === "reset" ? "on.sendReset" : "on.signin"), submit, "primary")),
      h("div", { class: "row", style: "margin-top:.8rem" },
        mode !== "signin" ? btn(t("on.haveAccount"), () => go("onlineLogin", { mode: "signin" })) : null,
        mode !== "signup" ? btn(t("on.noAccount"), () => go("onlineLogin", { mode: "signup" })) : null,
        mode === "signin" ? btn(t("on.forgot"), () => go("onlineLogin", { mode: "reset" })) : null)]);
  }

  // ------------------------------------------------------------------ course dashboard
  async function onlineHome() {
    if (!currentSession()) return go("onlineLogin", { mode: "signin" });
    const n = ++seq; loading("onlineHome");
    try {
      // Staff (admin, teacher, content editor) get the admin screens; learners get their course.
      const me = await getMe().catch(() => null);
      if (!mine("onlineHome", n)) return;
      if (me && isStaff(me.role)) return go("onlineAdmin");
      const s = await api("status");
      if (!mine("onlineHome", n)) return;
      if (!s.access.allowed) return shell([accountBar(), h("h1", {}, t("on.noAccess")), h("p", { class: "note" }, s.access.reason || "")]);
      if (!s.levels.length) return shell([accountBar(), h("h1", {}, t("on.title")), h("p", { class: "note" }, t("on.preparing"))]);
      const next = nextOpenItem(s.levels, s.currentLevelId), p = s.progress;
      const open = (level, item) => item.type === "assessment" ? go("onlineQuiz", { assessmentId: item.assessmentId }) : go("onlineLesson", { levelId: level.id, itemId: item.id });
      const stat = (k, v) => h("div", { class: "card", style: "text-align:center;margin:0;padding:.7rem .4rem" }, h("strong", { style: "font-size:1.3rem" }, v), h("div", { class: "muted", style: "font-size:.8em" }, t(k)));
      const row = (level, item) => {
        const locked = item.state === "locked", done = item.state === "done";
        const sub = [t("on.type." + item.type), item.mandatory ? "" : t("on.optional"), item.type === "assessment" && item.attempts ? t("on.attempts", { n: item.attempts }) : "", item.bestPct != null ? t("on.best", { n: item.bestPct }) : ""].filter(Boolean).join(" · ");
        return h("button", { class: "card row sb oc-item" + (locked ? " oc-locked" : ""), type: "button", disabled: locked || (done && item.type === "assessment"), onclick: () => open(level, item) },
          h("span", {}, h("span", { "aria-hidden": "true" }, (done ? "✅" : locked ? "🔒" : item.type === "assessment" ? "📝" : "▶️") + " "), text(item.title)),
          h("span", { class: "muted", style: "font-size:.8em" }, sub), done ? h("span", { class: "badge" }, t(item.type === "assessment" ? "on.passed" : "on.revise")) : null);
      };
      shell([accountBar(), h("div", { class: "row sb" }, h("h1", {}, t("on.title")), langToggle()),
        h("div", { class: "grid", style: "grid-template-columns:repeat(3,1fr)" }, stat("on.lessonsDone", String(p.lessonsCompleted)), stat("on.studyTime", formatStudyTime(p.secondsTotal)), stat("on.streak", String(p.streak.count))),
        next ? h("div", { class: "card" }, h("small", { class: "muted" }, t("on.continue") + " · " + next.level.title), h("h3", {}, text(next.item.title)),
          btn(t("on.continueBtn"), () => open(next.level, next.item), "gold")) : null,
        s.levels.map(l => { const pct = levelPct(l); return h("section", { class: "card" },
          h("div", { class: "row sb" }, h("h2", {}, l.title), h("span", { class: "badge" }, l.complete ? t("on.complete") : l.unlocked ? t("on.inProgress") : t("on.locked"))),
          l.unlocked ? [bar(pct), h("small", { class: "muted" }, t("on.pctDone", { n: pct })), l.items.map(i => row(l, i))] : h("p", { class: "note" }, l.allowed ? t("on.unlockHint") : t("on.notAllowed"))); })]);
    } catch (e) { if (mine("onlineHome", n)) failed(e, "onlineHome"); }
  }

  // ------------------------------------------------------------------ lesson player
  function practiceBlock(q, i) {
    const wrap = h("div", { class: "card" });
    const draw = picked => {
      const right = picked === q.answer;
      fill(wrap, h("small", { class: "muted" }, t("on.question", { n: i + 1 })), q.promptAr ? h("div", {}, ar(q.promptAr, "big")) : null, loc(q.prompt) ? h("p", {}, loc(q.prompt)) : null,
        h("div", { class: "opts" }, (q.options || []).map((o, k) => { const { text: tx, isAr } = optionLabel(o, loc);
          return h("button", { type: "button", disabled: picked !== null, class: picked === null ? "" : k === q.answer ? "ok" : k === picked ? "no" : "", onclick: () => draw(k) }, isAr ? ar(tx) : tx); })),
        picked === null ? null : h("p", { role: "status", class: "note" }, h("strong", {}, t(right ? "on.correct" : "on.notQuite")), " ", loc(q.explanation || ""), " ", right ? null : btn(t("on.tryAgain"), () => draw(null))));
    };
    draw(null); return wrap;
  }
  /** The teaching part of a lesson (objectives, video, explanation, examples, practice, summary). Shared with the editor's preview. */
  function lessonBody(L) {
    return [
        L.objectives && L.objectives.length ? [h("h3", {}, t("objectives")), h("ul", {}, L.objectives.map(o => h("li", {}, loc(o))))] : null,
        L.video && L.video.url ? h("div", { class: "card" }, h("iframe", { src: L.video.url, title: L.video.title || "Video", style: "width:100%;aspect-ratio:16/9;border:0", allowfullscreen: true, referrerpolicy: "strict-origin-when-cross-origin" })) : null,
        L.explanation && L.explanation.length ? [h("h3", {}, t("explanation")), L.explanation.map(p => h("p", {}, loc(p)))] : null,
        L.examples && L.examples.length ? [h("h3", {}, t("examples")), h("div", { class: "grid", style: "grid-template-columns:repeat(auto-fill,minmax(110px,1fr))" },
          L.examples.map(e => h("div", { class: "card tile", style: "min-height:90px;margin:0" }, ar(e.ar, "big"), e.tr ? h("strong", { dir: "ltr" }, e.tr) : null, e.en ? h("small", { dir: "ltr" }, e.en) : null)))] : null,
        L.practice && L.practice.length ? [h("h3", {}, t("on.practice")), h("p", { class: "note" }, t("on.practiceNote")), L.practice.map(practiceBlock)] : null,
        L.summary ? [h("h3", {}, t("on.summary")), h("p", {}, loc(L.summary))] : null
    ];
  }
  async function onlineLesson() {
    if (!currentSession()) return go("onlineLogin", { mode: "signin" });
    const { levelId, itemId } = env.ctx(); const n = ++seq; loading("onlineLesson");
    try {
      const [res, st] = await Promise.all([api("get-lesson", { levelId, itemId }), api("status").catch(() => null)]);
      if (!mine("onlineLesson", n)) return;
      const L = res.lesson, offset = res.nowMs - Date.now(); let done = res.state === "done";
      const level = st && st.levels.find(l => l.id === levelId);
      const nav = siblings(level, itemId);
      const action = h("div", { class: "row", style: "margin-top:1rem" });
      const drawAction = () => {
        const left = done ? 0 : secondsLeft(res.minSeconds, res.startedMs, Date.now() + offset);
        const nextItem = nav.next;
        fill(action, 
          !done ? h("button", { type: "button", class: "gold", disabled: left > 0, onclick: finish }, left > 0 ? t("on.markIn", { n: left }) : t("on.markComplete")) : h("span", { class: "badge" }, t("on.lessonDone")),
          done && nextItem ? btn(t("next") + " →", () => go("onlineLesson", { levelId, itemId: nextItem.id }), "primary") : null,
          done && !nextItem ? btn(t("on.toCourse"), () => go("onlineHome"), "primary") : null);
      };
      async function finish() {
        try { const r = await api("complete-item", { levelId, itemId }); done = true; flash(r.levelsCompleted.length ? t("on.levelDone") : t("on.lessonDone"));
          const s2 = await api("status").catch(() => null); if (s2) { const lv = s2.levels.find(l => l.id === levelId); nav.next = siblings(lv, itemId).next; } drawAction(); }
        catch (e) { if (e instanceof CloudError && e.code === "signin") return go("onlineLogin", { mode: "signin" }); flash(errText(e)); }
      }
      stopTimer(); if (!done && res.minSeconds) timer = setInterval(() => { if (env.view() !== "onlineLesson") return stopTimer(); drawAction(); if (secondsLeft(res.minSeconds, res.startedMs, Date.now() + offset) === 0) stopTimer(); }, 1000);
      drawAction();
      shell([h("div", { class: "row sb" }, btn("← " + t("on.toCourse"), () => go("onlineHome")), langToggle()),
        h("h1", {}, text(L.title)), L.minutes ? h("span", { class: "badge" }, `${L.minutes} min`) : null,
        ...lessonBody(L),
        action, h("div", { class: "row sb", style: "margin-top:1rem" }, nav.prev ? btn("← " + t("prev"), () => go("onlineLesson", { levelId, itemId: nav.prev.id })) : h("span"), h("span"))]);
    } catch (e) { if (mine("onlineLesson", n)) failed(e, "onlineLesson"); }
  }

  // ------------------------------------------------------------------ assessment player
  function questionWidget(q, answers) {
    const box = h("div", { class: "card" });
    const head = [q.passage ? h("p", { class: "note" }, text(q.passage)) : null, q.promptAr ? h("div", {}, ar(q.promptAr, "big")) : null, q.prompt ? h("p", {}, h("strong", {}, loc(q.prompt))) : null];
    const label = o => { const { text: tx, isAr } = optionLabel(o, loc); return isAr ? ar(tx) : tx; };
    let body;
    if (q.type === "mcq") {
      const multi = q.multi === true, sel = new Set();
      body = h("div", { class: "opts" }, (q.options || []).map(o => { const b = h("button", { type: "button", "aria-pressed": "false", onclick: () => {
        if (!multi) { sel.clear(); body.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", "false")); }
        sel.has(o.id) ? sel.delete(o.id) : sel.add(o.id); b.setAttribute("aria-pressed", sel.has(o.id) ? "true" : "false"); b.style.background = sel.has(o.id) ? "var(--glacier)" : "";
        body.querySelectorAll("button").forEach(x => { if (x !== b && !multi) x.style.background = ""; });
        answers[q.id] = multi ? [...sel] : [...sel][0]; } }, label(o)); return b; }));
      if (multi) head.push(h("small", { class: "muted" }, t("on.pickMany")));
    } else if (q.type === "truefalse") {
      body = h("div", { class: "row" }, [[true, "on.true"], [false, "on.false"]].map(([v, k]) => h("button", { type: "button", "aria-pressed": "false", onclick: e => { answers[q.id] = v; body.querySelectorAll("button").forEach(x => { x.setAttribute("aria-pressed", "false"); x.style.background = ""; }); e.currentTarget.setAttribute("aria-pressed", "true"); e.currentTarget.style.background = "var(--glacier)"; } }, t(k))));
    } else if (q.type === "gap") {
      body = h("input", { type: "text", dir: "auto", lang: "ar", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": t("on.typeHere"), oninput: e => { answers[q.id] = e.target.value; } });
    } else if (q.type === "matching") {
      const m = (answers[q.id] = {});
      body = h("div", {}, (q.left || []).map(l => { const sel = h("select", { onchange: e => { e.target.value ? (m[l.id] = e.target.value) : delete m[l.id]; } }, h("option", { value: "" }, t("on.pick")), (q.right || []).map(r => h("option", { value: r.id }, loc(r.text))));
        return h("div", { class: "row sb", style: "margin:.4rem 0" }, h("span", {}, label(l)), sel); }));
    } else if (q.type === "ordering") {
      const seqIds = (answers[q.id] = []);
      const draw = () => { const used = new Set(seqIds);
        fill(body, h("div", { class: "row", style: "min-height:56px;border:2px dashed var(--line);border-radius:14px;padding:.4rem" }, seqIds.map(id => { const tk = q.tokens.find(x => x.id === id); return btn(loc(tk.text), () => { seqIds.splice(seqIds.indexOf(id), 1); draw(); }, "gold"); })),
          h("div", { class: "row", style: "margin-top:.5rem" }, q.tokens.filter(tk => !used.has(tk.id)).map(tk => btn(loc(tk.text), () => { seqIds.push(tk.id); draw(); })), seqIds.length ? btn(t("on.clear"), () => { seqIds.length = 0; draw(); }) : null)); };
      body = h("div", {}); draw();
    } else {
      body = [h("textarea", { rows: 5, maxlength: q.maxLength || 2000, dir: "auto", "aria-label": t("on.typeHere"), oninput: e => { answers[q.id] = e.target.value; } }),
        q.type === "speaking" ? h("p", { class: "note" }, t("on.speakNote")) : null];
    }
    box.append(...head.filter(Boolean), ...[].concat(body).filter(Boolean)); return box;
  }
  async function onlineQuiz() {
    if (!currentSession()) return go("onlineLogin", { mode: "signin" });
    const { assessmentId } = env.ctx(); const n = ++seq; loading("onlineQuiz");
    try {
      const r = await api("start-assessment", { assessmentId });
      if (!mine("onlineQuiz", n)) return;
      if (r.timedOut) return shell([h("h1", {}, t("on.assess")), h("p", { class: "note" }, r.message), btn(t("on.toCourse"), () => go("onlineHome"), "primary")]);
      const offset = r.nowMs - Date.now(), answers = {}; let sent = false;
      const clock = h("strong", { role: "timer", "aria-live": "off" });
      const submit = async () => {
        if (sent) return; sent = true; stopTimer();
        try { const res = await api("submit-assessment", { assessmentId, answers }); if (mine("onlineQuiz", n)) showResult(res, r); }
        catch (e) { sent = false; if (e instanceof CloudError && e.code === "signin") return go("onlineLogin", { mode: "signin" }); flash(errText(e)); }
      };
      stopTimer();
      if (r.deadlineMs) { const tick = () => { const left = r.deadlineMs - (Date.now() + offset); const [m, s] = mmss(left); clock.textContent = t("on.timeLeft", { m, s }); if (left <= 0) { stopTimer(); submit(); } };
        timer = setInterval(() => { if (env.view() !== "onlineQuiz") return stopTimer(); tick(); }, 1000); tick(); }
      shell([h("div", { class: "row sb" }, btn("← " + t("on.toCourse"), () => { stopTimer(); go("onlineHome"); }), langToggle()),
        h("h1", {}, text(r.title)), h("div", { class: "row sb" }, h("span", { class: "badge" }, t("on.passMark", { n: r.passMark })), r.deadlineMs ? clock : null),
        r.questions.map((q, i) => h("div", {}, h("small", { class: "muted" }, t("on.question", { n: i + 1 })), questionWidget(q, answers))),
        h("div", { class: "row", style: "margin-top:1rem" }, btn(t("on.submit"), submit, "primary"))]);
    } catch (e) { if (mine("onlineQuiz", n)) failed(e, "onlineQuiz"); }
  }
  function showResult(res, start) {
    const qs = new Map(start.questions.map(q => [q.id, q]));
    const ans = (q, a) => { if (!q || !a) return ""; const word = id => { const o = (q.options || []).find(x => x.id === id); return o ? loc(o.text) : id; };
      if (q.type === "mcq") return [].concat(a.correct).map(word).join(", "); if (q.type === "truefalse") return t(a.correct ? "on.true" : "on.false"); if (q.type === "gap") return (a.accepted || []).join(" / "); return ""; };
    shell([h("h1", {}, t("on.assess")),
      h("div", { class: "card" }, h("h2", {}, res.pendingReview ? t("on.assess.pending") : res.passed ? t("on.passedMsg", { n: res.pct }) : t("on.failedMsg", { n: res.pct, p: res.passMark })),
        res.message ? h("p", { class: "note" }, res.message) : null,
        res.attemptsAllowed ? h("small", { class: "muted" }, t("on.attemptOf", { a: res.attemptsUsed, m: res.attemptsAllowed })) : null),
      Object.entries(res.feedback).map(([id, f]) => { const q = qs.get(id), a = ans(q, f.answer);
        return h("div", { class: "card" }, h("strong", {}, (f.pending ? "⏳ " : f.correct ? "✅ " : "❌ ")), q ? text(q.prompt || q.promptAr || "") : null,
          a ? h("p", { class: "muted" }, t("on.answer") + ": ", /[\u0600-\u06FF]/.test(a) ? ar(a) : a) : null, f.explanation ? h("p", {}, f.explanation) : null); }),
      h("div", { class: "row" }, !res.passed && !res.pendingReview ? btn(t("on.tryAgain"), () => go("onlineQuiz", { assessmentId: start.assessmentId || env.ctx().assessmentId }), "gold") : null, btn(t("on.toCourse"), () => go("onlineHome"), "primary"))]);
  }

  env.questionWidget = questionWidget; env.lessonBody = lessonBody;   // the quiz builder previews questions with the same widgets learners get
  return { onlineLogin, onlineHome, onlineLesson, onlineQuiz, ...initAdmin(env) };
}
