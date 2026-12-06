import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import {
  accessFor, applyManualMarks, attemptExpired, bumpStreak, canAttempt, canComplete, cleanAnswers, currentLevel, dayKey, emptyProgress, findAssessmentItem,
  gradeAttempt, itemStates, levelComplete, levelUnlocked, normaliseText, passes, validateProfilePatch, type LevelDef, type Progress, type Question,
} from '../supabase/functions/arabic/engine.ts';

const L1: LevelDef = { id: 'a1', order: 1, items: [{ id: 'l1', type: 'lesson' }, { id: 'l2', type: 'lesson' }, { id: 'opt', type: 'activity', mandatory: false }, { id: 'q1', type: 'assessment', assessmentId: 'quiz1' }], finalAssessmentId: 'final-a1' };
const L2: LevelDef = { id: 'a2', order: 2, items: [{ id: 'm1', type: 'lesson' }], finalAssessmentId: 'final-a2' };
const L3: LevelDef = { id: 'b1', order: 3, items: [{ id: 'n1', type: 'lesson' }] };
const levels = [L3, L1, L2]; // deliberately unsorted
const prog = (f: (p: Progress) => void) => { const p = emptyProgress('u1'); f(p); return p; };
const done = (ms = 1) => ({ completedMs: ms, seconds: 60 });
const pass = () => ({ attempts: 1, bestPct: 90, passed: true, passedMs: 1 });

describe('sequential unlocking', () => {
  it('opens only the first lesson for a new learner', () => {
    const st = itemStates(levels, L1, emptyProgress('u1'));
    expect(st).toEqual({ l1: 'open', l2: 'locked', opt: 'locked', q1: 'locked', final_a1: 'locked' });
  });
  it('opens the next item once the previous mandatory one is done, and keeps done items open for revision', () => {
    const st = itemStates(levels, L1, prog((p) => { p.lessons.l1 = done(); }));
    expect(st.l1).toBe('done'); expect(st.l2).toBe('open'); expect(st.q1).toBe('locked');
  });
  it('optional items do not block what follows them', () => {
    const p = prog((x) => { x.lessons.l1 = done(); x.lessons.l2 = done(); });
    const st = itemStates(levels, L1, p);
    expect(st.opt).toBe('open'); expect(st.q1).toBe('open'); // quiz is open even though the optional activity is not done
  });
  it('a later level stays locked until the earlier level (including its final assessment) is complete', () => {
    const p = prog((x) => { x.lessons.l1 = done(); x.lessons.l2 = done(); x.assessments.quiz1 = pass(); });
    expect(levelComplete(L1, p)).toBe(false);
    expect(levelUnlocked(levels, 'a2', p)).toBe(false);
    p.assessments['final-a1'] = pass();
    expect(levelComplete(L1, p)).toBe(true);
    expect(levelUnlocked(levels, 'a2', p)).toBe(true);
    expect(levelUnlocked(levels, 'b1', p)).toBe(false); // Advanced stays locked until A2 is finished
  });
  it('a FAILED assessment does not unlock anything', () => {
    const p = prog((x) => { x.lessons.l1 = done(); x.lessons.l2 = done(); x.assessments.quiz1 = { attempts: 2, bestPct: 40, passed: false }; });
    expect(itemStates(levels, L1, p).final_a1).toBe('locked');
    expect(levelUnlocked(levels, 'a2', p)).toBe(false);
  });
  it('treats an unknown or unpublished level as locked, and reports the learner\'s current level', () => {
    expect(levelUnlocked(levels, 'nope', emptyProgress('u1'))).toBe(false);
    expect(levelUnlocked([{ ...L1, published: false }, L2], 'a1', emptyProgress('u1'))).toBe(false);
    expect(currentLevel(levels, emptyProgress('u1'))?.id).toBe('a1');
  });
  it('a newly added mandatory lesson does not lock content a learner already completed', () => {
    const p = prog((x) => { x.lessons.l2 = done(); }); // l1 (earlier) never done
    expect(itemStates(levels, L1, p).l2).toBe('done');
  });
  it('finds which level an assessment belongs to', () => {
    expect(findAssessmentItem(levels, 'final-a2')?.level.id).toBe('a2');
    expect(findAssessmentItem(levels, 'missing')).toBeNull();
  });
});

describe('lesson completion and time', () => {
  const lesson = { id: 'l1', type: 'lesson' as const, minSeconds: 60 };
  it('needs the lesson to have been opened', () => { expect(canComplete(lesson, undefined, 1000).ok).toBe(false); });
  it('enforces the minimum time on the server clock', () => {
    expect(canComplete(lesson, 0, 30_000).ok).toBe(false);
    const r = canComplete(lesson, 0, 90_000); expect(r.ok && r.seconds).toBe(90);
  });
  it('caps counted study time so an open tab cannot inflate it', () => {
    const r = canComplete({ id: 'x', type: 'lesson' }, 0, 10 * 3_600_000); expect(r.ok && r.seconds).toBe(1800);
  });
  it('cannot complete an assessment as a lesson', () => { expect(canComplete({ id: 'q', type: 'assessment' }, 0, 1e9).ok).toBe(false); });
  it('counts streaks in Nigerian time', () => {
    const d1 = Date.UTC(2026, 11, 4, 12); const d2 = d1 + 86_400_000; const d4 = d1 + 3 * 86_400_000;
    expect(dayKey(Date.UTC(2026, 11, 4, 23, 30))).toBe('2026-12-05'); // 00:30 in Lagos
    let s = bumpStreak({ last: '', count: 0 }, d1); expect(s.count).toBe(1);
    expect(bumpStreak(s, d1 + 1000)).toEqual(s);
    s = bumpStreak(s, d2); expect(s.count).toBe(2);
    expect(bumpStreak(s, d4).count).toBe(1);
  });
});

describe('attempt rules', () => {
  const rules = { passMark: 70, maxAttempts: 2, cooldownMinutes: 10, timeLimitSec: 600 };
  it('allows a first attempt', () => { expect(canAttempt(rules, undefined, 0).ok).toBe(true); });
  it('applies the cooldown after a failed attempt', () => {
    const ap = { attempts: 1, bestPct: 50, passed: false, lastSubmittedMs: 1_000_000 };
    const r = canAttempt(rules, ap, 1_000_000 + 5 * 60_000); expect(r.ok).toBe(false);
    expect(canAttempt(rules, ap, 1_000_000 + 11 * 60_000).ok).toBe(true);
  });
  it('stops at the maximum number of attempts, and unlimited (0) never stops', () => {
    expect(canAttempt(rules, { attempts: 2, bestPct: 50, passed: false, lastSubmittedMs: 0 }, 1e12).ok).toBe(false);
    expect(canAttempt({ passMark: 70, maxAttempts: 0 }, { attempts: 50, bestPct: 50, passed: false }, 1e12).ok).toBe(true);
  });
  it('does not allow re-taking a passed assessment', () => { expect(canAttempt(rules, { attempts: 1, bestPct: 80, passed: true }, 1e12).ok).toBe(false); });
  it('time limit has a 20 second grace and no limit when 0', () => {
    expect(attemptExpired(0, 600_000 + 19_000, 600)).toBe(false);
    expect(attemptExpired(0, 600_000 + 21_000, 600)).toBe(true);
    expect(attemptExpired(0, 9e12, 0)).toBe(false);
  });
  it('compares pass marks inclusively', () => { expect(passes(70, 70)).toBe(true); expect(passes(69.99, 70)).toBe(false); });
});

describe('Arabic text matching', () => {
  it('ignores vowel marks and tatweel in meaning answers', () => { expect(normaliseText('كِتَابٌ')).toBe(normaliseText('كتاب')); expect(normaliseText('كتــاب')).toBe('كتاب'); });
  it('strict mode keeps vowel marks but not the order of stacked marks', () => {
    expect(normaliseText('كَتَبَ', 'strict')).not.toBe(normaliseText('كَتِبَ', 'strict'));
    expect(normaliseText('\u0628\u0651\u064E', 'strict')).toBe(normaliseText('\u0628\u064E\u0651', 'strict')); // shaddah+fathah either order
  });
  it('strips punctuation and extra spaces', () => { expect(normaliseText('  مرحباً،   بك! ')).toBe('مرحبا بك'); });
});

describe('grading', () => {
  const qs: Question[] = [
    { id: 'q1', type: 'mcq', marks: 2 }, { id: 'q2', type: 'truefalse' }, { id: 'q3', type: 'gap' }, { id: 'q4', type: 'matching', marks: 4 },
    { id: 'q5', type: 'ordering' }, { id: 'q6', type: 'mcq' }, { id: 'q7', type: 'writing', marks: 10 },
  ];
  const keys = {
    q1: { correct: 'b' }, q2: { correct: true }, q3: { accepted: ['مَدْرَسَة', 'المدرسة'] }, q4: { pairs: { a: '1', b: '2', c: '3', d: '4' } },
    q5: { order: ['x', 'y', 'z'] }, q6: { correct: ['a', 'c'] },
  };
  it('marks objective questions and holds back writing for a teacher', () => {
    const g = gradeAttempt(qs, keys, { q1: 'b', q2: true, q3: 'مدرسة', q4: { a: '1', b: '2', c: '9', d: '4' }, q5: ['x', 'y', 'z'], q6: ['c', 'a'], q7: 'نص طويل' });
    expect(g.perQuestion.q1!.earned).toBe(2);
    expect(g.perQuestion.q3!.correct).toBe(true);
    expect(g.perQuestion.q4!.earned).toBe(3);          // partial credit for matching
    expect(g.perQuestion.q6!.correct).toBe(true);      // multi-select, any order
    expect(g.perQuestion.q7).toEqual({ earned: 0, max: 10, correct: null, pending: true });
    expect(g.hasPending).toBe(true);
    expect(g.score).toBe(2 + 1 + 1 + 3 + 1 + 1); expect(g.maxScore).toBe(2 + 1 + 1 + 4 + 1 + 1 + 10);
  });
  it('gives nothing for missing, wrong-type or malformed answers', () => {
    const g = gradeAttempt(qs, keys, { q1: 7, q2: 'true', q3: 42, q4: ['1'], q5: 'xyz', q6: 'a' });
    expect(g.score).toBe(0);
  });
  it('wrong order in an ordering question earns nothing', () => { expect(gradeAttempt([qs[4]!], keys, { q5: ['y', 'x', 'z'] }).score).toBe(0); });
  it('an empty answer can never match an empty accepted answer', () => { expect(gradeAttempt([{ id: 'g', type: 'gap' }], { g: { accepted: [''] } }, { g: '  ' }).score).toBe(0); });
  it('applies manual marks, caps them at the maximum and clears pending', () => {
    const g0 = gradeAttempt([qs[6]!, qs[1]!], { q2: { correct: true } }, { q2: true });
    const g1 = applyManualMarks(g0, { q7: 99 });
    expect(g1.perQuestion.q7!.earned).toBe(10); expect(g1.hasPending).toBe(false); expect(g1.pct).toBe(100);
    expect(applyManualMarks(g0, {}).hasPending).toBe(true);
  });
  it('drops unknown questions and oversized answers before grading', () => {
    const c = cleanAnswers({ q1: 'b', zzz: 'x', q3: 'x'.repeat(10_000) }, qs);
    expect(Object.keys(c)).toEqual(['q1']);
  });
});

describe('access policy', () => {
  const on = { enabled: true, mode: 'restricted' as const };
  it('is closed when the programme is off or never configured', () => {
    expect(accessFor(null, null, null).allowed).toBe(false);
    expect(accessFor({ enabled: false, mode: 'free' }, null, null).allowed).toBe(false);
  });
  it('free mode admits every active student; restricted needs a grant', () => {
    expect(accessFor({ enabled: true, mode: 'free' }, null, null)).toEqual({ allowed: true, levelIds: '*' });
    expect(accessFor(on, null, null).allowed).toBe(false);
  });
  it('class grants and personal grants combine by level', () => {
    const a = accessFor(on, { kind: 'user', targetId: 'u', levelIds: ['a1'] }, { kind: 'class', targetId: 'c', levelIds: ['a2'] });
    expect(a.allowed).toBe(true); expect(a.levelIds).toEqual(['a1', 'a2']);
    expect(accessFor(on, null, { kind: 'class', targetId: 'c', levelIds: ['*'] }).levelIds).toBe('*');
  });
  it('revoking a student personally beats the class grant, and a revoked class grant gives nothing', () => {
    expect(accessFor(on, { kind: 'user', targetId: 'u', levelIds: [], revoked: true }, { kind: 'class', targetId: 'c', levelIds: ['*'] }).allowed).toBe(false);
    expect(accessFor(on, null, { kind: 'class', targetId: 'c', levelIds: ['*'], revoked: true }).allowed).toBe(false);
  });
});

describe('admin profile changes', () => {
  const ADMIN = '11111111-1111-4111-8111-111111111111', STU = '22222222-2222-4222-8222-222222222222';
  it('only an admin may change accounts', () => {
    expect(validateProfilePatch('teacher', ADMIN, STU, { role: 'admin' }).ok).toBe(false);
    expect(validateProfilePatch('student', STU, STU, { classId: 'x' }).ok).toBe(false);
    expect(validateProfilePatch('content_editor', ADMIN, STU, { active: false }).ok).toBe(false);
  });
  it('accepts a valid role, class and active change', () => {
    expect(validateProfilePatch('admin', ADMIN, STU, { role: 'teacher', classId: 'jss-1', active: true })).toEqual({ ok: true, update: { role: 'teacher', class_id: 'jss-1', active: true } });
    expect(validateProfilePatch('admin', ADMIN, STU, { classId: '' })).toEqual({ ok: true, update: { class_id: null } });
  });
  it('rejects unknown roles, bad class names, bad ids and empty changes', () => {
    expect(validateProfilePatch('admin', ADMIN, STU, { role: 'superuser' }).ok).toBe(false);
    expect(validateProfilePatch('admin', ADMIN, STU, { classId: 'a b; drop' }).ok).toBe(false);
    expect(validateProfilePatch('admin', ADMIN, 'nope', { role: 'student' }).ok).toBe(false);
    expect(validateProfilePatch('admin', ADMIN, STU, {}).ok).toBe(false);
    expect(validateProfilePatch('admin', ADMIN, STU, { active: 'yes' }).ok).toBe(false);
  });
  it('an admin cannot demote or deactivate themselves, but can change their own class', () => {
    expect(validateProfilePatch('admin', ADMIN, ADMIN, { role: 'student' }).ok).toBe(false);
    expect(validateProfilePatch('admin', ADMIN, ADMIN, { active: false }).ok).toBe(false);
    expect(validateProfilePatch('admin', ADMIN, ADMIN, { classId: 'staff' }).ok).toBe(true);
  });
});
