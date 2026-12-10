// Lesson editor screens (admin and content editor): form-based editing, drafts, review, publishing and version history.
// Learners keep seeing the LIVE version until an administrator publishes a draft. English only for now.
import { rest, rpc } from "./cloud.js";
import { fill } from "./online-logic.js";
import { clone, newLesson, newPractice, bi, optionIsPair, optionText, setOptionText, validateLesson, changedFields, tidy } from "./lesson-edit-logic.js";
import { slugId } from "./quiz-logic.js";
import { canEdit } from "./online-admin-logic.js";

export function initLessonTab(kit) {
  const { env, h, btn, go, flash, live, card, pill, q, fail } = kit;
  const open = id => go("onlineAdmin", { tab: "lessons", lessonId: id });
  const listBack = () => go("onlineAdmin", { tab: "lessons" });
  const field = (label, input, hint) => h("div", {}, h("label", {}, label), input, hint ? h("small", { class: "muted" }, hint) : null);
  const when = s => (s ? new Date(s).toLocaleString() : "");

  // ------------------------------------------------------------------ list
  async function list(me, box, n) {
    const [levels, rows] = await Promise.all([rest("levels?select=id,title,sort_order,level_items(id,type,title,position)&order=sort_order.asc"),
      rest("lessons?select=id,published,version,draft_status,draft_updated_at,review:content->>review,title:content->title->>en&limit=1000")]);
    if (!live(n)) return;
    const by = new Map(rows.map(r => [r.id, r])), placed = new Set(levels.flatMap(l => (l.level_items || []).map(i => i.id)));
    const search = h("input", { type: "search", placeholder: "Search lessons", "aria-label": "Search lessons" });
    const filter = h("select", { "aria-label": "Show" }, [["all", "All lessons"], ["draft", "With unpublished changes"], ["in_review", "Waiting for review"], ["hidden", "Hidden from learners"]].map(([v, l]) => h("option", { value: v }, l)));
    const out = h("div", {});
    const status = r => [pill(r.published ? `Live v${r.version}` : `Hidden v${r.version}`), r.draft_status === "in_review" ? pill("In review", "badge") : r.draft_status === "draft" ? pill("Draft") : null, r.review === "unreviewed" ? pill("unreviewed") : null];
    const row = (id, title) => { const r = by.get(id); if (!r) return null;
      const term = search.value.trim().toLowerCase(), f = filter.value;
      if (term && !`${title} ${id}`.toLowerCase().includes(term)) return null;
      if (f === "draft" && r.draft_status === "none") return null; if (f === "in_review" && r.draft_status !== "in_review") return null; if (f === "hidden" && r.published) return null;
      return h("div", { class: "row sb", style: "padding:.4rem 0;border-top:1px solid var(--line)" }, h("span", {}, title || id, h("br"), h("span", { class: "row" }, status(r))), btn("Edit", () => open(id), "primary")); };
    const draw = () => fill(out, levels.map(l => { const items = [...(l.level_items || [])].filter(i => i.type === "lesson").sort((a, b) => a.position - b.position).map(i => row(i.id, i.title)).filter(Boolean);
        return items.length ? card(h("h3", {}, l.title), items) : null; }),
      (() => { const loose = rows.filter(r => !placed.has(r.id)).map(r => row(r.id, r.title)).filter(Boolean); return loose.length ? card(h("h3", {}, "Not in any level"), loose) : null; })());
    search.addEventListener("input", draw); filter.addEventListener("change", draw); draw();
    fill(box, h("div", { class: "row sb" }, h("h2", {}, `Lessons (${rows.length})`), btn("＋ New lesson", () => open("new"), "gold")), search, filter, out);
  }

  // ------------------------------------------------------------------ editor
  async function editor(me, box, n, lessonId) {
    const isNew = lessonId === "new", isAdmin = canEdit(me.role, "publish");
    const levels = await rest("levels?select=id,title,level_items(id,position)&order=sort_order.asc");
    const [rows, versions] = isNew ? [[], []] : await Promise.all([rest(`lessons?id=eq.${q(lessonId)}&select=id,content,draft,draft_status,draft_by,draft_updated_at,published,version`),
      rest(`lesson_versions?lesson_id=eq.${q(lessonId)}&select=version,note,created_at&order=version.desc&limit=30`)]);
    if (!live(n)) return;
    const row = rows[0];
    if (!isNew && !row) return fill(box, card(h("p", { class: "note", role: "alert" }, "That lesson was not found."), btn("Back to lessons", listBack)));
    const L = isNew ? newLesson("") : clone(row.draft || row.content);
    const lid = { v: isNew ? "" : lessonId }, msg = h("div", { role: "alert" }), preview = h("div", {});
    let idTouched = false, confirm = "", levelSel = null;
    const problems = () => validateLesson(L, { id: lid.v, isNew });
    const show = list => { fill(msg, list.length ? h("div", { class: "note" }, h("strong", {}, "Fix these first:"), list.map(p => h("p", {}, p))) : null); return list.length === 0; };
    const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return false; [arr[i], arr[j]] = [arr[j], arr[i]]; return true; };
    const ctl = (arr, i, redraw, min = 0) => h("span", { class: "row" }, btn("↑", () => { if (move(arr, i, -1)) redraw(); }), btn("↓", () => { if (move(arr, i, 1)) redraw(); }), btn("✕", () => { if (arr.length > min) { arr.splice(i, 1); redraw(); } }));
    const ta = (v, label, set, rtl, rows = 3) => h("textarea", { rows, dir: rtl ? "rtl" : "auto", lang: rtl ? "ar" : null, "aria-label": label, oninput: e => set(e.target.value) }, v || "");
    const inp = (v, label, set, rtl, ph) => h("input", { value: v || "", dir: rtl ? "rtl" : "auto", lang: rtl ? "ar" : null, placeholder: ph || "", "aria-label": label, oninput: e => set(e.target.value) });

    // generic English/Arabic list (objectives, explanation)
    const biList = (title, arr, tag, rows) => { const wrap = h("div", {});
      const draw = () => fill(wrap, arr.map((it, i) => h("div", { class: "card" }, h("div", { class: "row sb" }, h("small", { class: "muted" }, `${tag} ${i + 1}`), ctl(arr, i, draw)),
          ta(it.en, `${tag} ${i + 1} English`, v => { it.en = v; }, false, rows), ta(it.ar, `${tag} ${i + 1} Arabic`, v => { it.ar = v; }, true, rows))),
        btn(`＋ Add ${tag.toLowerCase()}`, () => { arr.push(bi()); draw(); }));
      draw(); return card(h("h3", {}, title), wrap); };

    const examples = () => { const wrap = h("div", {}), arr = L.examples;
      const draw = () => fill(wrap, arr.map((x, i) => h("div", { class: "card" }, h("div", { class: "row sb" }, h("small", { class: "muted" }, `Example ${i + 1}`), ctl(arr, i, draw)),
          inp(x.ar, `Example ${i + 1} Arabic`, v => { x.ar = v; }, true, "Arabic (with vowel marks)"), inp(x.tr, `Example ${i + 1} transliteration`, v => { x.tr = v; }, false, "Transliteration"), inp(x.en, `Example ${i + 1} meaning`, v => { x.en = v; }, false, "Meaning in English"))),
        btn("＋ Add example", () => { arr.push({ ar: "", tr: "", en: "" }); draw(); }));
      draw(); return card(h("h3", {}, "Examples"), wrap); };

    const practice = () => { const wrap = h("div", {}), arr = L.practice;
      const card1 = (p, i, redraw) => { const body = h("div", {});
        const drawOpts = () => fill(body, h("label", {}, "Options (select the correct one)"), p.options.map((o, k) => h("div", { class: "row", style: "margin:.25rem 0" },
            h("input", { type: "radio", name: "pa-" + p.id + i, style: "width:auto;min-height:0", checked: p.answer === k, "aria-label": `Practice ${i + 1} option ${k + 1} is correct`, onchange: () => { p.answer = k; } }),
            optionIsPair(o) ? [inp(o.text.en, `Practice ${i + 1} option ${k + 1} English`, v => { o.text.en = v; }, false, "English"), inp(o.text.ar, `Practice ${i + 1} option ${k + 1} Arabic`, v => { o.text.ar = v; }, true, "Arabic")]
              : [inp(optionText(o), `Practice ${i + 1} option ${k + 1} text`, v => setOptionText(o, v), o.ar === true), h("label", { class: "row", style: "margin:0" }, h("input", { type: "checkbox", style: "width:auto;min-height:0", checked: o.ar === true, "aria-label": `Practice ${i + 1} option ${k + 1} is Arabic`, onchange: e => { o.ar = e.target.checked; drawOpts(); } }), "Arabic")],
            p.options.length > 2 ? btn("✕", () => { p.options.splice(k, 1); if (p.answer === k) p.answer = 0; else if (p.answer > k) p.answer--; drawOpts(); }) : null)),
          p.options.length < 6 ? btn("＋ Add option", () => { p.options.push({ text: "", ar: false }); drawOpts(); }) : null);
        drawOpts();
        return h("div", { class: "card" }, h("div", { class: "row sb" }, h("small", { class: "muted" }, `Practice ${i + 1}`), ctl(arr, i, redraw)),
          field("Question (English)", inp(p.prompt && p.prompt.en, `Practice ${i + 1} question English`, v => { (p.prompt ||= bi()).en = v; })),
          field("Question in Arabic (optional)", inp(p.promptAr, `Practice ${i + 1} question Arabic`, v => { p.promptAr = v; }, true)), body,
          field("Explanation shown after answering (English)", ta(p.explanation && p.explanation.en, `Practice ${i + 1} explanation English`, v => { (p.explanation ||= bi()).en = v; }, false, 2))); };
      const draw = () => fill(wrap, arr.map((p, i) => card1(p, i, draw)), btn("＋ Add practice question", () => { arr.push(newPractice(arr.map(x => x.id))); draw(); }));
      draw(); return card(h("h3", {}, "Practice questions"), h("small", { class: "muted" }, "For learning only; they never affect progress. Graded work belongs in Quizzes."), wrap); };

    // ---- actions
    const persist = async () => { if (!show(problems())) return false;
      if (isNew) {
        const lv = levels.find(l => l.id === levelSel.value) || levels[0]; if (!lv) throw new Error("Create a level first (import the lessons).");
        const clean = tidy(L); await rpc("lesson_create", { p_id: lid.v, p_content: clean });
        await rest("level_items?on_conflict=level_id,id", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: { level_id: lv.id, id: lid.v, position: Math.max(0, ...(lv.level_items || []).map(i => i.position)) + 1, type: "lesson", title: clean.title.en || clean.title.ar, min_seconds: Math.min(600, Math.round(clean.minutes * 60 * 0.25)) } });
        return "created";
      }
      await rpc("lesson_save_draft", { p_id: lid.v, p_content: tidy(L) }); return "saved"; };
    const run = async (fn, done, then) => { try { const r = await fn(); if (r === false) return; flash(done); then ? then() : open(lid.v); } catch (e) { fail(e); } };
    const saveDraft = () => run(persist, isNew ? "Lesson created (hidden until published)." : "Draft saved. Learners still see the live version.");
    const submit = () => run(async () => { const r = await persist(); if (r === false) return false; if (r === "saved") await rpc("lesson_submit_review", { p_id: lid.v }); }, isNew ? "Lesson created." : "Submitted for review.");
    const note = h("input", { placeholder: "What changed? (optional)", maxlength: 300, "aria-label": "Publish note" });
    const reviewed = h("input", { type: "checkbox", checked: true, style: "width:auto;min-height:0", "aria-label": "Mark as reviewed" });
    const publish = () => run(async () => { if (reviewed.checked) L.review = "reviewed"; const r = await persist(); if (r === false) return false; if (r === "saved") await rpc("lesson_publish", { p_id: lid.v, p_note: note.value }); }, "Published. Learners now see this version.");
    const discard = () => { if (confirm !== "discard") { confirm = "discard"; return go("onlineAdmin", { tab: "lessons", lessonId, confirm }); } run(() => rpc("lesson_discard_draft", { p_id: lid.v }), "Draft discarded."); };
    confirm = (env.ctx() || {}).confirm || "";
    const doPreview = () => { if (!show(problems())) return fill(preview);
      fill(preview, card(h("h3", {}, "Preview"), h("p", { class: "note" }, "This is how learners will see the lesson. Nothing here is saved."), h("h2", {}, tidy(L).title.en || tidy(L).title.ar), ...env.lessonBody(tidy(L)))); };

    // ---- cards
    const idIn = h("input", { value: lid.v, dir: "ltr", maxlength: 80, disabled: !isNew, "aria-label": "Lesson id", oninput: e => { idTouched = true; lid.v = e.target.value.trim(); } });
    const titleEn = inp(L.title.en, "Lesson title (English)", v => { L.title.en = v; if (isNew && !idTouched) { lid.v = slugId(v); idIn.value = lid.v; } });
    const draftLine = !row ? "" : row.draft ? `Unpublished changes ${row.draft_status === "in_review" ? "are waiting for review" : "saved as a draft"} (${when(row.draft_updated_at)}). They differ from the live lesson in: ${changedFields(row.content, row.draft).join(", ") || "nothing"}.` : "No unpublished changes.";
    const status = isNew ? card(h("h2", {}, "New lesson"), h("p", { class: "muted" }, "It is created hidden. An administrator publishes it when it is ready.")) :
      card(h("h2", {}, "Edit lesson"), h("div", { class: "row" }, pill(row.published ? `Live · version ${row.version}` : `Hidden · version ${row.version}`), row.draft_status === "in_review" ? pill("In review") : row.draft ? pill("Draft") : null),
        h("p", {}, draftLine), row.draft ? h("p", { class: "note" }, "You are editing the draft. Learners keep seeing the live version until it is published.") : h("p", { class: "note" }, "You are editing the live text. Saving creates a draft; learners keep seeing the live version until an administrator publishes it."));
    const basics = card(h("h3", {}, "Basics"), field("Title (English)", titleEn), field("Title in Arabic", inp(L.title.ar, "Lesson title (Arabic)", v => { L.title.ar = v; }, true)),
      isNew ? [field("Lesson id (letters, numbers, - and _)", idIn, "Made from the title; cannot be changed later."), field("Add to level", (levelSel = h("select", { "aria-label": "Level" }, levels.map(l => h("option", { value: l.id }, l.title)))))] : null,
      field("Minutes (how long the lesson should take)", h("input", { type: "number", min: 0, max: 240, value: String(L.minutes ?? 5), "aria-label": "Minutes", inputmode: "numeric", oninput: e => { L.minutes = Number(e.target.value); } }), "Learners must spend about a quarter of this before marking it complete."),
      field("Video link (optional, https only)", inp(L.video && L.video.url, "Video link", v => { L.video = { ...(L.video || {}), url: v }; }, false, "https://..."), "Use an embeddable link, for example a YouTube embed address."),
      field("Review status", h("select", { "aria-label": "Review status", onchange: e => { L.review = e.target.value; } }, ["unreviewed", "reviewed"].map(v => h("option", { value: v, selected: (L.review || "unreviewed") === v }, v === "reviewed" ? "Reviewed by an Arabic teacher" : "Unreviewed")))));
    L.objectives ||= []; L.explanation ||= []; L.examples ||= []; L.practice ||= [];
    const summary = card(h("h3", {}, "Summary (optional)"), field("English", ta(L.summary && L.summary.en, "Summary English", v => { (L.summary ||= bi()).en = v; }, false, 2)), field("Arabic", ta(L.summary && L.summary.ar, "Summary Arabic", v => { (L.summary ||= bi()).ar = v; }, true, 2)));
    const actions = card(h("h3", {}, "Save and publish"), h("div", { class: "row" }, btn(isNew ? "Create lesson" : "Save draft", saveDraft, "primary"), btn("Preview", doPreview),
        !isNew ? btn("Submit for review", submit) : null, !isNew && row.draft ? btn(confirm === "discard" ? "Tap again to discard" : "Discard draft", discard, "danger") : null),
      isAdmin && !isNew ? [h("div", { class: "row", style: "margin-top:.8rem" }, reviewed, h("span", {}, "Mark as reviewed when publishing")), field("Note for the history", note), h("div", { class: "row", style: "margin-top:.4rem" }, btn("Publish now", publish, "gold"))]
        : h("p", { class: "note" }, isNew ? "" : "Only an administrator can publish. Use Submit for review when this is ready."));
    const history = isNew ? null : card(h("h3", {}, "Version history"), versions.length ? versions.map(v => h("div", { class: "row sb", style: "padding:.3rem 0;border-top:1px solid var(--line)" },
      h("span", {}, `Version ${v.version}`, h("br"), h("small", { class: "muted" }, `${when(v.created_at)}${v.note ? " · " + v.note : ""}`)),
      btn("Load into draft", () => run(() => rpc("lesson_restore", { p_id: lid.v, p_version: v.version }), `Version ${v.version} loaded into the draft. Publish it to make it live.`)))) : h("p", { class: "muted" }, "No history yet."));

    fill(box, h("div", { class: "row" }, btn("← All lessons", listBack)), status, basics, biList("Objectives", L.objectives, "Objective", 2), biList("Explanation", L.explanation, "Explanation", 5), examples(), practice(), summary, msg, actions, preview, history);
  }

  return (me, box, n) => (((env.ctx() || {}).lessonId) ? editor(me, box, n, env.ctx().lessonId) : list(me, box, n));
}
