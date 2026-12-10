// Lesson editor core (pure). Lessons keep the shape of the original app's lesson files; the editor only changes what it shows
// and keeps every other field (module, unit, prerequisites, ...) exactly as it was.
import { ID } from "./online-admin-logic.js";

export const clone = x => JSON.parse(JSON.stringify(x));
export const newLesson = title => ({ title: { en: String(title || ""), ar: "" }, minutes: 5, review: "unreviewed", objectives: [], explanation: [], examples: [], practice: [] });
export const bi = () => ({ en: "", ar: "" });
export const newPractice = used => { let n = 1; while (used.includes("p" + n)) n++; return { id: "p" + n, prompt: bi(), promptAr: "", options: [{ text: "", ar: false }, { text: "", ar: false }], answer: 0, explanation: bi() }; };

/** An option may be plain text with an Arabic flag, or an English/Arabic pair. These helpers read and write both without changing its shape. */
export const optionIsPair = o => !!o && typeof o.text === "object" && o.text !== null;
export function optionText(o) { return optionIsPair(o) ? (o.text.en || o.text.ar || "") : String(o && o.text !== undefined ? o.text : ""); }
export const setOptionText = (o, v) => { if (optionIsPair(o)) o.text.en = v; else o.text = v; };

const t = s => String(s ?? "").trim().length > 0;
const hasText = b => !!b && (t(b.en) || t(b.ar));

/** Problems that must be fixed before saving a draft. */
export function validateLesson(L, { id = "", isNew = false } = {}) {
  const bad = [];
  if (isNew && !ID.test(id)) bad.push("The lesson id may use letters, numbers, - and _ only (up to 80 characters).");
  if (!hasText(L.title)) bad.push("Give the lesson a title (English or Arabic).");
  const m = Number(L.minutes); if (!(m >= 0 && m <= 240)) bad.push("Minutes must be between 0 and 240.");
  (L.objectives || []).forEach((o, i) => { if (!hasText(o)) bad.push(`Objective ${i + 1}: write it, or delete it.`); });
  (L.explanation || []).forEach((e, i) => { if (!hasText(e)) bad.push(`Explanation ${i + 1}: write it, or delete it.`); else if (String(e.en || "").length > 8000 || String(e.ar || "").length > 8000) bad.push(`Explanation ${i + 1}: too long (8000 characters at most).`); });
  (L.examples || []).forEach((x, i) => { if (!t(x.ar)) bad.push(`Example ${i + 1}: the Arabic is required.`); });
  const ids = new Set();
  (L.practice || []).forEach((p, i) => {
    const e = s => bad.push(`Practice ${i + 1}: ${s}`);
    if (!t(p.id) || ids.has(p.id)) e("needs a unique id."); ids.add(p.id);
    if (!hasText(p.prompt) && !t(p.promptAr)) e("write the question.");
    if (!Array.isArray(p.options) || p.options.length < 2) e("add at least two options.");
    else { if (p.options.some(o => !t(optionText(o)))) e("every option needs text."); if (!(Number.isInteger(p.answer) && p.answer >= 0 && p.answer < p.options.length)) e("choose the correct option."); }
  });
  if (L.video && t(L.video.url) && !/^https:\/\//i.test(String(L.video.url).trim())) bad.push("The video link must start with https://");
  return bad;
}

/** Top-level fields that differ between two versions (for the "what changed" line). */
export function changedFields(a, b) {
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  return [...keys].filter(k => JSON.stringify((a || {})[k]) !== JSON.stringify((b || {})[k]));
}

/** Removes empty optional pieces before saving so the stored lesson stays tidy. */
export function tidy(L) {
  const x = clone(L);
  x.title = { en: String(x.title.en || "").trim(), ar: String(x.title.ar || "").trim() };
  x.minutes = Number(x.minutes) || 0;
  if (x.video && !t(x.video.url)) delete x.video;
  else if (x.video) x.video = { ...x.video, url: String(x.video.url).trim() };
  if (x.summary && !hasText(x.summary)) delete x.summary;
  return x;
}
