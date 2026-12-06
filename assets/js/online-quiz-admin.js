// Quiz builder screens (admin and content editor). Saves to assessments (public questions) and assessment_keys (answers, staff only).
// English only for now.
import { rest } from "./cloud.js";
import { TYPES, MANUAL, LIMITS, newQuiz, newQuestion, slugId, toDb, fromDb, validateQuiz } from "./quiz-logic.js";
import { fill } from "./online-logic.js";

export function initQuizTab(kit) {
  const { env, h, btn, go, flash, live, card, pill, q, fail } = kit;
  const open = id => go("onlineAdmin", { tab: "quizzes", quizId: id });
  const levelsQ = () => rest("levels?select=id,title,final_assessment_id,level_items(id,type,assessment_id,position,mandatory)&order=sort_order.asc");
  const field = (label, input, hint) => h("div", {}, h("label", {}, label), input, hint ? h("small", { class: "muted" }, hint) : null);
  const num = (label, value, set, hint, step = 1) => field(label, h("input", { type: "number", min: 0, step, value: String(value), "aria-label": label, inputmode: "numeric", oninput: e => set(e.target.value) }), hint);
  const placed = (levels, id) => levels.flatMap(l => [l.final_assessment_id === id ? { kind: "final", level: l } : null, ...(l.level_items || []).filter(i => i.type === "assessment" && i.assessment_id === id).map(i => ({ kind: i.mandatory ? "required" : "optional", level: l, item: i }))]).filter(Boolean);
  const where = p => `${p.level.title} (${p.kind === "final" ? "final assessment" : p.kind + " step"})`;

  // ------------------------------------------------------------------ list
  async function list(me, box, n) {
    const [rows, levels] = await Promise.all([rest("assessments?select=id,title,published,pass_mark,questions&order=title.asc"), levelsQ()]);
    if (!live(n)) return;
    fill(box, h("div", { class: "row sb" }, h("h2", {}, `Quizzes (${rows.length})`), btn("＋ New quiz", () => open("new"), "gold")),
      rows.length ? rows.map(r => { const used = placed(levels, r.id);
        return card(h("div", { class: "row sb" }, h("strong", {}, r.title), pill(r.published ? "Published" : "Draft")),
          h("small", { class: "muted" }, `${(r.questions || []).length} questions · pass mark ${r.pass_mark}% · `, used.length ? "used in " + used.map(where).join(", ") : "not attached to any level yet"),
          h("div", { class: "row", style: "margin-top:.5rem" }, btn("Edit", () => open(r.id), "primary"))); })
        : card(h("p", {}, "No quizzes yet. Create one, then attach it to a level so learners can take it.")));
  }

  // ------------------------------------------------------------------ editor
  async function editor(me, box, n, quizId) {
    const isNew = quizId === "new";
    const [rows, keys, levels, attempts] = isNew ? [[], [], await levelsQ(), []] : await Promise.all([rest(`assessments?id=eq.${q(quizId)}&select=*`), rest(`assessment_keys?assessment_id=eq.${q(quizId)}&select=answers`), levelsQ(), rest(`attempts?assessment_id=eq.${q(quizId)}&select=id&limit=1`).catch(() => [])]);
    if (!live(n)) return;
    if (!isNew && !rows[0]) return fill(box, card(h("p", { class: "note", role: "alert" }, "That quiz was not found."), btn("Back to quizzes", () => go("onlineAdmin", { tab: "quizzes" }))));
    const quiz = isNew ? newQuiz() : fromDb(rows[0], keys[0]);
    const msg = h("div", { role: "alert" }), preview = h("div", {}), qbox = h("div", {});
    let idTouched = false, confirmDelete = false;
    const showProblems = list => fill(msg, list.length ? h("div", { class: "note" }, h("strong", {}, "Fix these first:"), list.map(p => h("p", {}, p))) : null);

    // ---- question cards
    const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return false; [arr[i], arr[j]] = [arr[j], arr[i]]; return true; };
    function qCard(qq, i) {
      const body = h("div", {}), tag = `Question ${i + 1}`;
      const drawBody = () => {
        const kids = [];
        if (qq.type === "mcq") {
          const freeId = () => "abcdefgh".split("").find(c => !qq.options.some(o => o.id === c));
          kids.push(h("div", {}, h("label", {}, qq.multi ? "Options (tick every correct one)" : "Options (select the correct one)"),
            qq.options.map((o, k) => h("div", { class: "row", style: "margin:.25rem 0" },
              h("input", { type: qq.multi ? "checkbox" : "radio", name: "c-" + qq.id, style: "width:auto;min-height:0", checked: qq.correct.includes(o.id), "aria-label": `${tag} option ${k + 1} is correct`,
                onchange: e => { if (qq.multi) { const at = qq.correct.indexOf(o.id); if (e.target.checked && at < 0) qq.correct.push(o.id); if (!e.target.checked && at >= 0) qq.correct.splice(at, 1); } else qq.correct = [o.id]; } }),
              h("input", { value: o.text, dir: "auto", placeholder: `Option ${k + 1}`, "aria-label": `${tag} option ${k + 1} text`, style: "flex:1", oninput: e => { o.text = e.target.value; } }),
              qq.options.length > 2 ? btn("✕", () => { qq.options.splice(k, 1); qq.correct = qq.correct.filter(c => c !== o.id); drawBody(); }) : null)),
            qq.options.length < LIMITS.options ? btn("＋ Add option", () => { qq.options.push({ id: freeId(), text: "" }); drawBody(); }) : null,
            h("div", { class: "row", style: "margin-top:.5rem" }, h("input", { type: "checkbox", style: "width:auto;min-height:0", checked: qq.multi, "aria-label": `${tag} allow several correct answers`, onchange: e => { qq.multi = e.target.checked; if (!qq.multi) qq.correct = qq.correct.slice(0, 1); drawBody(); } }), h("span", {}, "Allow more than one correct answer"))));
        } else if (qq.type === "truefalse") {
          kids.push(field("Correct answer", h("select", { "aria-label": `${tag} correct answer`, onchange: e => { qq.tf = e.target.value === "true"; } }, h("option", { value: "true", selected: qq.tf === true }, "True"), h("option", { value: "false", selected: qq.tf === false }, "False"))));
        } else if (qq.type === "gap") {
          kids.push(field("Accepted answers (one per line)", h("textarea", { rows: 3, dir: "auto", "aria-label": `${tag} accepted answers`, oninput: e => { qq.accepted = e.target.value.split("\n"); } }, (qq.accepted || []).join("\n")), "Add every spelling you accept. Vowel marks are ignored unless you tick the box below."),
            h("div", { class: "row" }, h("input", { type: "checkbox", style: "width:auto;min-height:0", checked: qq.strict, "aria-label": `${tag} vowel marks must match`, onchange: e => { qq.strict = e.target.checked; } }), h("span", {}, "Vowel marks must match exactly (spelling / vowelling exercise)")));
        } else if (qq.type === "matching") {
          kids.push(h("div", {}, h("label", {}, "Pairs (left matches right; learners see the right side shuffled)"),
            qq.pairs.map((p, k) => h("div", { class: "row", style: "margin:.25rem 0" },
              h("input", { value: p.left, dir: "auto", placeholder: "Left", "aria-label": `${tag} pair ${k + 1} left`, style: "flex:1", oninput: e => { p.left = e.target.value; } }),
              h("input", { value: p.right, dir: "auto", placeholder: "Right", "aria-label": `${tag} pair ${k + 1} right`, style: "flex:1", oninput: e => { p.right = e.target.value; } }),
              qq.pairs.length > 2 ? btn("✕", () => { qq.pairs.splice(k, 1); drawBody(); }) : null)),
            qq.pairs.length < LIMITS.pairs ? btn("＋ Add pair", () => { let k = qq.pairs.length + 1; while (qq.pairs.some(p => p.id === "p" + k)) k++; qq.pairs.push({ id: "p" + k, left: "", right: "" }); drawBody(); }) : null));
        } else if (qq.type === "ordering") {
          kids.push(h("div", {}, h("label", {}, "Parts in the CORRECT order (learners see them shuffled)"),
            qq.tokens.map((t, k) => h("div", { class: "row", style: "margin:.25rem 0" }, h("span", { class: "muted" }, String(k + 1) + "."),
              h("input", { value: t.text, dir: "auto", "aria-label": `${tag} part ${k + 1}`, style: "flex:1", oninput: e => { t.text = e.target.value; } }),
              btn("↑", () => { if (move(qq.tokens, k, -1)) drawBody(); }), btn("↓", () => { if (move(qq.tokens, k, 1)) drawBody(); }),
              qq.tokens.length > 2 ? btn("✕", () => { qq.tokens.splice(k, 1); drawBody(); }) : null)),
            qq.tokens.length < LIMITS.tokens ? btn("＋ Add part", () => { let k = qq.tokens.length + 1; while (qq.tokens.some(t => t.id === "t" + k)) k++; qq.tokens.push({ id: "t" + k, text: "" }); drawBody(); }) : null));
        } else if (MANUAL.includes(qq.type)) {
          kids.push(h("p", { class: "note" }, "A teacher marks this by hand. Until it is marked the learner's result shows as waiting, and the level does not unlock."), num("Maximum answer length (characters)", qq.maxLength || 2000, v => { qq.maxLength = Number(v) || 2000; }));
        }
        if (!MANUAL.includes(qq.type)) kids.push(field("Feedback shown after answering (optional)", h("textarea", { rows: 2, dir: "auto", "aria-label": `${tag} feedback`, oninput: e => { qq.explanation = e.target.value; } }, qq.explanation || "")));
        fill(body, kids);
      };
      drawBody();
      return card(h("div", { class: "row sb" }, h("strong", {}, `${tag} · ${TYPES[qq.type]}`), h("span", { class: "row" },
          btn("↑", () => { if (move(quiz.questions, i, -1)) drawAll(); }), btn("↓", () => { if (move(quiz.questions, i, 1)) drawAll(); }), btn("Delete", () => { quiz.questions.splice(i, 1); drawAll(); }, "danger"))),
        field("Question (English)", h("textarea", { rows: 2, dir: "auto", "aria-label": `${tag} text`, oninput: e => { qq.prompt = e.target.value; } }, qq.prompt)),
        field("Question in Arabic (optional)", h("input", { value: qq.promptAr, dir: "rtl", lang: "ar", "aria-label": `${tag} text in Arabic`, oninput: e => { qq.promptAr = e.target.value; } })),
        h("details", {}, h("summary", {}, "Reading passage (optional)"), h("textarea", { rows: 4, dir: "auto", "aria-label": `${tag} passage`, oninput: e => { qq.passage = e.target.value; } }, qq.passage || "")),
        body, num("Marks", qq.marks, v => { qq.marks = Number(v); }));
    }
    const drawAll = () => fill(qbox, quiz.questions.length ? quiz.questions.map(qCard) : h("p", { class: "muted" }, "No questions yet. Choose a type below and add one."));

    // ---- actions
    const save = async () => {
      const problems = validateQuiz(quiz, { isNew }); showProblems(problems); if (problems.length) return;
      const { row, answers } = toDb(quiz);
      try {
        if (isNew) {                                    // plain insert: an existing id is refused instead of overwritten
          await rest("assessments", { method: "POST", body: { ...row, published: false }, prefer: "return=minimal" });
          await rest("assessment_keys?on_conflict=assessment_id", { method: "POST", body: { assessment_id: quiz.id, answers }, prefer: "resolution=merge-duplicates,return=minimal" });
          if (quiz.published) await rest(`assessments?id=eq.${q(quiz.id)}`, { method: "PATCH", body: { published: true }, prefer: "return=minimal" });
        } else {                                        // answers first, so learners never see new questions with old answers
          await rest("assessment_keys?on_conflict=assessment_id", { method: "POST", body: { assessment_id: quiz.id, answers }, prefer: "resolution=merge-duplicates,return=minimal" });
          await rest("assessments?on_conflict=id", { method: "POST", body: row, prefer: "resolution=merge-duplicates,return=minimal" });
        }
        flash("Quiz saved."); open(quiz.id);
      } catch (e) { fail(e); }
    };
    const doPreview = () => {
      const problems = validateQuiz(quiz, { isNew }); showProblems(problems); if (problems.length) return fill(preview);
      const { questions } = toDb(quiz);
      fill(preview, card(h("h3", {}, "Preview"), h("p", { class: "note" }, "This is what learners see. Nothing here is saved."), questions.map((pq, i) => h("div", {}, h("small", { class: "muted" }, `Question ${i + 1}`), env.questionWidget(pq, {})))));
    };
    const remove = async () => {
      if (!confirmDelete) { confirmDelete = true; return go("onlineAdmin", { tab: "quizzes", quizId, confirm: true }); }
      try {
        await rest(`level_items?assessment_id=eq.${q(quizId)}`, { method: "DELETE", prefer: "return=minimal" });
        await rest(`levels?final_assessment_id=eq.${q(quizId)}`, { method: "PATCH", body: { final_assessment_id: null }, prefer: "return=minimal" });
        await rest(`assessments?id=eq.${q(quizId)}`, { method: "DELETE", prefer: "return=minimal" });
        flash("Quiz deleted."); go("onlineAdmin", { tab: "quizzes" });
      } catch (e) { fail(e); }
    };
    confirmDelete = !!(env.ctx() || {}).confirm;

    // ---- settings card
    const title = h("input", { value: quiz.title, dir: "auto", maxlength: 150, "aria-label": "Quiz title", oninput: e => { quiz.title = e.target.value; if (isNew && !idTouched) { quiz.id = slugId(quiz.title); idIn.value = quiz.id; } } });
    const idIn = h("input", { value: quiz.id, dir: "ltr", maxlength: 80, disabled: !isNew, "aria-label": "Quiz id", oninput: e => { idTouched = true; quiz.id = e.target.value.trim(); } });
    const settings = card(h("h2", {}, isNew ? "New quiz" : "Edit quiz"),
      attempts.length ? h("p", { class: "note" }, "Learners have already taken this quiz. Your changes apply to future attempts only; past results keep their original marks.") : null,
      field("Title", title), field("Quiz id (letters, numbers, - and _)", idIn, isNew ? "Made from the title. It cannot be changed later." : ""),
      num("Pass mark (percent)", quiz.pass_mark, v => { quiz.pass_mark = Number(v); }, "Learners need this score to pass and move on."),
      num("Attempts allowed", quiz.max_attempts, v => { quiz.max_attempts = Number(v); }, "0 means unlimited."),
      num("Minutes to wait between attempts", quiz.cooldown_minutes, v => { quiz.cooldown_minutes = Number(v); }, "0 means no wait."),
      num("Time limit in minutes", Math.round(quiz.time_limit_sec / 60), v => { quiz.time_limit_sec = Math.round(Number(v) * 60); }, "0 means no time limit."),
      field("Show correct answers", h("select", { "aria-label": "When to show correct answers", onchange: e => { quiz.reveal = e.target.value; } }, [["after_pass", "After the learner passes or uses all attempts"], ["always", "Always, after each attempt"], ["none", "Never"]].map(([v, l]) => h("option", { value: v, selected: quiz.reveal === v }, l)))),
      h("div", { class: "row", style: "margin-top:.6rem" }, h("input", { type: "checkbox", style: "width:auto;min-height:0", checked: quiz.published, "aria-label": "Published", onchange: e => { quiz.published = e.target.checked; } }), h("span", {}, "Published (learners can take it once it is attached to a level)")));

    // ---- placement card (needs a saved quiz)
    const where_ = [...placed(levels, quizId)];
    const lv = h("select", { "aria-label": "Level" }, levels.map(l => h("option", { value: l.id }, l.title)));
    const mode = h("select", { "aria-label": "How it appears" }, [["final", "Final assessment: must pass to finish the level"], ["required", "Required step at the end of the level"], ["optional", "Optional practice at the end of the level"]].map(([v, l]) => h("option", { value: v }, l)));
    const attach = async () => {
      const L = levels.find(l => l.id === lv.value); if (!L) return;
      try {
        if (mode.value === "final") await rest(`levels?id=eq.${q(L.id)}`, { method: "PATCH", body: { final_assessment_id: quizId }, prefer: "return=minimal" });
        else await rest("level_items?on_conflict=level_id,id", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
          body: { level_id: L.id, id: ("q-" + quizId).slice(0, 80), position: Math.max(0, ...(L.level_items || []).map(i => i.position)) + 1, type: "assessment", title: quiz.title, mandatory: mode.value === "required", assessment_id: quizId } });
        flash("Attached."); open(quizId);
      } catch (e) { fail(e); }
    };
    const detach = async p => { try { if (p.kind === "final") await rest(`levels?id=eq.${q(p.level.id)}`, { method: "PATCH", body: { final_assessment_id: null }, prefer: "return=minimal" });
      else await rest(`level_items?level_id=eq.${q(p.level.id)}&id=eq.${q(p.item.id)}`, { method: "DELETE", prefer: "return=minimal" }); flash("Removed."); open(quizId); } catch (e) { fail(e); } };
    const placement = isNew ? card(h("p", { class: "muted" }, "Save the quiz first, then attach it to a level.")) : card(h("h2", {}, "Where it appears"),
      where_.length ? where_.map(p => h("div", { class: "row sb" }, h("span", {}, where(p)), btn("Remove", () => detach(p), "danger"))) : h("p", { class: "muted" }, "Not attached to any level yet, so learners cannot see it."),
      !quiz.published ? h("p", { class: "note" }, "This quiz is a draft: learners cannot start it until you publish it.") : null,
      levels.length ? [field("Add to level", lv), field("As", mode), h("small", { class: "muted" }, "Choosing Final replaces that level's current final assessment."), h("div", { class: "row", style: "margin-top:.6rem" }, btn("Attach", attach, "gold"))] : h("p", { class: "muted" }, "Import the lessons first so there are levels to attach to."));

    const type = h("select", { "aria-label": "New question type" }, Object.entries(TYPES).map(([v, l]) => h("option", { value: v }, l)));
    drawAll();
    fill(box, h("div", { class: "row" }, btn("← All quizzes", () => go("onlineAdmin", { tab: "quizzes" }))), settings,
      h("h2", {}, "Questions"), qbox,
      card(h("div", { class: "row" }, type, btn("＋ Add question", () => { if (quiz.questions.length >= LIMITS.questions) return flash("That is the maximum."); quiz.questions.push(newQuestion(type.value, quiz.questions.map(x => x.id))); drawAll(); }, "gold"))),
      msg, h("div", { class: "row" }, btn("Save quiz", save, "primary"), btn("Preview", doPreview)), preview, placement,
      isNew ? null : card(h("h3", {}, "Delete this quiz"), h("p", { class: "muted" }, "Removes the quiz, its answers and every place it is attached. Past learner results are kept."), btn(confirmDelete ? "Tap again to confirm delete" : "Delete quiz", remove, "danger")));
  }

  return (me, box, n) => (((env.ctx() || {}).quizId) ? editor(me, box, n, env.ctx().quizId) : list(me, box, n));
}
