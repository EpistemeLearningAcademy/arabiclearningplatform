import { describe, it } from 'node:test';
import { expect } from './expect.ts';
// @ts-ignore plain JS module
import { pendingItems, checkMarks, previewResult, marksPayload } from '../assets/js/marking-logic.js';
import { applyManualMarks, passes, gradeAttempt } from '../supabase/functions/arabic/engine.ts';

const questions = [{ id: 'q1', type: 'mcq', marks: 2 }, { id: 'w1', type: 'writing', marks: 10, prompt: 'Write about your family', promptAr: 'اكتب عن أسرتك' }, { id: 's1', type: 'speaking', marks: 5, prompt: 'Describe your day' }];
const keys = { q1: { correct: 'a' } };
const attempt = (() => { const g = gradeAttempt(questions as any, keys as any, { q1: 'a', w1: 'عائلتي كبيرة', s1: 'I wake up early' }); return { perQuestion: g.perQuestion, answers: { q1: 'a', w1: 'عائلتي كبيرة', s1: 'I wake up early' } }; })();

describe('marking helpers', () => {
  it('lists only the questions waiting for a teacher, with the learner\'s answers', () => {
    const items = pendingItems(attempt, questions);
    expect(items.map((i: any) => i.id)).toEqual(['w1', 's1']);
    expect(items[0]).toEqual({ id: 'w1', type: 'writing', prompt: 'Write about your family', promptAr: 'اكتب عن أسرتك', passage: '', max: 10, answer: 'عائلتي كبيرة' });
  });
  it('requires a valid mark for every waiting question', () => {
    const items = pendingItems(attempt, questions);
    expect(checkMarks(items, {}).length).toBe(2);
    expect(checkMarks(items, { w1: '11', s1: '3' })).toEqual(['Question 1: the mark must be between 0 and 10.']);
    expect(checkMarks(items, { w1: '-1', s1: 'abc' }).length).toBe(2);
    expect(checkMarks(items, { w1: '7.5', s1: '0' })).toEqual([]);
    expect(marksPayload(items, { w1: '7.5', s1: '0' })).toEqual({ w1: 7.5, s1: 0 });
  });
  it('previews the same result the server will compute', () => {
    for (const m of [{ w1: 10, s1: 5 }, { w1: 4, s1: 1 }, { w1: 7.25, s1: 2.5 }, { w1: 99, s1: 99 }]) {
      const mine = previewResult(attempt.perQuestion, m, 70);
      const server = applyManualMarks({ score: 0, maxScore: 0, pct: 0, perQuestion: attempt.perQuestion, hasPending: true }, m);
      expect(mine.pct).toBe(server.pct); expect(mine.score).toBe(server.score); expect(mine.passed).toBe(passes(server.pct, 70));
    }
  });
  it('says the result is incomplete until every mark is entered', () => {
    expect(previewResult(attempt.perQuestion, { w1: 5 }, 70).complete).toBe(false);
    expect(previewResult(attempt.perQuestion, { w1: 5 }, 70).passed).toBe(false);
  });
});
