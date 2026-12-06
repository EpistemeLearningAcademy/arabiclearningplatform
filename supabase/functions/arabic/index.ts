// Kalimati Arabic LMS gateway (Supabase Edge Function). The ONLY writer of progress and attempts.
//
// Students cannot write progress or read lessons, questions or keys directly (see migrations/0001_arabic_lms.sql). They call this function,
// which checks the login, the access policy and the lesson order (engine.ts), releases content, grades quizzes and saves progress.
//
// Deploy:  supabase functions deploy arabic --no-verify-jwt      (the login is checked inside, see verify())
// Secrets: ALLOWED_ORIGINS (optional, comma separated). SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  accessFor, applyManualMarks, attemptExpired, bumpStreak, canAttempt, canComplete, cappedSeconds, cleanAnswers, currentLevel, deadlineMs,
  emptyProgress, findAssessmentItem, findItem, gradeAttempt, itemStates, levelAllowed, levelComplete, levelItems, levelUnlocked, passes, sortLevels, validateProfilePatch,
  type AnswerKey, type ArabicSettings, type AssessmentRules, type GradeOut, type Grant, type LevelDef, type Progress, type Question,
} from './engine.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
const ORIGINS = (env('ALLOWED_ORIGINS') || 'https://epistemelearningacademy.github.io').split(',').map((s) => s.trim()).filter(Boolean);
const STAFF_REVIEWERS = ['admin', 'teacher'];
const ID = /^[A-Za-z0-9_-]{1,80}$/;

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }
class Conflict extends Error {}

function cors(req: Request): Record<string, string> {
  const o = req.headers.get('origin') ?? '';
  const ok = ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o);
  return { 'Access-Control-Allow-Origin': ok ? o : ORIGINS[0]!, 'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' };
}
const json = (req: Request, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });

const hits = new Map<string, { n: number; t: number }>();
function throttle(uid: string) {
  const now = Date.now(); const h = hits.get(uid);
  if (!h || now - h.t > 60_000) { hits.set(uid, { n: 1, t: now }); return; }
  if (++h.n > 90) throw new HttpError(429, 'Too many requests. Wait a minute and try again.');
}

/** Checks the Supabase login token and returns the user id. */
async function verify(req: Request): Promise<string> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Please sign in again.');
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Your session is not valid. Sign in again.');
  return data.user.id;
}

// ------------------------------------------------------------------ database helpers (service role: bypasses RLS, so every check is in this file)
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
function must<T>(r: { data: T | null; error: { message: string } | null }, what: string): T | null {
  if (r.error) { console.error(what, r.error.message); throw new HttpError(502, 'Could not load your learning data. Try again.'); }
  return r.data;
}
async function commit(a: { uid: string; progress?: { data: Progress; version: number }; attempt?: { id: string; data: Row; version: number } }) {
  const { error } = await sb.rpc('arabic_commit', {
    p_user: a.uid, p_progress: a.progress?.data ?? null, p_progress_version: a.progress?.version ?? null,
    p_attempt_id: a.attempt?.id ?? null, p_attempt: a.attempt?.data ?? null, p_attempt_version: a.attempt?.version ?? null,
  });
  if (!error) return;
  if (/conflict/i.test(error.message)) throw new Conflict();
  console.error('commit failed', error.message); throw new HttpError(502, 'Could not save your progress. Try again.');
}
async function retry<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      if (i >= 3) throw new HttpError(409, 'Your progress changed in another window. Please try again.');
    }
  }
}

// ------------------------------------------------------------------ loading
interface User { uid: string; role: string; classId: string; name: string }
async function loadUser(uid: string): Promise<User> {
  const p = must(await sb.from('profiles').select('id, full_name, role, class_id, active').eq('id', uid).maybeSingle(), 'profile') as Row | null;
  if (!p) throw new HttpError(403, 'No profile for this account.');
  if (!p.active) throw new HttpError(403, 'This account is not active.');
  return { uid, role: String(p.role), classId: p.class_id ? String(p.class_id) : '', name: String(p.full_name ?? '') };
}
async function loadLevels(): Promise<LevelDef[]> {
  const rows = (must(await sb.from('levels').select('id, title, sort_order, published, final_assessment_id, level_items(id, position, type, title, mandatory, min_seconds, assessment_id)'), 'levels') ?? []) as Row[];
  return rows.map((l) => ({
    id: l.id, title: l.title, order: Number(l.sort_order), published: l.published !== false, finalAssessmentId: l.final_assessment_id || undefined,
    items: ((l.level_items ?? []) as Row[]).sort((a, b) => a.position - b.position).map((i) => ({
      id: i.id, type: i.type, title: i.title, mandatory: i.mandatory, minSeconds: i.min_seconds || undefined, assessmentId: i.assessment_id || undefined,
    })),
  }));
}
async function loadAccess(u: User) {
  const ids = [`user_${u.uid}`, ...(u.classId && ID.test(u.classId) ? [`class_${u.classId}`] : [])];
  const [s, g] = await Promise.all([
    sb.from('app_settings').select('value').eq('key', 'arabic').maybeSingle(),
    sb.from('access_grants').select('id, kind, target_id, level_ids, revoked').in('id', ids),
  ]);
  const sv = (must(s, 'settings') as Row | null)?.value as Row | undefined;
  const grants = (must(g, 'grants') ?? []) as Row[];
  const toGrant = (r?: Row): Grant | null => (r ? { kind: r.kind, targetId: r.target_id, levelIds: r.level_ids ?? [], revoked: r.revoked === true } : null);
  const settings: ArabicSettings | null = sv ? { enabled: sv.enabled === true, mode: (['free', 'restricted', 'enrolment'].includes(sv.mode) ? sv.mode : 'restricted') as ArabicSettings['mode'] } : null;
  return accessFor(settings, toGrant(grants.find((r) => r.kind === 'user')), toGrant(grants.find((r) => r.kind === 'class')));
}
const progressOf = (uid: string, data: Row | undefined): Progress => {
  const e = emptyProgress(uid); const x = data ?? {};
  const obj = (k: string) => (x[k] && typeof x[k] === 'object' && !Array.isArray(x[k]) ? x[k] : {}) as never;
  return { uid, lessons: obj('lessons'), activities: obj('activities'), assessments: obj('assessments'), open: obj('open'), levelsCompleted: obj('levelsCompleted'),
    secondsTotal: Number(x.secondsTotal ?? 0), streak: (x.streak as Progress['streak']) ?? e.streak };
};
async function readProgress(uid: string) {
  const r = must(await sb.from('progress').select('data, version').eq('user_id', uid).maybeSingle(), 'progress') as Row | null;
  return { p: progressOf(uid, r?.data), version: r ? Number(r.version) : 0 };
}
async function mutateProgress<T>(uid: string, fn: (p: Progress, now: number) => { out: T }): Promise<T> {
  return retry(async () => {
    const { p, version } = await readProgress(uid); const now = Date.now();
    const { out } = fn(p, now);
    await commit({ uid, progress: { data: p, version } });
    return out;
  });
}
async function audit(actor: User, action: string, target: string, detail: string) {
  const { error } = await sb.from('audit_log').insert({ actor: actor.uid, action, target, detail: detail.slice(0, 500) });
  if (error) console.warn('audit failed', error.message);
}

// ------------------------------------------------------------------ views
const LESSON_FIELDS = ['title', 'objectives', 'minutes', 'explanation', 'examples', 'practice', 'summary', 'video'];
const PUBLIC_Q = ['id', 'type', 'prompt', 'promptAr', 'options', 'left', 'right', 'tokens', 'marks', 'maxLength', 'multi', 'audioId', 'imageUrl', 'passage'];
const publicQuestion = (q: Row) => Object.fromEntries(PUBLIC_Q.filter((k) => q[k] !== undefined).map((k) => [k, q[k]]));

function statusView(levels: LevelDef[], p: Progress, access: ReturnType<typeof accessFor>) {
  const cur = currentLevel(levels, p);
  return {
    access: { allowed: access.allowed, reason: access.reason ?? null },
    currentLevelId: cur?.id ?? null,
    progress: { lessonsCompleted: Object.keys(p.lessons).length, activitiesCompleted: Object.keys(p.activities).length, secondsTotal: p.secondsTotal, streak: p.streak },
    levels: sortLevels(levels).map((l) => {
      const allowed = access.allowed && levelAllowed(access, l.id);
      const st = itemStates(levels, l, p);
      return {
        id: l.id, order: l.order, title: l.title ?? l.id, allowed, unlocked: allowed && levelUnlocked(levels, l.id, p), complete: levelComplete(l, p),
        items: levelItems(l).map((i) => {
          const ap = i.assessmentId ? p.assessments[i.assessmentId] : undefined;
          return { id: i.id, type: i.type, title: i.title ?? i.id, mandatory: i.mandatory !== false, assessmentId: i.assessmentId ?? null,
            state: allowed ? st[i.id] : 'locked', attempts: ap?.attempts ?? 0, bestPct: ap?.bestPct ?? null, passed: ap?.passed ?? false };
        }),
      };
    }),
  };
}
function markLevelCompletion(levels: LevelDef[], p: Progress, now: number): string[] {
  const done: string[] = [];
  for (const l of sortLevels(levels)) if (levelComplete(l, p) && !p.levelsCompleted[l.id]) { p.levelsCompleted[l.id] = now; done.push(l.id); }
  return done;
}
async function studentContext(uid: string) {
  const user = await loadUser(uid);
  if (user.role !== 'student') throw new HttpError(403, 'Arabic lessons are for student accounts.');
  const [access, levels] = await Promise.all([loadAccess(user), loadLevels()]);
  return { user, access, levels };
}
const needId = (v: unknown, what: string) => { const s = String(v ?? ''); if (!ID.test(s)) throw new HttpError(400, `Invalid ${what}.`); return s; };

/** Item must be reachable: access allows the level, and the item is done (revision) or open (all earlier mandatory items done). */
function reach(ctx: Awaited<ReturnType<typeof studentContext>>, p: Progress, levelId: string, itemId: string) {
  if (!ctx.access.allowed) throw new HttpError(403, ctx.access.reason ?? 'No access.');
  const f = findItem(ctx.levels, levelId, itemId);
  if (!f) throw new HttpError(404, 'That lesson was not found.');
  if (!levelAllowed(ctx.access, f.level.id)) throw new HttpError(403, 'You do not have access to this level.');
  const state = itemStates(ctx.levels, f.level, p)[f.item.id];
  if (state === 'locked') throw new HttpError(403, 'Complete the earlier lessons first.');
  return { ...f, state };
}

// ------------------------------------------------------------------ assessments
interface AttemptDoc { uid: string; assessmentId: string; levelId: string; n: number; startedMs: number; status: string; questionIds: string[]; timeLimitSec: number }
function settle(p: Progress, levels: LevelDef[], a: AttemptDoc, rules: AssessmentRules, questions: Question[], keys: Record<string, AnswerKey>, answers: Record<string, unknown>, now: number) {
  const g = gradeAttempt(questions, keys, answers);
  const prev = p.assessments[a.assessmentId];
  const passed = !g.hasPending && passes(g.pct, rules.passMark);
  p.assessments[a.assessmentId] = {
    attempts: Math.max(prev?.attempts ?? 0, a.n), bestPct: g.hasPending ? prev?.bestPct ?? 0 : Math.max(prev?.bestPct ?? 0, g.pct), passed: prev?.passed || passed,
    ...(passed && !prev?.passed ? { passedMs: now } : prev?.passedMs ? { passedMs: prev.passedMs } : {}), lastSubmittedMs: now,
  };
  p.secondsTotal += cappedSeconds(a.startedMs, now); p.streak = bumpStreak(p.streak, now);
  return { g, passed, status: g.hasPending ? 'pending_review' : 'submitted', levelsDone: markLevelCompletion(levels, p, now) };
}
async function loadAssessment(id: string) {
  const [a, k] = await Promise.all([sb.from('assessments').select('*').eq('id', id).maybeSingle(), sb.from('assessment_keys').select('answers').eq('assessment_id', id).maybeSingle()]);
  const ad = must(a, 'assessment') as Row | null; const kd = must(k, 'keys') as Row | null;
  if (!ad || !ad.published) throw new HttpError(404, 'This assessment is not available.');
  const questions = (Array.isArray(ad.questions) ? ad.questions : []) as (Question & Row)[];
  const keys = (kd?.answers ?? {}) as Record<string, AnswerKey>;
  const rules: AssessmentRules = { passMark: Number(ad.pass_mark), maxAttempts: ad.max_attempts, cooldownMinutes: ad.cooldown_minutes, timeLimitSec: ad.time_limit_sec };
  return { title: String(ad.title), questions, keys, rules, reveal: String(ad.reveal) };
}
async function readAttempt(id: string) {
  const r = must(await sb.from('attempts').select('data, version').eq('id', id).maybeSingle(), 'attempt') as Row | null;
  return r ? { data: r.data as Row, version: Number(r.version) } : null;
}
function feedback(g: GradeOut, keys: Record<string, AnswerKey>, showKey: boolean) {
  return Object.fromEntries(Object.entries(g.perQuestion).map(([id, r]) => {
    const { explanation, ...answer } = keys[id] ?? {};
    return [id, { ...r, explanation: explanation ?? null, ...(showKey ? { answer } : {}) }];
  }));
}

// ------------------------------------------------------------------ actions
// deno-lint-ignore no-explicit-any
async function handle(req: Request, b: any): Promise<unknown> {
  const uid = await verify(req); throttle(uid);
  const action = String(b.action ?? '');

  if (action === 'status') {
    const ctx = await studentContext(uid);
    return statusView(ctx.levels, (await readProgress(uid)).p, ctx.access);
  }

  if (action === 'open-item') {
    const ctx = await studentContext(uid); const levelId = needId(b.levelId, 'level'); const itemId = needId(b.itemId, 'item');
    await mutateProgress(uid, (p, now) => {
      const { item, state } = reach(ctx, p, levelId, itemId);
      if (item.type === 'assessment') throw new HttpError(400, 'Start assessments from the assessment page.');
      if (state !== 'done' && !p.open[itemId]) p.open[itemId] = { startedMs: now };
      return { out: true };
    });
    return { ok: true };
  }

  if (action === 'get-lesson') {
    // Lesson content is released here only, so typing a lesson address cannot skip the sequence.
    const ctx = await studentContext(uid); const levelId = needId(b.levelId, 'level'); const itemId = needId(b.itemId, 'item');
    const out = await mutateProgress(uid, (p, now) => {
      const { item, state } = reach(ctx, p, levelId, itemId);
      if (item.type !== 'lesson') throw new HttpError(400, 'That item is not a lesson.');
      if (state !== 'done' && !p.open[itemId]) p.open[itemId] = { startedMs: now };
      return { out: { state, minSeconds: item.minSeconds ?? 0, startedMs: p.open[itemId]?.startedMs ?? null, nowMs: now } };
    });
    const L = must(await sb.from('lessons').select('content, published').eq('id', itemId).maybeSingle(), 'lesson') as Row | null;
    if (!L || !L.published) throw new HttpError(404, 'This lesson is not available yet.');
    return { ...out, lesson: Object.fromEntries(LESSON_FIELDS.filter((k) => L.content?.[k] !== undefined).map((k) => [k, L.content[k]])) };
  }

  if (action === 'complete-item') {
    const ctx = await studentContext(uid); const levelId = needId(b.levelId, 'level'); const itemId = needId(b.itemId, 'item');
    const out = await mutateProgress(uid, (p, now) => {
      const { item, state } = reach(ctx, p, levelId, itemId);
      if (state === 'done') return { out: { already: true, levelsCompleted: [] as string[] } };
      const ok = canComplete(item, p.open[itemId]?.startedMs, now);
      if (!ok.ok) throw new HttpError(400, ok.reason);
      (item.type === 'lesson' ? p.lessons : p.activities)[itemId] = { completedMs: now, seconds: ok.seconds };
      delete p.open[itemId]; p.secondsTotal += ok.seconds; p.streak = bumpStreak(p.streak, now);
      return { out: { already: false, levelsCompleted: markLevelCompletion(ctx.levels, p, now) } };
    });
    return { ok: true, ...out };
  }

  if (action === 'start-assessment') {
    const ctx = await studentContext(uid); const aid = needId(b.assessmentId, 'assessment');
    const found = findAssessmentItem(ctx.levels, aid);
    if (!found) throw new HttpError(404, 'That assessment is not part of the course.');
    const A = await loadAssessment(aid);
    return await retry(async () => {
      const { p, version } = await readProgress(uid); const now = Date.now();
      reach(ctx, p, found.level.id, found.item.id);
      const ap = p.assessments[aid]; const n = (ap?.attempts ?? 0) + 1; const attemptId = `${uid}_${aid}_${n}`;
      const existing = await readAttempt(attemptId);
      if (existing && existing.data.status === 'in_progress') {
        const a = existing.data as unknown as AttemptDoc;
        if (!attemptExpired(a.startedMs, now, a.timeLimitSec)) {
          const qs = A.questions.filter((q) => a.questionIds.includes(q.id));
          return { attemptId, resumed: true, title: A.title, startedMs: a.startedMs, nowMs: now, deadlineMs: deadlineMs(a.startedMs, a.timeLimitSec), passMark: A.rules.passMark, questions: qs.map(publicQuestion) };
        }
        // Timed out without submitting: the attempt still counts, so walking away cannot reset the clock.
        const s = settle(p, ctx.levels, a, A.rules, A.questions.filter((q) => a.questionIds.includes(q.id)), A.keys, {}, now);
        await commit({ uid, progress: { data: p, version }, attempt: { id: attemptId, version: existing.version,
          data: { ...existing.data, status: s.status, answers: {}, score: s.g.score, maxScore: s.g.maxScore, pct: s.g.pct, passed: s.passed, perQuestion: s.g.perQuestion, submittedMs: now, timedOut: true } } });
        return { timedOut: true, message: 'Your previous attempt ran out of time and was marked. You can start again when you are ready.' };
      }
      const ok = canAttempt(A.rules, ap, now);
      if (!ok.ok) throw new HttpError(403, ok.reason);
      const doc: AttemptDoc = { uid, assessmentId: aid, levelId: found.level.id, n, startedMs: now, status: 'in_progress', questionIds: A.questions.map((q) => q.id), timeLimitSec: A.rules.timeLimitSec ?? 0 };
      await commit({ uid, attempt: { id: attemptId, data: doc as unknown as Row, version: existing?.version ?? 0 } });
      return { attemptId, resumed: false, title: A.title, startedMs: now, nowMs: now, deadlineMs: deadlineMs(now, doc.timeLimitSec), passMark: A.rules.passMark, questions: A.questions.map(publicQuestion) };
    });
  }

  if (action === 'submit-assessment') {
    const ctx = await studentContext(uid); const aid = needId(b.assessmentId, 'assessment');
    const found = findAssessmentItem(ctx.levels, aid);
    if (!found) throw new HttpError(404, 'That assessment is not part of the course.');
    const A = await loadAssessment(aid);
    return await retry(async () => {
      const { p, version } = await readProgress(uid); const now = Date.now();
      reach(ctx, p, found.level.id, found.item.id);
      const n = (p.assessments[aid]?.attempts ?? 0) + 1; const attemptId = `${uid}_${aid}_${n}`;
      const ex = await readAttempt(attemptId);
      if (!ex || ex.data.status !== 'in_progress') throw new HttpError(400, 'There is no attempt in progress. Start the assessment first.');
      const a = ex.data as unknown as AttemptDoc;
      const qs = A.questions.filter((q) => a.questionIds.includes(q.id));
      const late = attemptExpired(a.startedMs, now, a.timeLimitSec);
      const answers = late ? {} : cleanAnswers(b.answers, qs);   // answers that arrive after the deadline are not accepted
      const s = settle(p, ctx.levels, a, A.rules, qs, A.keys, answers, now);
      await commit({ uid, progress: { data: p, version }, attempt: { id: attemptId, version: ex.version,
        data: { ...ex.data, status: s.status, answers, score: s.g.score, maxScore: s.g.maxScore, pct: s.g.pct, passed: s.passed, perQuestion: s.g.perQuestion, submittedMs: now, timedOut: late } } });
      const ap = p.assessments[aid]!;
      const exhausted = !canAttempt(A.rules, ap, now + 1e12).ok && !ap.passed;
      const showKey = A.reveal === 'always' || (A.reveal === 'after_pass' && (s.passed || exhausted));
      return {
        status: s.status, late, score: s.g.score, maxScore: s.g.maxScore, pct: s.g.pct, passMark: A.rules.passMark, passed: s.passed, pendingReview: s.g.hasPending,
        attemptsUsed: ap.attempts, attemptsAllowed: A.rules.maxAttempts || null, levelsCompleted: s.levelsDone,
        feedback: feedback(s.g, A.keys, showKey), message: late ? 'Time was up, so your answers were not accepted.' : s.g.hasPending ? 'Your written or spoken answers will be marked by your teacher.' : undefined,
      };
    });
  }

  // ---- staff actions (teacher / admin)
  if (action === 'review-attempt' || action === 'reset-assessment') {
    const staff = await loadUser(uid);
    if (!STAFF_REVIEWERS.includes(staff.role)) throw new HttpError(403, 'Your role cannot do this.');
    const levels = await loadLevels();

    if (action === 'reset-assessment') {
      const target = String(b.uid ?? ''); const aid = needId(b.assessmentId, 'assessment');
      if (!/^[0-9a-f-]{36}$/i.test(target)) throw new HttpError(400, 'Invalid student.');
      await mutateProgress(target, (p) => { const ap = p.assessments[aid]; if (!ap || ap.passed) throw new HttpError(400, 'Nothing to reset: this assessment has not been failed.'); p.assessments[aid] = { ...ap, attempts: 0, lastSubmittedMs: undefined } as never; return { out: true }; });
      await audit(staff, 'arabic.assessment.reset', `${target}/${aid}`, String(b.note ?? ''));
      return { ok: true };
    }

    const attemptId = String(b.attemptId ?? ''); if (!/^[0-9a-f-]{36}_[A-Za-z0-9_-]{1,80}_\d{1,3}$/i.test(attemptId)) throw new HttpError(400, 'Invalid attempt.');
    const marks: Record<string, number> = {};
    for (const [k, v] of Object.entries((b.marks ?? {}) as Row)) if (ID.test(k) && typeof v === 'number') marks[k] = v;
    return await retry(async () => {
      const ex = await readAttempt(attemptId);
      if (!ex || ex.data.status !== 'pending_review') throw new HttpError(400, 'This attempt is not waiting for marking.');
      const a = ex.data as unknown as AttemptDoc & { perQuestion: GradeOut['perQuestion'] };
      const A = await loadAssessment(a.assessmentId);
      const g = applyManualMarks({ score: 0, maxScore: 0, pct: 0, perQuestion: a.perQuestion, hasPending: true }, marks);
      if (g.hasPending) throw new HttpError(400, 'Mark every written or spoken question before finishing.');
      const passed = passes(g.pct, A.rules.passMark); const now = Date.now();
      const { p, version } = await readProgress(a.uid);
      const prev = p.assessments[a.assessmentId];
      p.assessments[a.assessmentId] = { attempts: Math.max(prev?.attempts ?? 0, a.n), bestPct: Math.max(prev?.bestPct ?? 0, g.pct), passed: prev?.passed || passed, ...(passed && !prev?.passed ? { passedMs: now } : prev?.passedMs ? { passedMs: prev.passedMs } : {}), ...(prev?.lastSubmittedMs ? { lastSubmittedMs: prev.lastSubmittedMs } : {}) };
      markLevelCompletion(levels, p, now);
      await commit({ uid: a.uid, progress: { data: p, version }, attempt: { id: attemptId, version: ex.version, data: { ...ex.data, status: 'submitted', score: g.score, maxScore: g.maxScore, pct: g.pct, passed, perQuestion: g.perQuestion, reviewedBy: uid, reviewedMs: now } } });
      await audit(staff, 'arabic.attempt.review', attemptId, `${g.pct}% ${passed ? 'pass' : 'fail'}`);
      return { ok: true, pct: g.pct, passed };
    });
  }

  // ---- admin: change a person's role, class or active flag (clients cannot do this directly; see migration 0001)
  if (action === 'admin-set-profile') {
    const actor = await loadUser(uid);
    const v = validateProfilePatch(actor.role, uid, String(b.uid ?? ''), { role: b.role, classId: b.classId, active: b.active });
    if (!v.ok) throw new HttpError(403, v.reason);
    const { error } = await sb.from('profiles').update(v.update).eq('id', String(b.uid));
    if (error) { console.error('profile update', error.message); throw new HttpError(502, 'Could not save the change.'); }
    await audit(actor, 'arabic.profile.update', String(b.uid), JSON.stringify(v.update));
    return { ok: true };
  }

  throw new HttpError(400, 'Unknown action.');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return json(req, 405, { error: 'Use POST.' });
  try { return json(req, 200, await handle(req, await req.json().catch(() => ({})))); }
  catch (e) {
    if (e instanceof HttpError) return json(req, e.status, { error: e.message });
    console.error(e); return json(req, 500, { error: 'Something went wrong.' });
  }
});
