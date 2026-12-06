// Tiny assertion helper so the tests run with plain Node (no packages): node --experimental-strip-types --test tests/
import assert from 'node:assert/strict';
const mk = (v: unknown, neg = false) => {
  const check = (ok: boolean, msg: string) => { if (neg ? ok : !ok) assert.fail((neg ? 'NOT ' : '') + msg); };
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
  return {
    toBe: (e: unknown) => check(Object.is(v, e), `expected ${JSON.stringify(v)} to be ${JSON.stringify(e)}`),
    toEqual: (e: unknown) => { let ok = true; try { assert.deepStrictEqual(plain(v), plain(e)); } catch { ok = false; } check(ok, `expected ${JSON.stringify(v)} to equal ${JSON.stringify(e)}`); },
    toBeNull: () => check(v === null, 'expected null'),
    toBeTruthy: () => check(!!v, 'expected a truthy value'),
    toMatch: (r: RegExp) => check(r.test(String(v)), `expected text to match ${r}`),
  };
};
export const expect = (v: unknown) => Object.assign(mk(v), { not: mk(v, true) });
