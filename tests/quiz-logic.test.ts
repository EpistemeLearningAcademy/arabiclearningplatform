import { describe, it } from 'node:test';
import { expect } from './expect.ts';
// @ts-ignore plain JS module
import { newQuiz, newQuestion, toDb, fromDb, validateQuiz, slugId, shuffled, nextId } from '../assets/js/quiz-logic.js';
import { gradeAttempt } from '../supabase/functions/arabic/engine.ts';

const filled = () => {
  const quiz = newQuiz(); quiz.id = 'demo'; quiz.title = 'Demo quiz';
  const mcq = newQuestion('mcq', []); Object.assign(mcq, { prompt: 'What does كِتَاب mean?', explanation: 'Book.', options: [{ id: 'a', text: 'book' }, { id: 'b', text: 'door' }, { id: 'c', text: 'school' }], correct: ['a'] });
  const multi = newQuestion('mcq', ['q1']); Object.assign(multi, { prompt: 'Pick the nouns', multi: true, options: [{ id: 'a', text: 'باب' }, { id: 'b', text: 'ذهب' }, { id: 'c', text: 'كتاب' }], correct: ['a', 'c'] });
  const tf = newQuestion('truefalse', ['q1', 'q2']); Object.assign(tf, { prompt: 'مَدْرَسَة means school', tf: true });
  const gap = newQuestion('gap', ['q1', 'q2', 'q3']); Object.assign(gap, { prompt: 'Write “door” in Arabic', accepted: ['باب', 'بَاب'] });
  const mat = newQuestion('matching', ['q1', 'q2', 'q3', 'q4']); Object.assign(mat, { prompt: 'Match', pairs: [{ id: 'p1', left: 'كتاب', right: 'book' }, { id: 'p2', left: 'باب', right: 'door' }, { id: 'p3', left: 'مدرسة', right: 'school' }, { id: 'p4', left: 'ولد', right: 'boy' }] });
  const ord = newQuestion('ordering', ['q1', 'q2', 'q3', 'q4', 'q5']); Object.assign(ord, { prompt: 'Build the sentence', tokens: [{ id: 't1', text: 'ذَهَبَ' }, { id: 't2', text: 'الْوَلَدُ' }, { id: 't3', text: 'إِلَى' }, { id: 't4', text: 'الْمَدْرَسَةِ' }] });
  const wr = newQuestion('writing', ['q1', 'q2', 'q3', 'q4', 'q5', 'q6']); wr.prompt = 'Write about your family';
  quiz.questions = [mcq, multi, tf, gap, mat, ord, wr]; return quiz;
};
// the answers a perfect learner would give, read from the EDITOR model
const perfect = (quiz: any, pub: any[]) => Object.fromEntries(quiz.questions.map((q: any, i: number) => [q.id,
  q.type === 'mcq' ? (q.multi ? q.correct : q.correct[0]) : q.type === 'truefalse' ? q.tf : q.type === 'gap' ? q.accepted[0] : q.type === 'ordering' ? q.tokens.map((t: any) => t.id)
  : q.type === 'matching' ? Object.fromEntries(q.pairs.map((p: any) => [p.id + '-l', p.id + '-r'])) : 'written text']));

describe('quiz builder core', () => {
  it('a complete quiz passes validation', () => { expect(validateQuiz(filled(), { isNew: true })).toEqual([]); });
  it('the public questions contain NO answers at all', () => {
    const { questions } = toDb(filled()); const raw = JSON.stringify(questions);
    for (const leak of ['"correct"', '"accepted"', '"pairs"', '"order"', '"explanation"', '"diacritics"']) expect(raw.includes(leak)).toBe(false);
  });
  it('the real grading engine marks a perfect set of answers 100% and wrong ones 0% (writing waits for a teacher)', () => {
    const quiz = filled(), { questions, answers } = toDb(quiz);
    const ok = gradeAttempt(questions as any, answers as any, perfect(quiz, questions));
    expect(ok.hasPending).toBe(true); expect(ok.score).toBe(ok.maxScore - 5);
    for (const q of questions) if (q.type !== 'writing') expect(ok.perQuestion[q.id].correct).toBe(true);
    const bad = gradeAttempt(questions as any, answers as any, { q1: 'b', q2: ['b'], q3: false, q4: 'x', q5: {}, q6: ['t1', 't2', 't3', 't4'].reverse() });
    expect(bad.score).toBe(0);
  });
  it('matching and ordering are shown shuffled, never in the answer order', () => {
    const { questions } = toDb(filled());
    const mat = questions.find((q: any) => q.type === 'matching'), ord = questions.find((q: any) => q.type === 'ordering');
    expect(mat.right.map((r: any) => r.id)).not.toEqual(mat.left.map((l: any) => l.id.replace('-l', '-r')));
    expect(ord.tokens.map((t: any) => t.id)).not.toEqual(['t1', 't2', 't3', 't4']);
    expect(JSON.stringify(toDb(filled()).questions)).toBe(JSON.stringify(toDb(filled()).questions)); // stable between saves
    expect(shuffled([1, 2], 'x')).not.toEqual([1, 2]);
  });
  it('saving then re-opening a quiz gives back the same quiz', () => {
    const quiz = filled(), { row, answers } = toDb(quiz), back = fromDb(row, { answers });
    expect(toDb(back).questions).toEqual(toDb(quiz).questions); expect(toDb(back).answers).toEqual(answers);
    expect(back.questions.find((q: any) => q.type === 'ordering').tokens.map((t: any) => t.id)).toEqual(['t1', 't2', 't3', 't4']);
    expect(back.questions.find((q: any) => q.type === 'matching').pairs[1]).toEqual({ id: 'p2', left: 'باب', right: 'door' });
  });
  it('explains what is wrong before saving', () => {
    const q = newQuiz(); q.title = ' '; q.pass_mark = 150; q.published = true;
    expect(validateQuiz(q, { isNew: true }).length).toBe(4);
    const quiz = filled(); quiz.questions[0].correct = []; quiz.questions[1].correct = ['a']; quiz.questions[2].prompt = ''; quiz.questions[3].accepted = [' ']; quiz.questions[4].pairs[0].right = 'door';
    quiz.questions[5].tokens[1].text = quiz.questions[5].tokens[0].text; quiz.questions[0].options[1].text = 'book';
    const m = validateQuiz(quiz).join(' | ');
    for (const frag of ['Question 1: mark the correct', 'Question 1: two options', 'Question 3: write the question', 'Question 4: add at least one accepted', 'Question 5: two pairs', 'Question 6: two parts']) expect(m.includes(frag)).toBe(true);
  });
  it('makes safe ids', () => { expect(slugId('Level 1: Final Quiz!')).toBe('level-1-final-quiz'); expect(nextId('q', ['q1', 'q2'])).toBe('q3'); });
});
