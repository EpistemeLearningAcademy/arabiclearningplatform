import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { expect } from './expect.ts';
// @ts-ignore plain JS module
import { clone, newLesson, newPractice, optionText, setOptionText, optionIsPair, validateLesson, changedFields, tidy } from '../assets/js/lesson-edit-logic.js';

const root = new URL('../content/', import.meta.url);
const idx = JSON.parse(readFileSync(new URL('index.json', root), 'utf8'));
const lessons: any[] = (idx.lessons as string[]).flatMap(f => JSON.parse(readFileSync(new URL(f, root), 'utf8')).lessons);

describe('lesson editor core (real lessons)', () => {
  it('every one of the app\'s real lessons passes validation, so editing never starts from an invalid lesson', () => {
    const bad = lessons.map(l => ({ id: l.id, p: validateLesson(l) })).filter(x => x.p.length);
    expect(bad).toEqual([]);
  });
  it('tidy() leaves a real lesson exactly as it was (nothing is lost, including module, unit and prerequisites)', () => {
    for (const l of lessons) expect(JSON.stringify(tidy(l))).toBe(JSON.stringify(l));
  });
  it('options keep their shape when edited, whether plain text or an English/Arabic pair', () => {
    const plain = { text: 'ba', ar: false }, pair = { text: { en: 'door', ar: 'باب' } };
    setOptionText(plain, 'be'); setOptionText(pair, 'gate');
    expect(plain).toEqual({ text: 'be', ar: false }); expect(pair).toEqual({ text: { en: 'gate', ar: 'باب' } });
    expect(optionIsPair(pair)).toBe(true); expect(optionIsPair(plain)).toBe(false); expect(optionText(pair)).toBe('gate');
    const pairs = lessons.flatMap(l => l.practice.flatMap((p: any) => p.options)).filter(optionIsPair);
    expect(pairs.length > 0).toBe(true);
  });
  it('new lessons and new practice questions start valid except for the missing text', () => {
    const L = newLesson('Greetings'); expect(validateLesson(L, { id: 'greetings', isNew: true })).toEqual([]);
    L.practice.push(newPractice([])); expect(validateLesson(L).join(' ')).toMatch(/Practice 1: write the question/); expect(newPractice(['p1']).id).toBe('p2');
  });
  it('explains what is wrong', () => {
    const L = clone(lessons[0]); L.title = { en: '', ar: '' }; L.minutes = 999; L.objectives.push({ en: '', ar: '' }); L.examples.push({ ar: ' ', en: 'x', tr: 'y' });
    L.practice[0].answer = 9; L.practice[0].options[0].text = ''; L.video = { url: 'http://insecure.example/v' };
    const m = validateLesson(L, { id: 'bad id', isNew: true }).join(' | ');
    for (const f of ['lesson id', 'Give the lesson a title', 'Minutes', 'Objective', 'Example', 'every option needs text', 'https://']) expect(m.includes(f)).toBe(true);
  });
  it('reports which fields changed between two versions', () => {
    const a = clone(lessons[0]), b = clone(lessons[0]); b.title.en = 'Changed'; b.minutes = 99;
    expect(changedFields(a, b).sort()).toEqual(['minutes', 'title']); expect(changedFields(a, a)).toEqual([]);
  });
});
