import { describe, it } from 'node:test';
import { expect } from './expect.ts';
// @ts-ignore plain JS module
import { levelPct, nextOpenItem, siblings, formatStudyTime, secondsLeft, sessionFresh, authErrorKey, optionLabel, isArabicText, mmss } from '../assets/js/online-logic.js';

const item = (id: string, state: string, over: Record<string, unknown> = {}) => ({ id, type: 'lesson', title: id, mandatory: true, state, attempts: 0, bestPct: null, ...over });
const level = (id: string, order: number, unlocked: boolean, items: unknown[]) => ({ id, order, title: id, allowed: true, unlocked, complete: false, items });

describe('online course helpers', () => {
  it('counts only mandatory items toward level progress', () => {
    expect(levelPct(level('a', 1, true, [item('1', 'done'), item('2', 'open'), item('3', 'locked', { mandatory: false })]))).toBe(50);
    expect(levelPct(level('a', 1, true, []))).toBe(0);
  });
  it('finds the next open item, skipping locked levels', () => {
    const ls = [level('b', 2, false, [item('x', 'locked')]), level('a', 1, true, [item('1', 'done'), item('2', 'open'), item('3', 'locked')])];
    expect(nextOpenItem(ls, 'a').item.id).toBe('2');
    expect(nextOpenItem(ls, null).item.id).toBe('2');
    expect(nextOpenItem([level('c', 1, true, [item('1', 'done')])], 'c')).toBeNull();
  });
  it('previous/next lessons never expose locked ones', () => {
    const lv = level('a', 1, true, [item('1', 'done'), item('2', 'open'), item('3', 'locked'), item('q', 'locked', { type: 'assessment' })]);
    expect(siblings(lv, '2').prev.id).toBe('1'); expect(siblings(lv, '2').next).toBeNull();
    expect(siblings(lv, '1').next.id).toBe('2');
    expect(siblings(undefined, '1')).toEqual({ prev: null, next: null });
  });
  it('formats study time and the lesson countdown on the server clock', () => {
    expect([0, 30, 600, 3900].map(formatStudyTime)).toEqual(['0 min', '<1 min', '10 min', '1 h 5 min']);
    expect(secondsLeft(60, 1000, 21000)).toBe(40); expect(secondsLeft(60, 1000, 91000)).toBe(0);
    expect(secondsLeft(0, 1000, 5000)).toBe(0); expect(secondsLeft(30, null, 5000)).toBe(30);
  });
  it('treats a login as fresh only while it has more than a minute left', () => {
    expect(sessionFresh({ access: 'a', expiresAt: 200000 }, 100000)).toBe(true);
    expect(sessionFresh({ access: 'a', expiresAt: 130000 }, 100000)).toBe(false);
    expect(sessionFresh(null, 1)).toBe(false);
  });
  it('maps sign-in errors to friendly messages', () => {
    expect(authErrorKey('invalid_credentials')).toBe('on.err.invalid');
    expect(authErrorKey('', 'Invalid login credentials')).toBe('on.err.invalid');
    expect(authErrorKey('email_not_confirmed')).toBe('on.err.unconfirmed');
    expect(authErrorKey('user_already_exists')).toBe('on.err.exists');
    expect(authErrorKey('weak_password')).toBe('on.err.weak');
    expect(authErrorKey('network')).toBe('on.err.network');
    expect(authErrorKey('???')).toBe('on.err.generic');
  });
  it('reads option labels in all three shapes', () => {
    const loc = (o: unknown) => (typeof o === 'string' ? o : (o as { en?: string }).en || '');
    expect(optionLabel('ba', loc)).toEqual({ text: 'ba', isAr: false });
    expect(optionLabel('بَ', loc)).toEqual({ text: 'بَ', isAr: true });
    expect(optionLabel({ text: { en: 'door' }, ar: false }, loc)).toEqual({ text: 'door', isAr: false });
    expect(isArabicText('abc')).toBe(false);
    expect(mmss(125000)).toEqual([2, '05']);
  });
});
