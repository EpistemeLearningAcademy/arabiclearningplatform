// Quiz builder core (pure: no DOM, no network). Converts between what an editor types and what the database stores:
//   public questions  -> assessments.questions   (what learners receive; contains NO answers)
//   answer key        -> assessment_keys.answers (staff only; used by the grading function)
import { ID } from "./online-admin-logic.js";

export const TYPES = {
  mcq: "Multiple choice", truefalse: "True / False", gap: "Typed answer (spelling, translation, fill the gap)",
  matching: "Matching", ordering: "Put in order (sentence building)", writing: "Writing (teacher marks)", speaking: "Speaking (teacher marks)",
};
export const MANUAL = ["writing", "speaking"];
export const LIMITS = { questions: 100, options: 8, pairs: 10, tokens: 12, text: 1000 };

export const newQuiz = () => ({ id: "", title: "", pass_mark: 70, max_attempts: 3, cooldown_minutes: 0, time_limit_sec: 0, reveal: "after_pass", published: false, questions: [] });
export function nextId(prefix, used) { let n = 1; while (used.includes(prefix + n)) n++; return prefix + n; }
export const slugId = title => String(title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export function newQuestion(type, used = []) {
  const q = { id: nextId("q", used), type, prompt: "", promptAr: "", passage: "", marks: 1, explanation: "" };
  if (type === "mcq") Object.assign(q, { options: [{ id: "a", text: "" }, { id: "b", text: "" }], correct: [], multi: false });
  if (type === "truefalse") q.tf = true;
  if (type === "gap") Object.assign(q, { accepted: [], strict: false });
  if (type === "matching") q.pairs = [{ id: "p1", left: "", right: "" }, { id: "p2", left: "", right: "" }];
  if (type === "ordering") q.tokens = [{ id: "t1", text: "" }, { id: "t2", text: "" }];
  if (MANUAL.includes(type)) { q.maxLength = 2000; q.marks = 5; }
  return q;
}

// Deterministic shuffle so saving the same quiz twice gives the same learner view (and the display order never leaks the answer).
function seeded(str) { let h = 1779033703 ^ str.length; for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; }; }
export function shuffled(arr, seed) {
  const a = [...arr], r = seeded(String(seed));
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  if (a.length > 1 && a.every((x, i) => x === arr[i])) a.push(a.shift());   // never show the answer order
  return a;
}
const clean = s => String(s ?? "").trim();

/** Editor quiz -> { row, questions, answers } ready to save. */
export function toDb(quiz) {
  const questions = [], answers = {};
  for (const q of quiz.questions) {
    const pub = { id: q.id, type: q.type, marks: Number(q.marks) || 1 };
    if (clean(q.prompt)) pub.prompt = clean(q.prompt);
    if (clean(q.promptAr)) pub.promptAr = clean(q.promptAr);
    if (clean(q.passage)) pub.passage = clean(q.passage);
    const key = {};
    if (q.type === "mcq") {
      pub.options = q.options.map(o => ({ id: o.id, text: clean(o.text) })); if (q.multi) pub.multi = true;
      key.correct = q.multi ? [...q.correct] : q.correct[0];
    } else if (q.type === "truefalse") key.correct = q.tf === true;
    else if (q.type === "gap") { key.accepted = (q.accepted || []).map(clean).filter(Boolean); key.diacritics = q.strict ? "strict" : "ignore"; }
    else if (q.type === "matching") {
      const L = q.pairs.map(p => ({ id: p.id + "-l", text: clean(p.left) })), R = q.pairs.map(p => ({ id: p.id + "-r", text: clean(p.right) }));
      pub.left = L; pub.right = shuffled(R, q.id + ":m"); key.pairs = Object.fromEntries(q.pairs.map(p => [p.id + "-l", p.id + "-r"]));
    } else if (q.type === "ordering") {
      pub.tokens = shuffled(q.tokens.map(t => ({ id: t.id, text: clean(t.text) })), q.id + ":o"); key.order = q.tokens.map(t => t.id);
    } else if (MANUAL.includes(q.type)) pub.maxLength = Math.min(20000, Number(q.maxLength) || 2000);
    if (clean(q.explanation) && !MANUAL.includes(q.type)) key.explanation = clean(q.explanation);
    if (!MANUAL.includes(q.type)) answers[q.id] = key;
    questions.push(pub);
  }
  const row = { id: quiz.id, title: clean(quiz.title), pass_mark: Number(quiz.pass_mark), max_attempts: Number(quiz.max_attempts) || 0, cooldown_minutes: Number(quiz.cooldown_minutes) || 0,
    time_limit_sec: Number(quiz.time_limit_sec) || 0, reveal: quiz.reveal, published: !!quiz.published, questions };
  return { row, questions, answers };
}

/** Database rows -> editor quiz (so an existing quiz can be edited). */
export function fromDb(row, keyRow) {
  const keys = (keyRow && keyRow.answers) || {};
  return { id: row.id, title: row.title, pass_mark: Number(row.pass_mark), max_attempts: row.max_attempts, cooldown_minutes: row.cooldown_minutes, time_limit_sec: row.time_limit_sec,
    reveal: row.reveal, published: !!row.published,
    questions: (row.questions || []).map(p => {
      const k = keys[p.id] || {}, q = { id: p.id, type: p.type, prompt: p.prompt || "", promptAr: p.promptAr || "", passage: p.passage || "", marks: p.marks || 1, explanation: k.explanation || "" };
      if (p.type === "mcq") Object.assign(q, { options: (p.options || []).map(o => ({ id: o.id, text: o.text })), correct: [].concat(k.correct ?? []), multi: p.multi === true });
      else if (p.type === "truefalse") q.tf = k.correct === true;
      else if (p.type === "gap") Object.assign(q, { accepted: k.accepted || [], strict: k.diacritics === "strict" });
      else if (p.type === "matching") q.pairs = (p.left || []).map((l, i) => { const r = (p.right || []).find(x => x.id === (k.pairs || {})[l.id]); return { id: l.id.endsWith("-l") ? l.id.slice(0, -2) : "p" + (i + 1), left: l.text, right: r ? r.text : "" }; });
      else if (p.type === "ordering") q.tokens = (k.order || []).map(id => (p.tokens || []).find(t => t.id === id)).filter(Boolean).map(t => ({ id: t.id, text: t.text }));
      else if (MANUAL.includes(p.type)) q.maxLength = p.maxLength || 2000;
      return q;
    }) };
}

/** Human-readable problems that must be fixed before saving. Empty list = fine. */
export function validateQuiz(quiz, { isNew = false } = {}) {
  const bad = [], t = s => clean(s).length > 0;
  if (!t(quiz.title)) bad.push("Give the quiz a title.");
  if (isNew && !ID.test(quiz.id)) bad.push("The quiz id may use letters, numbers, - and _ only (up to 80 characters).");
  const pm = Number(quiz.pass_mark); if (!(pm >= 0 && pm <= 100)) bad.push("The pass mark must be between 0 and 100.");
  for (const [k, label] of [["max_attempts", "Attempts allowed"], ["cooldown_minutes", "Wait between attempts"], ["time_limit_sec", "Time limit"]]) if (!(Number(quiz[k]) >= 0)) bad.push(`${label} cannot be negative.`);
  if (quiz.published && quiz.questions.length === 0) bad.push("A published quiz needs at least one question.");
  if (quiz.questions.length > LIMITS.questions) bad.push(`A quiz can have at most ${LIMITS.questions} questions.`);
  const ids = new Set();
  quiz.questions.forEach((q, i) => {
    const e = m => bad.push(`Question ${i + 1}: ${m}`);
    if (ids.has(q.id)) e("duplicate question id."); ids.add(q.id);
    if (!t(q.prompt) && !t(q.promptAr)) e("write the question text (English or Arabic).");
    if ([q.prompt, q.promptAr, q.passage].some(s => clean(s).length > LIMITS.text * 5)) e("the text is too long.");
    if (!(Number(q.marks) > 0 && Number(q.marks) <= 100)) e("marks must be between 1 and 100.");
    if (q.type === "mcq") {
      const texts = q.options.map(o => clean(o.text));
      if (q.options.length < 2) e("add at least two options."); if (q.options.length > LIMITS.options) e(`use at most ${LIMITS.options} options.`);
      if (texts.some(x => !x)) e("every option needs text."); if (new Set(texts).size !== texts.length) e("two options have the same text.");
      const ok = q.correct.filter(id => q.options.some(o => o.id === id));
      if (ok.length === 0) e("mark the correct answer."); else if (!q.multi && ok.length > 1) e("only one answer can be correct unless you allow several.");
    } else if (q.type === "gap") { if (!(q.accepted || []).some(t)) e("add at least one accepted answer."); }
    else if (q.type === "matching") {
      if (q.pairs.length < 2) e("add at least two pairs."); if (q.pairs.length > LIMITS.pairs) e(`use at most ${LIMITS.pairs} pairs.`);
      if (q.pairs.some(p => !t(p.left) || !t(p.right))) e("fill in both sides of every pair.");
      const r = q.pairs.map(p => clean(p.right)); if (new Set(r).size !== r.length) e("two pairs have the same right-hand text.");
    } else if (q.type === "ordering") {
      if (q.tokens.length < 2) e("add at least two words or parts."); if (q.tokens.length > LIMITS.tokens) e(`use at most ${LIMITS.tokens} parts.`);
      const x = q.tokens.map(tk => clean(tk.text)); if (x.some(s => !s)) e("every part needs text."); else if (new Set(x).size !== x.length) e("two parts have the same text, so the order could be ambiguous.");
    }
  });
  return bad;
}
