// Admin / teacher screens for the online course: who has access, students, content publishing, lesson import.
// Staff only. The database enforces this too (row level security), so these screens cannot be used to bypass anything.
// English only for now (the learner screens are bilingual).
import { rest, rpc, getMe, api, signOut, currentSession, CloudError } from "./cloud.js";
import { TABS, canEdit, buildImport, grantId, chunk, summarizeProgress } from "./online-admin-logic.js";
import { formatStudyTime, fill } from "./online-logic.js";
import { initQuizTab } from "./online-quiz-admin.js";
import { initMarkingTab } from "./online-marking-admin.js";
import { initLessonTab } from "./online-lesson-admin.js";

export function initAdmin(env) {
  const { h, btn, shell, go, flash, langToggle } = env;
  let seq = 0;
  const live = n => n === seq && env.view() === "onlineAdmin";
  const now = () => new Date().toISOString();
  const q = v => encodeURIComponent(v);
  const say = e => (e instanceof CloudError ? (e.code === "network" ? "No internet connection." : e.code === "denied" ? "Your role is not allowed to do this." : /duplicate key/i.test(e.message) ? "That id is already used. Choose a different one." : /Could not find the function|schema cache/i.test(e.message) ? "The database needs its latest update: run 0004_lesson_workflow.sql in the Supabase SQL Editor (see docs/supabase-setup.md)." : /^not allowed$/i.test(e.message) ? "Your role is not allowed to do this." : e.message) : "Something went wrong.");
  const fail = e => { if (e instanceof CloudError && e.code === "signin") return go("onlineLogin", { mode: "signin" }); flash(say(e)); };
  const card = (...k) => h("section", { class: "card" }, ...k);
  const pill = (s, cls = "badge") => h("span", { class: cls }, s);
  const when = ms => (ms ? new Date(ms).toLocaleDateString() : "never");
  const mkInput = (a = {}) => h("input", a);

  async function onlineAdmin() {
    if (!currentSession()) return go("onlineLogin", { mode: "signin" });
    const n = ++seq;
    shell([h("p", { class: "muted", role: "status" }, "Loading…")]);
    let me;
    try { me = await getMe(); } catch (e) { if (e instanceof CloudError && e.code === "signin") return go("onlineLogin", { mode: "signin" }); return shell([h("p", { class: "note", role: "alert" }, say(e)), btn("Back", () => go("onlineHome"))]); }
    if (!live(n)) return;
    const allowed = TABS[me && me.role]; if (!allowed) return go("onlineHome");
    const tab = allowed.includes((env.ctx() || {}).tab) ? env.ctx().tab : allowed[0];
    const box = h("div", {}, h("p", { class: "muted", role: "status" }, "Loading…"));
    const label = { access: "Access", students: "Students", content: "Content", quizzes: "Quizzes", lessons: "Lessons", marking: "Marking", import: "Import" };
    shell([h("div", { class: "row sb" }, h("small", { class: "muted", dir: "ltr" }, `${me.email || ""} · ${me.role}`), btn("Sign out", async () => { await signOut(); go(env.hasProfile() ? "home" : "profiles"); })),
      h("div", { class: "row sb" }, h("h1", {}, "Online course admin"), langToggle()),
      h("div", { class: "row", role: "tablist" }, allowed.map(k => h("button", { type: "button", role: "tab", "aria-selected": k === tab ? "true" : "false", "aria-current": k === tab ? "page" : null, class: k === tab ? "primary" : "", onclick: () => go("onlineAdmin", { tab: k }) }, label[k]))),
      box]);
    try { await tabs[tab](me, box, n); } catch (e) { if (live(n)) { if (e instanceof CloudError && e.code === "signin") return go("onlineLogin", { mode: "signin" }); fill(box, h("p", { class: "note", role: "alert" }, say(e))); } }
  }
  const refresh = tab => go("onlineAdmin", { tab });
  const act = async (fn, tab, ok) => { try { await fn(); if (ok) flash(ok); refresh(tab); } catch (e) { if (e instanceof CloudError && e.code === "signin") return go("onlineLogin", { mode: "signin" }); flash(say(e)); } };

  // ------------------------------------------------------------------ Access
  async function access(me, box, n) {
    const [sr, grants, students, levels] = await Promise.all([
      rest("app_settings?key=eq.arabic&select=value"), rest("access_grants?select=*&order=updated_at.desc"),
      rest("profiles?select=id,full_name,email,class_id&role=eq.student&order=full_name.asc&limit=500"), rest("levels?select=id,title&order=sort_order.asc").catch(() => [])]);
    if (!live(n)) return;
    const s = (sr && sr[0] && sr[0].value) || { enabled: false, mode: "restricted" }, admin = canEdit(me.role, "settings");
    const on = h("input", { type: "checkbox", id: "ae", checked: s.enabled === true, disabled: !admin });
    const mode = h("select", { id: "am", disabled: !admin }, ["restricted", "enrolment", "free"].map(m => h("option", { value: m, selected: s.mode === m }, { restricted: "Restricted: only people I approve", enrolment: "Enrolment: only enrolled people I approve", free: "Free: everyone who signs up" }[m])));
    const who = id => { const p = students.find(x => x.id === id); return p ? `${p.full_name || "(no name)"} · ${p.email || ""}` : id; };

    const kind = h("select", { id: "gk" }, h("option", { value: "user" }, "One student"), h("option", { value: "class" }, "A whole class"));
    const stu = h("select", { id: "gs" }, students.map(p => h("option", { value: p.id }, `${p.full_name || "(no name)"} · ${p.email || ""}`)));
    const cls = mkInput({ id: "gc", placeholder: "class id, e.g. jss-1", hidden: true, maxlength: 80 });
    kind.addEventListener("change", () => { stu.hidden = kind.value === "class"; cls.hidden = kind.value !== "class"; });
    const all = h("input", { type: "checkbox", id: "ga", checked: true });
    const picks = levels.map(l => ({ l, c: h("input", { type: "checkbox", disabled: true }) }));
    all.addEventListener("change", () => picks.forEach(x => { x.c.disabled = all.checked; }));
    const add = () => act(async () => {
      const target = kind.value === "class" ? cls.value.trim() : stu.value;
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(target)) throw new CloudError("Choose a student, or type a class id using letters, numbers, - and _ only.", "server");
      const ids = all.checked ? ["*"] : picks.filter(x => x.c.checked).map(x => x.l.id);
      if (!ids.length) throw new CloudError("Pick at least one level, or tick All levels.", "server");
      await rest("access_grants?on_conflict=id", { method: "POST", body: { id: grantId(kind.value, target), kind: kind.value, target_id: target, level_ids: ids, revoked: false, updated_at: now() }, prefer: "resolution=merge-duplicates,return=minimal" });
    }, "access", "Access saved.");

    fill(box, 
      card(h("h2", {}, "Programme"), h("div", { class: "row" }, on, h("label", { for: "ae", style: "margin:0" }, "Online Arabic course is ON")), h("label", { for: "am" }, "Who may join"), mode,
        h("p", { class: "note" }, "Restricted and Enrolment both need an approval below; Free lets every account that signs up in."),
        admin ? btn("Save", () => act(() => rest("app_settings?key=eq.arabic", { method: "PATCH", body: { value: { enabled: on.checked, mode: mode.value }, updated_at: now() }, prefer: "return=minimal" }), "access", "Saved."), "primary") : h("small", { class: "muted" }, "Only an administrator can change this.")),
      card(h("h2", {}, "Give access"), h("label", { for: "gk" }, "Give access to"), kind, stu, cls,
        h("div", { class: "row", style: "margin-top:.6rem" }, all, h("label", { for: "ga", style: "margin:0" }, "All levels")),
        picks.length ? h("div", {}, picks.map(x => h("div", { class: "row" }, x.c, h("span", {}, x.l.title)))) : h("small", { class: "muted" }, "Only administrators can choose single levels."),
        h("div", { class: "row", style: "margin-top:.8rem" }, btn("Give access", add, "primary"))),
      card(h("h2", {}, `Approved (${grants.length})`), grants.length ? grants.map(g => h("div", { class: "row sb", style: "padding:.4rem 0;border-top:1px solid var(--line)" },
        h("span", {}, g.kind === "class" ? `Class ${g.target_id}` : who(g.target_id), h("br"), h("small", { class: "muted" }, `${g.level_ids.includes("*") ? "All levels" : g.level_ids.join(", ")}${g.revoked ? " · REVOKED" : ""}`)),
        h("span", { class: "row" },
          btn(g.revoked ? "Restore" : "Revoke", () => act(() => rest(`access_grants?id=eq.${q(g.id)}`, { method: "PATCH", body: { revoked: !g.revoked, updated_at: now() }, prefer: "return=minimal" }), "access", g.revoked ? "Restored." : "Revoked.")),
          btn("Remove", () => act(() => rest(`access_grants?id=eq.${q(g.id)}`, { method: "DELETE", prefer: "return=minimal" }), "access", "Removed."), "danger")))) : h("p", { class: "muted" }, "Nobody has been approved yet.")));
  }

  // ------------------------------------------------------------------ Students
  async function students(me, box, n) {
    const [people, progress, grants] = await Promise.all([rest("profiles?select=id,full_name,email,role,class_id,active&order=created_at.desc&limit=300"),
      rest("progress?select=user_id,data,updated_at&limit=1000"), rest("access_grants?select=id,revoked&kind=eq.user")]);
    if (!live(n)) return;
    const prog = new Map(progress.map(p => [p.user_id, summarizeProgress(p)])), grant = new Map(grants.map(g => [g.id, g]));
    const list = h("div", {}), search = mkInput({ type: "search", placeholder: "Search name, email or class", "aria-label": "Search students" });
    const draw = () => {
      const term = search.value.trim().toLowerCase();
      const rows = people.filter(p => !term || [p.full_name, p.email, p.class_id].some(x => String(x || "").toLowerCase().includes(term)));
      fill(list, h("small", { class: "muted" }, `${rows.length} of ${people.length} accounts`), rows.map(p => {
        const s = prog.get(p.id) || summarizeProgress(null), g = grant.get("user_" + p.id), has = g && !g.revoked, editor = h("div", {});
        const edit = () => { if (editor.children.length) return fill(editor, );
          const role = h("select", {}, ["student", "teacher", "content_editor", "admin"].map(r => h("option", { value: r, selected: p.role === r }, r))), cl = mkInput({ value: p.class_id || "", placeholder: "class id", maxlength: 80 }), ac = h("input", { type: "checkbox", checked: p.active });
          fill(editor, h("label", {}, "Role"), role, h("label", {}, "Class"), cl, h("div", { class: "row", style: "margin-top:.6rem" }, ac, h("span", {}, "Account active")),
            h("div", { class: "row", style: "margin-top:.6rem" }, btn("Save changes", () => act(() => api("admin-set-profile", { uid: p.id, ...(role.value !== p.role ? { role: role.value } : {}), ...(cl.value.trim() !== (p.class_id || "") ? { classId: cl.value.trim() } : {}), ...(ac.checked !== p.active ? { active: ac.checked } : {}) }), "students", "Saved."), "primary")));
        };
        return card(h("div", { class: "row sb" }, h("strong", {}, p.full_name || "(no name)"), h("span", { class: "row" }, pill(p.role), p.class_id ? pill("class " + p.class_id) : null, p.active ? null : pill("inactive"))),
          h("small", { class: "muted", dir: "ltr" }, p.email || ""),
          p.role === "student" ? h("p", {}, `${s.lessons} lessons · ${formatStudyTime(s.seconds)} · ${s.passed} assessments passed · last active ${when(s.lastMs)}`) : null,
          p.role === "student" && canEdit(me.role, "grants") ? s.failed.map(id => h("div", { class: "row sb" }, h("small", { class: "muted" }, `Not passed: ${id}`), btn("Give fresh attempts", () => act(() => api("reset-assessment", { uid: p.id, assessmentId: id }), "students", "Attempts reset.")))) : null,
          h("div", { class: "row" }, p.role === "student" && canEdit(me.role, "grants") ? (has ? btn("Revoke access", () => act(() => rest(`access_grants?id=eq.${q("user_" + p.id)}`, { method: "PATCH", body: { revoked: true, updated_at: now() }, prefer: "return=minimal" }), "students", "Access revoked.")) :
            btn("Give access", () => act(() => rest("access_grants?on_conflict=id", { method: "POST", body: { id: "user_" + p.id, kind: "user", target_id: p.id, level_ids: ["*"], revoked: false, updated_at: now() }, prefer: "resolution=merge-duplicates,return=minimal" }), "students", "Access given."), "gold")) : null,
            canEdit(me.role, "profiles") ? btn("Edit account", edit) : null), editor);
      }));
    };
    search.addEventListener("input", draw); draw();
    fill(box, search, list);
  }

  // ------------------------------------------------------------------ Content (publishing)
  let confirmFor = "";
  async function content(me, box, n) {
    const [levels, lessons] = await Promise.all([rest("levels?select=id,title,sort_order,published,level_items(id,type,title,position)&order=sort_order.asc"), rest("lessons?select=id,published,review:content->>review&limit=1000")]);
    if (!live(n)) return;
    const les = new Map(lessons.map(l => [l.id, l])), edit = canEdit(me.role, "publish");
    const setLessons = (ids, published) => Promise.all(chunk(ids, 50).map(c => rpc("lesson_set_visible", { p_ids: c, p_visible: published })));
    if (!levels.length) return fill(box, card(h("p", {}, "No course content yet. Open the Import tab to load the app's lessons into the online course.")));
    fill(box, h("p", { class: "note" }, "Nothing reaches learners until its level AND its lessons are published. Only an administrator can publish. The built-in lessons are marked unreviewed: have an Arabic teacher check them first. Edit lesson text in the Lessons tab."),
      levels.map(l => {
        const items = [...l.level_items].filter(i => i.type === "lesson").sort((a, b) => a.position - b.position), ids = items.map(i => i.id);
        const pub = ids.filter(i => les.get(i) && les.get(i).published).length, unrev = ids.filter(i => { const r = les.get(i); return r && !r.published && r.review === "unreviewed"; }).length;
        const key = "pub:" + l.id;
        return card(h("div", { class: "row sb" }, h("h2", {}, l.title), h("label", { class: "row", style: "margin:0" }, h("input", { type: "checkbox", checked: l.published, disabled: !edit,
            onchange: e => act(() => rest(`levels?id=eq.${q(l.id)}`, { method: "PATCH", body: { published: e.target.checked }, prefer: "return=minimal" }), "content", e.target.checked ? "Level published." : "Level hidden.") }), "Level published")),
          h("p", { class: "muted" }, `${pub} of ${ids.length} lessons published${unrev ? ` · ${unrev} unreviewed` : ""}`),
          edit ? h("div", { class: "row" },
            btn(confirmFor === key ? `Confirm: publish ${ids.length - pub}${unrev ? ` (${unrev} unreviewed)` : ""}` : "Publish all lessons", () => { if (confirmFor !== key) { confirmFor = key; return refresh("content"); } confirmFor = ""; act(() => setLessons(ids, true), "content", "Lessons published."); }, confirmFor === key ? "gold" : ""),
            btn("Unpublish all", () => act(() => setLessons(ids, false), "content", "Lessons hidden."))) : null,
          h("details", {}, h("summary", {}, "Lessons"), items.map(i => { const r = les.get(i.id) || {}; return h("div", { class: "row sb", style: "padding:.3rem 0;border-top:1px solid var(--line)" },
            h("span", {}, i.title, r.review === "unreviewed" ? h("small", { class: "muted" }, "  · unreviewed") : null),
            h("input", { type: "checkbox", "aria-label": "Published: " + i.title, checked: !!r.published, disabled: !edit || !les.has(i.id), onchange: e => act(() => setLessons([i.id], e.target.checked), "content") })); })));
      }));
  }

  // ------------------------------------------------------------------ Import
  async function importer(me, box, n) {
    const r = buildImport(env.lessons());
    const out = h("div", {}), run = h("button", { type: "button", class: "primary" }, "Import / update lessons");
    run.addEventListener("click", async () => {
      run.disabled = true; const log = s => out.append(h("p", { role: "status" }, s));
      try {
        fill(out, ); log("Saving levels…");
        await rest("levels?on_conflict=id", { method: "POST", body: r.levels, prefer: "resolution=merge-duplicates,return=minimal" });
        let done = 0; for (const c of chunk(r.items, 100)) { await rest("level_items?on_conflict=level_id,id", { method: "POST", body: c, prefer: "resolution=merge-duplicates,return=minimal" }); done += c.length; }
        log(`Course outline saved (${done} items). Saving lesson text…`);
        const tot = { created: 0, drafted: 0, unchanged: 0 };
        for (const c of chunk(r.lessons, 15)) { const x = await rpc("lessons_import", { p_rows: c }); for (const k of Object.keys(tot)) tot[k] += (x && x[k]) || 0; }
        log(`Done: ${tot.created} new lessons added (hidden), ${tot.drafted} changed lessons saved as drafts to review in the Lessons tab, ${tot.unchanged} already up to date.`); out.append(btn("Go to Content", () => refresh("content"), "gold"));
      } catch (e) { out.append(h("p", { class: "note", role: "alert" }, "Stopped: " + say(e) + " You can run the import again safely.")); }
      run.disabled = false;
    });
    fill(box, card(h("h2", {}, "Import the app's lessons"),
      h("p", {}, `Found ${r.lessons.length} lessons: ` + (Object.entries(r.perLevel).map(([k, v]) => `${v} ${k}`).join(", ") || "none") + "."),
      h("p", { class: "note" }, "New lessons are added hidden and nothing reaches learners until an administrator publishes them in the Content tab. Running this again never overwrites live text: any lesson that differs from the app's built-in copy becomes a draft you can review."),
      r.problems.length ? h("div", { class: "note", role: "alert" }, r.problems.map(p => h("p", {}, p))) : null,
      canEdit(me.role, "content") ? run : h("small", { class: "muted" }, "Your role cannot import."), out));
  }

  const quizzes = initQuizTab({ env, h, btn, go, flash, live, card, pill, q, fail });
  const marking = initMarkingTab({ env, h, btn, go, flash, live, card, pill, fail });
  const lessonsTab = initLessonTab({ env, h, btn, go, flash, live, card, pill, q, fail });
  const tabs = { access, students, marking, content, lessons: lessonsTab, quizzes, import: importer };
  return { onlineAdmin };
}
