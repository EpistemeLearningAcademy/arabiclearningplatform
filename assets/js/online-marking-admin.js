// Marking screens (teacher and admin): written and speaking answers waiting for a mark.
import { rest, api } from "./cloud.js";
import { fill } from "./online-logic.js";
import { pendingItems, checkMarks, previewResult, marksPayload } from "./marking-logic.js";

export function initMarkingTab(kit) {
  const { env, h, btn, go, flash, live, card, pill, fail } = kit;
  const back = () => go("onlineAdmin", { tab: "marking" });
  const nameOf = p => (p ? `${p.full_name || "(no name)"}${p.email ? " · " + p.email : ""}` : "Unknown learner");

  async function list(me, box, n) {
    const rows = await rest("attempts?status=eq.pending_review&select=id,user_id,assessment_id,attempt_no,updated_at&order=updated_at.asc&limit=100");
    if (!live(n)) return;
    if (!rows.length) return fill(box, card(h("h2", {}, "Marking"), h("p", {}, "Nothing is waiting to be marked.")));
    const uids = [...new Set(rows.map(r => r.user_id))], aids = [...new Set(rows.map(r => r.assessment_id))];
    const [people, quizzes] = await Promise.all([rest(`profiles?select=id,full_name,email&id=in.(${uids.join(",")})`).catch(() => []),
      rest(`assessments?select=id,title&id=in.(${aids.map(encodeURIComponent).join(",")})`).catch(() => [])]);
    if (!live(n)) return;
    fill(box, h("h2", {}, `Waiting to be marked (${rows.length})`), rows.map(r => card(
      h("div", { class: "row sb" }, h("strong", {}, nameOf(people.find(p => p.id === r.user_id))), pill(`attempt ${r.attempt_no}`)),
      h("p", {}, (quizzes.find(x => x.id === r.assessment_id) || { title: r.assessment_id }).title), h("small", { class: "muted" }, "Submitted " + new Date(r.updated_at).toLocaleString()),
      h("div", { class: "row", style: "margin-top:.5rem" }, btn("Mark", () => go("onlineAdmin", { tab: "marking", attemptId: r.id }), "primary")))));
  }

  async function mark(me, box, n, attemptId) {
    const rows = await rest(`attempts?id=eq.${encodeURIComponent(attemptId)}&select=id,user_id,assessment_id,attempt_no,status,data`);
    if (!live(n)) return;
    const at = rows[0];
    if (!at || at.status !== "pending_review") return fill(box, card(h("p", { class: "note", role: "alert" }, "This attempt is not waiting for marking (it may already have been marked)."), btn("Back to the list", back)));
    const [qz, people] = await Promise.all([rest(`assessments?id=eq.${encodeURIComponent(at.assessment_id)}&select=id,title,pass_mark,questions`).catch(() => []),
      rest(`profiles?select=id,full_name,email&id=eq.${at.user_id}`).catch(() => [])]);
    if (!live(n)) return;
    const quiz = qz[0] || { title: at.assessment_id, pass_mark: 70, questions: [] };
    const items = pendingItems(at.data, quiz.questions), marks = {};
    const summary = h("div", { class: "note", role: "status" }), msg = h("div", { role: "alert" });
    const redraw = () => { const r = previewResult(at.data.perQuestion, marks, quiz.pass_mark);
      fill(summary, h("strong", {}, "Result so far: "), r.complete ? `${r.score} of ${r.max} = ${r.pct}% (pass mark ${quiz.pass_mark}%): ${r.passed ? "PASS" : "not passed"}` : "enter every mark to see the result"); };
    const finish = async () => {
      const bad = checkMarks(items, marks); fill(msg, bad.length ? h("div", { class: "note" }, bad.map(b => h("p", {}, b))) : null); if (bad.length) return;
      try { const r = await api("review-attempt", { attemptId, marks: marksPayload(items, marks) }); flash(`Marked: ${r.pct}%, ${r.passed ? "passed" : "not passed"}.`); back(); } catch (e) { fail(e); }
    };
    redraw();
    fill(box, h("div", { class: "row" }, btn("← Back to the list", back)),
      card(h("h2", {}, quiz.title), h("p", {}, nameOf(people[0]), h("br"), h("small", { class: "muted" }, `Attempt ${at.attempt_no} · auto-marked questions are already scored`))),
      items.map((it, i) => card(h("small", { class: "muted" }, `Question ${i + 1} · ${it.type === "speaking" ? "speaking (typed)" : "writing"} · worth ${it.max}`),
        it.passage ? h("p", { class: "note", dir: "auto" }, it.passage) : null, it.promptAr ? h("p", { dir: "rtl", lang: "ar", class: "arabic-indopak big" }, it.promptAr) : null, it.prompt ? h("p", {}, h("strong", {}, it.prompt)) : null,
        h("div", { class: "card", style: "margin:.4rem 0;background:rgba(255,255,255,.6)" }, it.answer.trim() ? h("p", { dir: "auto", lang: "ar", style: "white-space:pre-wrap;margin:0" }, it.answer) : h("p", { class: "muted", style: "margin:0" }, "(The learner left this blank.)")),
        h("label", {}, `Mark (0 to ${it.max})`), h("input", { type: "number", min: 0, max: it.max, step: 0.5, inputmode: "decimal", "aria-label": `Marks for question ${i + 1}`, oninput: e => { marks[it.id] = e.target.value; redraw(); } }))),
      summary, msg, h("div", { class: "row" }, btn("Finish marking", finish, "primary")));
  }

  return (me, box, n) => (((env.ctx() || {}).attemptId) ? mark(me, box, n, env.ctx().attemptId) : list(me, box, n));
}
