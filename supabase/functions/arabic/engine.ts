// Arabic LMS rules engine. PURE functions only (no network, no Deno APIs) so it is unit-tested with vitest.
// The Edge Function (index.ts) loads data, calls these, and writes the result with the service account.

export type ItemType = 'lesson' | 'activity' | 'assessment';
export interface ItemDef { id: string; type: ItemType; title?: string; mandatory?: boolean; minSeconds?: number; assessmentId?: string }
export interface LevelDef { id: string; order: number; title?: string; published?: boolean; items: ItemDef[]; finalAssessmentId?: string }

export interface AssessmentProgress { attempts: number; bestPct: number; passed: boolean; passedMs?: number; lastSubmittedMs?: number }
export interface Progress {
  uid: string;
  lessons: Record<string, { completedMs: number; seconds: number }>;
  activities: Record<string, { completedMs: number; seconds: number }>;
  assessments: Record<string, AssessmentProgress>;
  open: Record<string, { startedMs: number }>;
  levelsCompleted: Record<string, number>;
  secondsTotal: number;
  streak: { last: string; count: number };
}
export const emptyProgress = (uid: string): Progress => ({ uid, lessons: {}, activities: {}, assessments: {}, open: {}, levelsCompleted: {}, secondsTotal: 0, streak: { last: '', count: 0 } });

/** The final assessment is treated as the last mandatory item of its level. */
export const FINAL_PREFIX = 'final_';
export function levelItems(level: LevelDef): ItemDef[] {
  const items = [...level.items];
  if (level.finalAssessmentId) items.push({ id: FINAL_PREFIX + level.id, type: 'assessment', mandatory: true, assessmentId: level.finalAssessmentId });
  return items;
}
export const isMandatory = (i: ItemDef) => i.mandatory !== false;

export function itemDone(item: ItemDef, p: Progress): boolean {
  if (item.type === 'lesson') return !!p.lessons[item.id];
  if (item.type === 'activity') return !!p.activities[item.id];
  return !!(item.assessmentId && p.assessments[item.assessmentId]?.passed);
}

export const sortLevels = (levels: LevelDef[]) => [...levels].filter((l) => l.published !== false).sort((a, b) => a.order - b.order);

export function levelComplete(level: LevelDef, p: Progress): boolean {
  return levelItems(level).every((i) => !isMandatory(i) || itemDone(i, p));
}

/** Level 1 is open; every later level opens only when the one before it is complete. */
export function levelUnlocked(levels: LevelDef[], levelId: string, p: Progress): boolean {
  const sorted = sortLevels(levels);
  const idx = sorted.findIndex((l) => l.id === levelId);
  if (idx < 0) return false;
  return sorted.slice(0, idx).every((l) => levelComplete(l, p));
}

export type ItemState = 'done' | 'open' | 'locked';
/** Done items stay open for revision. An item opens when every mandatory item before it is done. */
export function itemStates(levels: LevelDef[], level: LevelDef, p: Progress): Record<string, ItemState> {
  const out: Record<string, ItemState> = {};
  const lvlOpen = levelUnlocked(levels, level.id, p);
  let blocked = !lvlOpen;
  for (const it of levelItems(level)) {
    const done = itemDone(it, p);
    out[it.id] = done ? 'done' : blocked ? 'locked' : 'open';
    if (!done && isMandatory(it)) blocked = true;
  }
  return out;
}

export function findItem(levels: LevelDef[], levelId: string, itemId: string): { level: LevelDef; item: ItemDef } | null {
  const level = sortLevels(levels).find((l) => l.id === levelId);
  const item = level && levelItems(level).find((i) => i.id === itemId);
  return level && item ? { level, item } : null;
}
export function findAssessmentItem(levels: LevelDef[], assessmentId: string): { level: LevelDef; item: ItemDef } | null {
  for (const level of sortLevels(levels)) {
    const item = levelItems(level).find((i) => i.type === 'assessment' && i.assessmentId === assessmentId);
    if (item) return { level, item };
  }
  return null;
}

/** Overall position: the first level that is not complete, or null when everything is done. */
export function currentLevel(levels: LevelDef[], p: Progress): LevelDef | null {
  return sortLevels(levels).find((l) => !levelComplete(l, p)) ?? null;
}

// ---------------------------------------------------------------- time and streaks
export const MAX_SESSION_SECONDS = 30 * 60;
export const cappedSeconds = (startedMs: number, nowMs: number) => Math.max(0, Math.min(MAX_SESSION_SECONDS, Math.floor((nowMs - startedMs) / 1000)));
/** Calendar day in Nigeria (UTC+1, no daylight saving). */
export const dayKey = (ms: number) => new Date(ms + 3_600_000).toISOString().slice(0, 10);
export function bumpStreak(s: { last: string; count: number }, nowMs: number) {
  const today = dayKey(nowMs);
  if (s.last === today) return s;
  return { last: today, count: s.last === dayKey(nowMs - 86_400_000) ? s.count + 1 : 1 };
}

/** Whether a lesson/activity may be completed now. */
export function canComplete(item: ItemDef, startedMs: number | undefined, nowMs: number): { ok: true; seconds: number } | { ok: false; reason: string } {
  if (item.type === 'assessment') return { ok: false, reason: 'Assessments are completed by submitting them.' };
  if (startedMs === undefined) return { ok: false, reason: 'Open the lesson before completing it.' };
  const secs = cappedSeconds(startedMs, nowMs);
  const need = Math.max(0, Math.min(item.minSeconds ?? 0, MAX_SESSION_SECONDS));
  if (Math.floor((nowMs - startedMs) / 1000) < need) return { ok: false, reason: `Spend a little more time on this lesson first (about ${Math.ceil(need - (nowMs - startedMs) / 1000)} seconds).` };
  return { ok: true, seconds: secs };
}

// ---------------------------------------------------------------- attempts
export interface AssessmentRules { passMark: number; maxAttempts?: number; cooldownMinutes?: number; timeLimitSec?: number }
export function canAttempt(rules: AssessmentRules, ap: AssessmentProgress | undefined, nowMs: number): { ok: true } | { ok: false; reason: string; retryAtMs?: number } {
  if (ap?.passed) return { ok: false, reason: 'You have already passed this assessment.' };
  const used = ap?.attempts ?? 0;
  if ((rules.maxAttempts ?? 0) > 0 && used >= (rules.maxAttempts as number)) return { ok: false, reason: 'You have used all attempts. Ask your teacher to reset this assessment.' };
  const cool = (rules.cooldownMinutes ?? 0) * 60_000;
  if (cool > 0 && ap?.lastSubmittedMs && nowMs < ap.lastSubmittedMs + cool) {
    return { ok: false, reason: 'Please review the lesson before trying again.', retryAtMs: ap.lastSubmittedMs + cool };
  }
  return { ok: true };
}
export const SUBMIT_GRACE_MS = 20_000;
export const deadlineMs = (startedMs: number, timeLimitSec?: number) => (timeLimitSec && timeLimitSec > 0 ? startedMs + timeLimitSec * 1000 + SUBMIT_GRACE_MS : null);
export const attemptExpired = (startedMs: number, nowMs: number, timeLimitSec?: number) => { const d = deadlineMs(startedMs, timeLimitSec); return d !== null && nowMs > d; };

// ---------------------------------------------------------------- Arabic text matching
const TASHKEEL = /[\u064B-\u065F\u0670]/g;
const TATWEEL = /\u0640/g;
/**
 * 'ignore'  : compares letters only (vowel marks and tatweel removed) - for meaning and vocabulary answers.
 * 'strict'  : vowel marks must match; the order of stacked marks (shaddah + fathah) does not matter - for spelling and vowelling.
 */
export function normaliseText(s: string, mode: 'ignore' | 'strict' = 'ignore'): string {
  let t = String(s).normalize('NFC').replace(TATWEEL, '').replace(/[\u200c\u200d\u200e\u200f]/g, '');
  if (mode === 'ignore') t = t.replace(TASHKEEL, '');
  else t = t.replace(/[\u064B-\u065F\u0670]{2,}/g, (run) => [...run].sort().join(''));
  return t.replace(/[.,!?;:\u060C\u061B\u061F"'()]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

// ---------------------------------------------------------------- grading
export type QType = 'mcq' | 'truefalse' | 'gap' | 'matching' | 'ordering' | 'writing' | 'speaking';
export const MANUAL_TYPES: QType[] = ['writing', 'speaking'];
export interface Question { id: string; type: QType; marks?: number; prompt?: string }
// Keys (staff-only document). Shapes by type:
//  mcq: { correct: string | string[] }   truefalse: { correct: boolean }   gap: { accepted: string[]; diacritics?: 'ignore'|'strict' }
//  matching: { pairs: Record<leftId, rightId> }   ordering: { order: string[] }   explanation?: string (all types)
export type AnswerKey = { correct?: string | string[] | boolean; accepted?: string[]; diacritics?: 'ignore' | 'strict'; pairs?: Record<string, string>; order?: string[]; explanation?: string };
export interface QResult { earned: number; max: number; correct: boolean | null; pending?: boolean }
export interface GradeOut { score: number; maxScore: number; pct: number; perQuestion: Record<string, QResult>; hasPending: boolean }

const sameSet = (a: string[], b: string[]) => { const x = [...a].sort(), y = [...b].sort(); return x.length === y.length && x.every((v, i) => v === y[i]); };
const asStrArray = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') as string[] : typeof v === 'string' ? [v] : []);

export function gradeQuestion(q: Question, key: AnswerKey | undefined, answer: unknown): QResult {
  const max = q.marks ?? 1;
  if (MANUAL_TYPES.includes(q.type)) return { earned: 0, max, correct: null, pending: true };
  const wrong: QResult = { earned: 0, max, correct: false };
  if (!key || answer === undefined || answer === null) return wrong;
  const full: QResult = { earned: max, max, correct: true };
  switch (q.type) {
    case 'mcq': {
      const want = asStrArray(key.correct); const got = asStrArray(answer);
      return want.length > 0 && sameSet(want, got) ? full : wrong;
    }
    case 'truefalse': return typeof answer === 'boolean' && answer === key.correct ? full : wrong;
    case 'gap': {
      if (typeof answer !== 'string') return wrong;
      const mode = key.diacritics === 'strict' ? 'strict' : 'ignore';
      const got = normaliseText(answer, mode);
      return got !== '' && (key.accepted ?? []).some((a) => normaliseText(a, mode) === got) ? full : wrong;
    }
    case 'matching': {
      const pairs = key.pairs ?? {}; const ids = Object.keys(pairs);
      if (ids.length === 0 || typeof answer !== 'object' || Array.isArray(answer)) return wrong;
      const a = answer as Record<string, unknown>;
      const right = ids.filter((l) => a[l] === pairs[l]).length;
      const earned = Math.round((max * right / ids.length) * 100) / 100;
      return { earned, max, correct: right === ids.length };
    }
    case 'ordering': {
      const want = key.order ?? []; const got = asStrArray(answer);
      return want.length > 0 && want.length === got.length && want.every((x, i) => x === got[i]) ? full : wrong;
    }
    default: return wrong;
  }
}

export function gradeAttempt(questions: Question[], keys: Record<string, AnswerKey>, answers: Record<string, unknown>): GradeOut {
  const perQuestion: Record<string, QResult> = {};
  let score = 0, maxScore = 0, hasPending = false;
  for (const q of questions) {
    const r = gradeQuestion(q, keys[q.id], answers[q.id]);
    perQuestion[q.id] = r; score += r.earned; maxScore += r.max; hasPending ||= !!r.pending;
  }
  return { score: Math.round(score * 100) / 100, maxScore, pct: maxScore > 0 ? Math.round((score / maxScore) * 10_000) / 100 : 0, perQuestion, hasPending };
}
export const passes = (pct: number, passMark: number) => pct + 1e-9 >= passMark;

/** Applies manual marks (writing/speaking) given by a marker, capped to each question's maximum. */
export function applyManualMarks(g: GradeOut, marks: Record<string, number>): GradeOut {
  const perQuestion = { ...g.perQuestion };
  for (const [id, r] of Object.entries(perQuestion)) {
    if (!r.pending) continue;
    const m = marks[id];
    if (typeof m === 'number' && Number.isFinite(m)) perQuestion[id] = { earned: Math.max(0, Math.min(r.max, Math.round(m * 100) / 100)), max: r.max, correct: m >= r.max, pending: false };
  }
  let score = 0, maxScore = 0, hasPending = false;
  for (const r of Object.values(perQuestion)) { score += r.earned; maxScore += r.max; hasPending ||= !!r.pending; }
  return { score: Math.round(score * 100) / 100, maxScore, pct: maxScore > 0 ? Math.round((score / maxScore) * 10_000) / 100 : 0, perQuestion, hasPending };
}

/** Rejects oversized or malformed answers before grading. Returns a clean copy. */
export function cleanAnswers(raw: unknown, questions: Question[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const src = raw as Record<string, unknown>;
  for (const q of questions) {
    const v = src[q.id];
    if (v === undefined) continue;
    const limit = q.type === 'writing' ? 20_000 : 2_000;
    if (JSON.stringify(v).length > limit * 2) continue;
    out[q.id] = v;
  }
  return out;
}

// ---------------------------------------------------------------- access policy
export interface ArabicSettings { enabled: boolean; mode: 'free' | 'restricted' | 'enrolment' }
export interface Grant { kind: 'user' | 'class'; targetId: string; levelIds: string[]; revoked?: boolean }
/**
 * free: every active student. restricted / enrolment: needs a grant for the student or their class.
 * A revoked grant on the student personally overrides a class grant. '*' in levelIds means every level.
 */
export function accessFor(settings: ArabicSettings | null, userGrant: Grant | null, classGrant: Grant | null): { allowed: boolean; levelIds: string[] | '*'; reason?: string } {
  if (!settings || !settings.enabled) return { allowed: false, levelIds: [], reason: 'Arabic learning is not switched on yet.' };
  if (settings.mode === 'free') return { allowed: true, levelIds: '*' };
  if (userGrant?.revoked) return { allowed: false, levelIds: [], reason: 'Your access to Arabic learning has been removed. Please contact your teacher.' };
  const live = [userGrant, classGrant].filter((g): g is Grant => !!g && !g.revoked);
  if (live.length === 0) return { allowed: false, levelIds: [], reason: 'You have not been given access to Arabic learning yet.' };
  if (live.some((g) => g.levelIds.includes('*'))) return { allowed: true, levelIds: '*' };
  return { allowed: true, levelIds: [...new Set(live.flatMap((g) => g.levelIds))] };
}
export const levelAllowed = (acc: { levelIds: string[] | '*' }, levelId: string) => acc.levelIds === '*' || acc.levelIds.includes(levelId);

// ---------------------------------------------------------------- admin: changing someone's role, class or active flag
export const ROLES = ['student', 'teacher', 'content_editor', 'admin'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export interface ProfilePatch { role?: unknown; classId?: unknown; active?: unknown }
/** Only an admin may change profiles; nobody may change their own role or active flag (prevents locking yourself out). */
export function validateProfilePatch(actorRole: string, actorId: string, targetId: string, p: ProfilePatch):
  { ok: true; update: Record<string, unknown> } | { ok: false; reason: string } {
  if (actorRole !== 'admin') return { ok: false, reason: 'Only an administrator can change accounts.' };
  if (!UUID.test(targetId)) return { ok: false, reason: 'Invalid account.' };
  const update: Record<string, unknown> = {};
  if (p.role !== undefined) {
    if (!(ROLES as readonly string[]).includes(String(p.role))) return { ok: false, reason: 'Unknown role.' };
    if (targetId === actorId) return { ok: false, reason: 'You cannot change your own role.' };
    update.role = p.role;
  }
  if (p.active !== undefined) {
    if (typeof p.active !== 'boolean') return { ok: false, reason: 'Invalid value.' };
    if (targetId === actorId && p.active === false) return { ok: false, reason: 'You cannot deactivate your own account.' };
    update.active = p.active;
  }
  if (p.classId !== undefined) {
    const c = String(p.classId ?? '').trim();
    if (c !== '' && !/^[A-Za-z0-9_-]{1,80}$/.test(c)) return { ok: false, reason: 'Class names may use letters, numbers, - and _ only.' };
    update.class_id = c === '' ? null : c;
  }
  return Object.keys(update).length ? { ok: true, update } : { ok: false, reason: 'Nothing to change.' };
}
