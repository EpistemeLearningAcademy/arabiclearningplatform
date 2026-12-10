import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { expect } from './expect.ts';
// @ts-ignore plain JS module
import { buildImport, chunk, grantId, summarizeProgress, TABS, isStaff, canEdit, ID } from '../assets/js/online-admin-logic.js';

// The REAL lessons shipped with the app, loaded exactly the way app.js loads them.
const root = new URL('../content/', import.meta.url);
const idx = JSON.parse(readFileSync(new URL('index.json', root), 'utf8'));
const lessons = (idx.lessons as string[]).flatMap(f => JSON.parse(readFileSync(new URL(f, root), 'utf8')).lessons);

describe('lesson importer (real app content)', () => {
  const r = buildImport(lessons);
  it('imports every lesson with no problems', () => { expect(r.problems).toEqual([]); expect(r.lessons.length).toBe(lessons.length); expect(r.items.length).toBe(lessons.length); });
  it('creates the three levels in order and numbers lessons 1..n inside each', () => {
    expect(r.levels.map((l: { id: string }) => l.id)).toEqual(['beginner', 'intermediate', 'advanced']);
    for (const lv of r.levels) { const pos = r.items.filter((i: { level_id: string }) => i.level_id === lv.id).map((i: { position: number }) => i.position); expect(pos).toEqual(pos.map((_: number, k: number) => k + 1)); }
  });
  it('uses database-safe ids, sensible minimum times, and never sends a published flag', () => {
    for (const i of r.items) { expect(ID.test(i.id)).toBe(true); expect(i.min_seconds >= 0 && i.min_seconds <= 600).toBe(true); expect(i.title.length > 0).toBe(true); }
    for (const l of r.lessons) { expect('published' in l).toBe(false); expect(typeof l.content.title).toBe('object'); }
    for (const l of r.levels) expect('published' in l).toBe(false);
  });
  it('reports bad data instead of importing it', () => {
    const bad = buildImport([{ id: 'ok-1', level: 'beginner', title: { en: 'A' }, minutes: 4 }, { id: 'ok-1', level: 'beginner' }, { id: 'bad id!', level: 'beginner' }, { id: 'x', level: 'expert' }, null]);
    expect(bad.lessons.length).toBe(1); expect(bad.problems.length).toBe(4); expect(bad.items[0].min_seconds).toBe(60);
  });
});
describe('admin helpers', () => {
  it('chunks, builds grant ids and summarises progress', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]); expect(grantId('user', 'abc')).toBe('user_abc');
    expect(summarizeProgress({ data: { lessons: { a: {}, b: {} }, secondsTotal: 90, streak: { count: 3 }, assessments: { q: { passed: true }, r: { passed: false } } }, updated_at: '2026-12-05T10:00:00Z' }))
      .toEqual({ lessons: 2, seconds: 90, streak: 3, passed: 1, failed: [], lastMs: Date.parse('2026-12-05T10:00:00Z') });
    expect(summarizeProgress(null)).toEqual({ lessons: 0, seconds: 0, streak: 0, passed: 0, failed: [], lastMs: 0 });
    expect(summarizeProgress({ data: { assessments: { a: { attempts: 3, passed: false }, b: { attempts: 0, passed: false }, c: { attempts: 1, passed: true } } } }).failed).toEqual(['a']);
  });
  it('limits what each staff role can open and edit', () => {
    expect(TABS.teacher).toEqual(['access', 'students', 'marking']); expect(isStaff('student')).toBe(false); expect(isStaff('admin')).toBe(true);
    expect(canEdit('teacher', 'settings')).toBe(false); expect(canEdit('teacher', 'grants')).toBe(true); expect(canEdit('content_editor', 'content')).toBe(true); expect(canEdit('teacher', 'content')).toBe(false);
    expect(canEdit('content_editor', 'grants')).toBe(false);
  });
});
