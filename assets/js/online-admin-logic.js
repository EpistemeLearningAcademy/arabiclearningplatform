// Pure helpers for the admin screens (no DOM, no network).
export const ID = /^[A-Za-z0-9_-]{1,80}$/;
export const LEVELS = [
  { id: "beginner", title: "Beginner", sort_order: 1 },
  { id: "intermediate", title: "Intermediate", sort_order: 2 },
  { id: "advanced", title: "Advanced", sort_order: 3 },
];
export const MIN_FRACTION = 0.25;      // a learner must spend about a quarter of the lesson's stated minutes before it can be completed
export const grantId = (kind, target) => `${kind}_${target}`;
export const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

/**
 * Turns the app's built-in lessons into database rows.
 * Lessons import UNPUBLISHED (published is not sent), so nothing reaches learners until an admin publishes it.
 * Returns { levels, items, lessons, problems, perLevel }.
 */
export function buildImport(lessons) {
  const problems = [], seen = new Set(), levels = [], items = [], rows = [], perLevel = {};
  const known = new Set(LEVELS.map(l => l.id));
  for (const l of lessons) {
    if (!l || !ID.test(String(l.id))) { problems.push(`Skipped a lesson with an invalid id: ${JSON.stringify(l && l.id)}`); continue; }
    if (seen.has(l.id)) { problems.push(`Skipped duplicate lesson id: ${l.id}`); continue; }
    if (!known.has(l.level)) { problems.push(`Skipped ${l.id}: unknown level "${l.level}"`); continue; }
    seen.add(l.id);
    const pos = (perLevel[l.level] = (perLevel[l.level] || 0) + 1);
    const t = l.title && (l.title.en || l.title.ar) ? (l.title.en || l.title.ar) : l.id;
    const mins = Number(l.minutes) > 0 ? Number(l.minutes) : 0;
    items.push({ level_id: l.level, id: l.id, position: pos, type: "lesson", title: String(t).slice(0, 200), min_seconds: Math.min(600, Math.round(mins * 60 * MIN_FRACTION)) });
    rows.push({ id: l.id, content: l });
  }
  for (const lv of LEVELS) if (perLevel[lv.id]) levels.push({ id: lv.id, title: lv.title, sort_order: lv.sort_order });
  return { levels, items, lessons: rows, problems, perLevel };
}

/** One-line summary of a learner's progress row. */
export function summarizeProgress(row) {
  const d = (row && row.data) || {};
  const asm = Object.entries(d.assessments || {});
  return { lessons: Object.keys(d.lessons || {}).length, seconds: Number(d.secondsTotal || 0), streak: (d.streak && d.streak.count) || 0,
    passed: asm.filter(([, a]) => a && a.passed).length, failed: asm.filter(([, a]) => a && !a.passed && a.attempts > 0).map(([id]) => id), lastMs: row && row.updated_at ? Date.parse(row.updated_at) : 0 };
}

/** What each staff role may open. */
export const TABS = { admin: ["access", "students", "marking", "content", "lessons", "quizzes", "import"], teacher: ["access", "students", "marking"], content_editor: ["content", "lessons", "quizzes", "import"] };
export const isStaff = role => Object.prototype.hasOwnProperty.call(TABS, role);
export const canEdit = (role, what) => (what === "settings" || what === "profiles" || what === "publish") ? role === "admin" : what === "grants" ? role === "admin" || role === "teacher" : role === "admin" || role === "content_editor";
