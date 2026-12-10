// Marking helpers (pure). A teacher marks the written / speaking questions of a submitted attempt.
// The server (review-attempt) recomputes everything; this module only prepares the screen and previews the result.

/** The questions in an attempt that are waiting for a teacher, with what the learner wrote. */
export function pendingItems(attempt, questions) {
  const byId = new Map((questions || []).map(q => [q.id, q]));
  return Object.entries(attempt.perQuestion || {}).filter(([, r]) => r && r.pending).map(([id, r]) => {
    const q = byId.get(id) || {};
    return { id, type: q.type || "writing", prompt: q.prompt || "", promptAr: q.promptAr || "", passage: q.passage || "", max: Number(r.max) || 0, answer: String((attempt.answers || {})[id] ?? "") };
  });
}

/** Problems to fix before sending marks. Every waiting question needs a number from 0 to its maximum. */
export function checkMarks(items, marks) {
  const bad = [];
  items.forEach((it, i) => {
    const v = marks[it.id];
    if (v === undefined || v === "" || v === null || !Number.isFinite(Number(v))) bad.push(`Question ${i + 1}: enter a mark from 0 to ${it.max}.`);
    else if (Number(v) < 0 || Number(v) > it.max) bad.push(`Question ${i + 1}: the mark must be between 0 and ${it.max}.`);
  });
  return bad;
}

/** What the learner's result will be once these marks are applied (same arithmetic as the server). */
export function previewResult(perQuestion, marks, passMark) {
  let score = 0, max = 0, complete = true;
  for (const [id, r] of Object.entries(perQuestion || {})) {
    max += Number(r.max) || 0;
    if (!r.pending) { score += Number(r.earned) || 0; continue; }
    const v = marks[id];
    if (v === undefined || v === "" || !Number.isFinite(Number(v))) { complete = false; continue; }
    score += Math.max(0, Math.min(Number(r.max) || 0, Math.round(Number(v) * 100) / 100));
  }
  score = Math.round(score * 100) / 100;
  const pct = max > 0 ? Math.round((score / max) * 10000) / 100 : 0;
  return { score, max, pct, complete, passed: complete && pct + 1e-9 >= Number(passMark) };
}

/** Marks as numbers, ready to send. */
export const marksPayload = (items, marks) => Object.fromEntries(items.map(it => [it.id, Number(marks[it.id])]));
