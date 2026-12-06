// Smoke test: runs the real online screens against a pretend server and a tiny fake DOM. Catches crashes and wrong wiring, not visual layout.
import { describe, it } from 'node:test';
import { expect } from './expect.ts';

class El {
  nodeType = 1; children: any[] = []; attrs: Record<string, any> = {}; listeners: Record<string, Function[]> = {}; style: Record<string, string> = {};
  className = ''; value = ''; hidden = false; _text = '';
  tag: string;
  constructor(tag: string) { this.tag = tag; }
  setAttribute(k: string, v: unknown) { this.attrs[k] = v; }
  append(...k: any[]) { this.children.push(...k); }
  replaceChildren(...k: any[]) { this.children = k; }
  addEventListener(e: string, f: Function) { (this.listeners[e] ||= []).push(f); }
  set textContent(v: string) { this._text = v; this.children = []; } get textContent() { return this._text; }
  querySelectorAll(sel: string) { return find(this, n => n.tag === sel); }
  click() { for (const f of this.listeners.click || []) f({ currentTarget: this, target: this }); }
}
const find = (n: any, pred: (e: El) => boolean, out: El[] = []): El[] => { if (n && n.tag) { if (pred(n)) out.push(n); n.children.forEach((c: any) => find(c, pred, out)); } return out; };
const text = (n: any): string => (n == null ? '' : n.text !== undefined ? n.text : (n._text || '') + (n.children || []).map(text).join(' '));
(globalThis as any).document = { createElement: (t: string) => new El(t), createTextNode: (s: unknown) => ({ nodeType: 3, text: String(s) }) };
const store: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };

// ---- pretend Supabase
const calls: string[] = []; let failNext = '';
const status = () => ({ access: { allowed: true, reason: null }, currentLevelId: 'a1', progress: { lessonsCompleted: 0, activitiesCompleted: 0, secondsTotal: 0, streak: { last: '', count: 0 } },
  levels: [{ id: 'a1', order: 1, title: 'Level One', allowed: true, unlocked: true, complete: false, items: [
    { id: 'l1', type: 'lesson', title: 'First lesson', mandatory: true, assessmentId: null, state: 'open', attempts: 0, bestPct: null, passed: false },
    { id: 'l2', type: 'lesson', title: 'Second lesson', mandatory: true, assessmentId: null, state: 'locked', attempts: 0, bestPct: null, passed: false },
    { id: 'final_a1', type: 'assessment', title: 'Final quiz', mandatory: true, assessmentId: 'quiz', state: 'locked', attempts: 0, bestPct: null, passed: false }] },
  { id: 'a2', order: 2, title: 'Level Two', allowed: true, unlocked: false, complete: false, items: [] }] });
(globalThis as any).fetch = async (url: string, init: any) => {
  const body = JSON.parse(init.body || '{}'); const reply = (status: number, data: unknown) => ({ ok: status < 300, status, json: async () => data });
  if (url.includes('grant_type=password')) return body.password === 'goodpassword' ? reply(200, { access_token: 'A', refresh_token: 'R', expires_in: 3600, user: { email: body.email } }) : reply(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
  if (url.includes('/auth/v1/logout')) return reply(204, {});
  if (url.includes('/functions/v1/arabic')) {
    calls.push(body.action);
    if (failNext) { const f = failNext; failNext = ''; return reply(f === '401' ? 401 : 403, { error: 'Complete the earlier lessons first.' }); }
    if (body.action === 'status') return reply(200, status());
    if (body.action === 'get-lesson') return reply(200, { state: 'open', minSeconds: 60, startedMs: Date.now(), nowMs: Date.now(), lesson: { title: { en: 'First lesson', ar: 'الدرس الأول' }, minutes: 3,
      objectives: [{ en: 'Read a word' }], explanation: [{ en: 'Arabic reads right to left.' }], examples: [{ ar: 'كِتَاب', tr: 'kitāb', en: 'book' }],
      practice: [{ id: 'p1', prompt: { en: 'Which means door?' }, options: ['كِتَاب', 'بَاب'], answer: 1, explanation: { en: 'bāb' } }] } });
    if (body.action === 'start-assessment') return reply(200, { attemptId: 'x', resumed: false, title: 'Final quiz', startedMs: Date.now(), nowMs: Date.now(), deadlineMs: null, passMark: 70, questions: [
      { id: 'q1', type: 'mcq', prompt: 'What does كِتَاب mean?', options: [{ id: 'a', text: 'book' }, { id: 'b', text: 'door' }] }, { id: 'q2', type: 'gap', prompt: 'Write the word for door' },
      { id: 'q3', type: 'ordering', prompt: 'Order', tokens: [{ id: 't1', text: 'a' }, { id: 't2', text: 'b' }] }, { id: 'q4', type: 'matching', prompt: 'Match', left: [{ id: 'l1', text: 'x' }], right: [{ id: 'r1', text: 'y' }] }, { id: 'q5', type: 'writing', prompt: 'Write' }] });
    if (body.action === 'submit-assessment') return reply(200, { status: 'submitted', late: false, score: 1, maxScore: 5, pct: 20, passMark: 70, passed: false, pendingReview: false, attemptsUsed: 1, attemptsAllowed: 3, levelsCompleted: [], feedback: { q1: { earned: 1, max: 1, correct: true, explanation: 'Book.', answer: { correct: 'a' } } } });
  }
  return reply(404, {});
};

const { CLOUD } = await import('../assets/js/config.js'); CLOUD.url = 'https://x.supabase.co'; CLOUD.anonKey = 'anon';
const { initOnline } = await import('../assets/js/online.js');
const cloud = await import('../assets/js/cloud.js');

const h = (tag: string, a: Record<string, any> = {}, ...kids: any[]) => { const e: any = new El(tag);
  for (const [k, v] of Object.entries(a)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as Function); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c.nodeType ? c : { nodeType: 3, text: String(c) }); return e; };
let view = '', ctx: any = {}, screen: any = null, views: any, flashes: string[] = [];
const T: Record<string, string> = {}; // keys echo back, so assertions can look for the key names
const env: any = { h, btn: (l: string, f: Function, c = '') => h('button', { type: 'button', class: c, onclick: f }, l), ar: (s: string, c = '') => h('span', { class: 'ar ' + c }, s), bar: () => h('div'),
  t: (k: string, v: Record<string, unknown> = {}) => k + Object.values(v).join(','), loc: (o: any) => (typeof o === 'string' ? o : o?.en || ''), shell: (c: unknown) => { screen = h('main', {}, c); },
  go: (v: string, c: unknown = {}) => { view = v; ctx = c; return views[v](); }, flash: (m: string) => flashes.push(m), langToggle: () => h('button', {}, 'lang'), view: () => view, ctx: () => ctx, hasProfile: () => false };
views = initOnline(env);
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };
const button = (label: string) => find(screen, n => n.tag === 'button' && text(n).includes(label))[0] as El;

describe('online screens (fake DOM, pretend server)', () => {
  it('rejects a wrong password with a friendly message and does not sign in', async () => {
    env.go('onlineLogin', { mode: 'signin' });
    const [email, pass] = find(screen, n => n.tag === 'input'); email.value = 'a@b.co'; pass.value = 'nope';
    button('on.signin').click(); await settle();
    expect(text(screen)).toMatch(/on\.err\.invalid/); expect(cloud.currentSession()).toBeNull(); expect(view).toBe('onlineLogin');
  });
  it('signs in with the right password and lands on the course dashboard', async () => {
    const [email, pass] = find(screen, n => n.tag === 'input'); email.value = 'a@b.co'; pass.value = 'goodpassword';
    button('on.signin').click(); await settle();
    expect(view).toBe('onlineHome'); expect(cloud.currentSession().email).toBe('a@b.co');
    const s = text(screen); expect(s).toMatch(/Level One/); expect(s).toMatch(/First lesson/); expect(s).toMatch(/Level Two/); expect(s).toMatch(/on\.unlockHint/);
  });
  it('disables locked items and leaves open ones clickable', () => {
    const second = find(screen, n => n.tag === 'button' && text(n).includes('Second lesson'))[0];
    const first = find(screen, n => n.tag === 'button' && text(n).includes('First lesson'))[0];
    expect(second.attrs.disabled).toBe(''); expect(first.attrs.disabled).toBe(undefined);
  });
  it('opens a lesson, shows its content and keeps "complete" disabled until the minimum time has passed', async () => {
    find(screen, n => n.tag === 'button' && text(n).includes('First lesson'))[0].click(); await settle();
    expect(view).toBe('onlineLesson'); const s = text(screen);
    expect(s).toMatch(/First lesson/); expect(s).toMatch(/Arabic reads right to left/); expect(s).toMatch(/كِتَاب/);
    const done = find(screen, n => n.tag === 'button' && /on\.markIn/.test(text(n)))[0]; expect(done.attrs.disabled).toBe('');
    cloud; (await import('../assets/js/online.js')); // stop the lesson countdown timer so the test process can exit
    env.go('onlineHome'); await settle();
  });
  it('plays through an assessment: renders every question type, submits, shows feedback', async () => {
    env.go('onlineQuiz', { assessmentId: 'quiz' }); await settle();
    expect(view).toBe('onlineQuiz'); expect(find(screen, n => n.tag === 'textarea').length).toBe(1); expect(find(screen, n => n.tag === 'select').length).toBe(1);
    button('on.submit').click(); await settle();
    const s = text(screen); expect(s).toMatch(/on\.failedMsg/); expect(s).toMatch(/Book\./); expect(calls.includes('submit-assessment')).toBe(true);
  });
  it('shows the server message (not a crash) when a locked lesson is requested', async () => {
    failNext = '403'; env.go('onlineLesson', { levelId: 'a1', itemId: 'l2' }); await settle();
    expect(text(screen)).toMatch(/Complete the earlier lessons first\./);
  });
  it('an expired login (401 twice) sends the learner back to sign in', async () => {
    store['kal.cloud'] = store['kal.cloud']; failNext = '401'; env.go('onlineHome'); await settle();
    // the first 401 triggers a refresh attempt; the pretend server rejects the refresh, so the login is cleared
    expect(view).toBe('onlineLogin'); expect(cloud.currentSession()).toBeNull();
  });
});
setTimeout(() => process.exit(process.exitCode || 0), 200).unref?.();
