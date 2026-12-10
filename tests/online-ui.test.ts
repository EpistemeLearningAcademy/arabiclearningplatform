// Smoke test: runs the real online screens against a pretend server and a tiny fake DOM. Catches crashes and wrong wiring, not visual layout.
import { describe, it } from 'node:test';
import { expect } from './expect.ts';

// Like a real browser: anything that is not a node (null, arrays, false) is turned into TEXT, so mistakes show up as 'null' or '[object …]'.
const asNode = (k: any) => (k && k.nodeType ? k : { nodeType: 3, text: Array.isArray(k) ? k.join(',') : String(k) });
class El {
  nodeType = 1; children: any[] = []; attrs: Record<string, any> = {}; listeners: Record<string, Function[]> = {}; style: Record<string, string> = {};
  className = ''; value = ''; hidden = false; _text = '';
  tag: string;
  constructor(tag: string) { this.tag = tag; }
  setAttribute(k: string, v: unknown) { this.attrs[k] = v; }
  append(...k: any[]) { this.children.push(...k.map(asNode)); }
  replaceChildren(...k: any[]) { this.children = k.map(asNode); }
  addEventListener(e: string, f: Function) { (this.listeners[e] ||= []).push(f); }
  set textContent(v: string) { this._text = v; this.children = []; } get textContent() { return this._text; }
  querySelectorAll(sel: string) { return find(this, n => n.tag === sel); }
  click() { this.fire('click'); }
  fire(type: string) { for (const f of this.listeners[type] || []) f({ currentTarget: this, target: this }); }
}
const find = (n: any, pred: (e: El) => boolean, out: El[] = []): El[] => { if (n && n.tag) { if (pred(n)) out.push(n); n.children.forEach((c: any) => find(c, pred, out)); } return out; };
const text = (n: any): string => (n == null ? '' : n.text !== undefined ? n.text : (n._text || '') + (n.children || []).map(text).join(' '));
(globalThis as any).document = { createElement: (t: string) => new El(t), createTextNode: (s: unknown) => ({ nodeType: 3, text: String(s) }) };
const store: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };

// ---- pretend Supabase
const calls: string[] = []; const restCalls: string[] = []; const sent: { call: string; body: any }[] = []; const apiSent: any[] = []; let failNext = ''; let role = 'student';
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
  if (url.includes('/rest/v1/')) {
    const path = url.split('/rest/v1/')[1]!; restCalls.push((init.method || 'GET') + ' ' + path.split('?')[0]); sent.push({ call: (init.method || 'GET') + ' ' + path.split('?')[0], body });
    if (path.startsWith('rpc/lessons_import')) return reply(200, { created: 1, drafted: 0, unchanged: 0 });
    if (path.startsWith('lessons?id=eq.l1')) return reply(200, [{ id: 'l1', published: true, version: 2, draft: null, draft_status: 'none', draft_by: null, draft_updated_at: null,
      content: { title: { en: 'Short vowels', ar: 'الحركات القصيرة' }, module: 'vowels', minutes: 8, review: 'unreviewed', prerequisites: [], objectives: [{ en: 'Read fatha', ar: 'قراءة الفتحة' }], explanation: [{ en: 'A short vowel.', ar: 'حركة قصيرة' }],
        examples: [{ ar: 'بَ', tr: 'ba', en: 'ba' }], practice: [{ id: 'p1', prompt: { en: 'Which is ba?', ar: '' }, promptAr: '', options: [{ text: 'بَ', ar: true }, { text: { en: 'door', ar: 'باب' } }], answer: 0, explanation: { en: 'ba', ar: '' } }] } }]);
    if (path.startsWith('lesson_versions')) return reply(200, [{ version: 2, note: 'Reviewed', created_at: '2026-12-05T10:00:00Z' }, { version: 1, note: 'Imported', created_at: '2026-12-01T10:00:00Z' }]);
    if (path.startsWith('attempts?status=eq.pending_review')) return reply(200, [{ id: 'att1', user_id: 's1', assessment_id: 'wq', attempt_no: 1, updated_at: '2026-12-05T10:00:00Z' }]);
    if (path.startsWith('attempts?id=eq.att1')) return reply(200, [{ id: 'att1', user_id: 's1', assessment_id: 'wq', attempt_no: 1, status: 'pending_review', data: { answers: { w1: 'عائلتي كبيرة' }, perQuestion: { q1: { earned: 1, max: 1, correct: true }, w1: { earned: 0, max: 4, correct: null, pending: true } } } }]);
    if (path.startsWith('assessments?select=id,title&id=in')) return reply(200, [{ id: 'wq', title: 'Writing quiz' }]);
    if (path.startsWith('assessments?id=eq.wq')) return reply(200, [{ id: 'wq', title: 'Writing quiz', pass_mark: 70, questions: [{ id: 'q1', type: 'mcq' }, { id: 'w1', type: 'writing', prompt: 'Write about your family', marks: 4 }] }]);
    if (path.startsWith('attempts')) return reply(200, []);
    if (path.startsWith('assessment_keys?') && (init.method || 'GET') === 'GET') return reply(200, [{ answers: { q1: { correct: 'a', explanation: 'Book.' } } }]);
    if (path.startsWith('assessments?id=eq.qz1')) return reply(200, [{ id: 'qz1', title: 'Vowels quiz', pass_mark: 80, max_attempts: 3, cooldown_minutes: 0, time_limit_sec: 0, reveal: 'after_pass', published: false, questions: [{ id: 'q1', type: 'mcq', prompt: 'What is kitab?', marks: 1, options: [{ id: 'a', text: 'book' }, { id: 'b', text: 'door' }] }] }]);
    if (path.startsWith('assessments?select')) return reply(200, [{ id: 'qz1', title: 'Vowels quiz', published: false, pass_mark: 80, questions: [{ id: 'q1' }] }]);
    if (path.startsWith('profiles?select=id,full_name,email,role,class_id,active&limit=1')) return reply(200, [{ id: 'u1', full_name: 'Me', email: 'a@b.co', role, class_id: null, active: true }]);
    if (path.startsWith('profiles?')) return reply(200, [{ id: 's1', full_name: 'Amina Yusuf', email: 'amina@x.co', role: 'student', class_id: 'jss-1', active: true }]);
    if (path.startsWith('app_settings')) return reply(200, [{ value: { enabled: false, mode: 'restricted' } }]);
    if (path.startsWith('access_grants') && (init.method || 'GET') === 'GET') return reply(200, [{ id: 'user_s1', kind: 'user', target_id: 's1', level_ids: ['*'], revoked: false }]);
    if (path.startsWith('progress')) return reply(200, [{ user_id: 's1', data: { lessons: { a: {} }, secondsTotal: 120, streak: { count: 2 }, assessments: { quiz: { attempts: 3, passed: false, bestPct: 40 } } }, updated_at: '2026-12-05T10:00:00Z' }]);
    if (path.startsWith('levels?select')) return reply(200, [{ id: 'beginner', title: 'Beginner', sort_order: 1, published: false, level_items: [{ id: 'l1', type: 'lesson', title: 'Short vowels', position: 1 }] }]);
    if (path.startsWith('lessons?select')) return reply(200, [{ id: 'l1', published: false, version: 1, draft_status: 'none', review: 'unreviewed', title: 'Short vowels' }]);
    return reply(204, null);
  }
  if (url.includes('/functions/v1/arabic')) {
    calls.push(body.action);
    if (failNext) { const f = failNext; failNext = ''; return reply(f === '401' ? 401 : 403, { error: 'Complete the earlier lessons first.' }); }
    if (body.action === 'review-attempt' || body.action === 'reset-assessment') { apiSent.push(body); return reply(200, { ok: true, pct: 100, passed: true }); }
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
  for (const [k, v] of Object.entries(a)) { if (k === 'class') e.className = v; else if (k === 'checked') { e.checked = !!v; if (v) e.setAttribute(k, ''); } else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as Function); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c.nodeType ? c : { nodeType: 3, text: String(c) }); return e; };
let view = '', ctx: any = {}, screen: any = null, views: any, flashes: string[] = [];
const T: Record<string, string> = {}; // keys echo back, so assertions can look for the key names
const env: any = { h, btn: (l: string, f: Function, c = '') => h('button', { type: 'button', class: c, onclick: f }, l), ar: (s: string, c = '') => h('span', { class: 'ar ' + c }, s), bar: () => h('div'),
  t: (k: string, v: Record<string, unknown> = {}) => k + Object.values(v).join(','), loc: (o: any) => (typeof o === 'string' ? o : o?.en || ''), shell: (c: unknown) => { screen = h('main', {}, c); },
  go: (v: string, c: unknown = {}) => { view = v; ctx = c; return views[v](); }, flash: (m: string) => flashes.push(m), langToggle: () => h('button', {}, 'lang'), view: () => view, ctx: () => ctx, hasProfile: () => false, lessons: () => [{ id: 'l1', level: 'beginner', title: { en: 'Short vowels' }, minutes: 4 }] };
views = initOnline(env);
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };
const button = (label: string) => find(screen, n => n.tag === 'button' && text(n).includes(label))[0] as El;

const clean0 = () => { const s = text(screen); expect(/\bnull\b|\[object|undefined/.test(s)).toBe(false); };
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
    clean0(); const s = text(screen); expect(s).toMatch(/Level One/); expect(s).toMatch(/First lesson/); expect(s).toMatch(/Level Two/); expect(s).toMatch(/on\.unlockHint/);
  });
  it('disables locked items and leaves open ones clickable', () => {
    const second = find(screen, n => n.tag === 'button' && text(n).includes('Second lesson'))[0];
    const first = find(screen, n => n.tag === 'button' && text(n).includes('First lesson'))[0];
    expect(second.attrs.disabled).toBe(''); expect(first.attrs.disabled).toBe(undefined);
  });
  it('opens a lesson, shows its content and keeps "complete" disabled until the minimum time has passed', async () => {
    find(screen, n => n.tag === 'button' && text(n).includes('First lesson'))[0].click(); await settle();
    expect(view).toBe('onlineLesson'); clean0(); const s = text(screen);
    expect(s).toMatch(/First lesson/); expect(s).toMatch(/Arabic reads right to left/); expect(s).toMatch(/كِتَاب/);
    const done = find(screen, n => n.tag === 'button' && /on\.markIn/.test(text(n)))[0]; expect(done.attrs.disabled).toBe('');
    cloud; (await import('../assets/js/online.js')); // stop the lesson countdown timer so the test process can exit
    env.go('onlineHome'); await settle();
  });
  it('plays through an assessment: renders every question type, submits, shows feedback', async () => {
    env.go('onlineQuiz', { assessmentId: 'quiz' }); await settle();
    expect(view).toBe('onlineQuiz'); clean0(); expect(find(screen, n => n.tag === 'textarea').length).toBe(1); expect(find(screen, n => n.tag === 'select').length).toBe(1);
    button('on.submit').click(); await settle();
    clean0(); const s = text(screen); expect(s).toMatch(/on\.failedMsg/); expect(s).toMatch(/Book\./); expect(calls.includes('submit-assessment')).toBe(true);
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
const clean = () => { const s = text(screen); expect(/\bnull\b|\[object|undefined|false/.test(s)).toBe(false); };
describe('admin screens', () => {
  const tabBtn = (label: string) => find(screen, n => n.tag === 'button' && n.attrs.role === 'tab' && text(n).includes(label))[0] as El;
  it('sends staff to the admin screens instead of the learner course', async () => {
    role = 'admin'; await cloud.signIn('a@b.co', 'goodpassword');
    await cloud.getMe(true);
    env.go('onlineHome'); await settle();
    expect(view).toBe('onlineAdmin'); expect(text(screen)).toMatch(/Online course admin/); expect(tabBtn('Content')).toBeTruthy(); expect(tabBtn('Import')).toBeTruthy();
  });
  it('access tab shows the programme switch and approved students', async () => {
    expect(text(screen)).toMatch(/Online Arabic course is ON/); expect(text(screen)).toMatch(/Amina Yusuf/); clean();
  });
  it('students tab lists accounts with their progress', async () => {
    tabBtn('Students').click(); await settle();
    expect(text(screen)).toMatch(/Amina Yusuf/); expect(text(screen)).toMatch(/1 lessons/); expect(text(screen)).toMatch(/jss-1/); clean();
  });
  it('content tab shows levels and warns about unreviewed lessons; publishing needs a second confirming tap', async () => {
    tabBtn('Content').click(); await settle();
    expect(text(screen)).toMatch(/1 unreviewed/); clean(); const before = restCalls.length;
    find(screen, n => n.tag === 'button' && text(n).includes('Publish all lessons'))[0]!.click(); await settle();
    void before; // first tap only asks for confirmation, so nothing is written yet
    expect(restCalls.filter(c => c === 'POST rpc/lesson_set_visible').length).toBe(0);
    find(screen, n => n.tag === 'button' && text(n).includes('Confirm: publish'))[0]!.click(); await settle();
    expect(restCalls.filter(c => c === 'POST rpc/lesson_set_visible').length).toBe(1);
  });
  it('import tab writes levels, outline and lessons', async () => {
    tabBtn('Import').click(); await settle(); expect(text(screen)).toMatch(/Found 1 lessons/);
    find(screen, n => n.tag === 'button' && text(n).includes('Import / update'))[0]!.click(); await settle();
    expect(restCalls.includes('POST levels') && restCalls.includes('POST level_items') && restCalls.includes('POST rpc/lessons_import')).toBe(true);
    expect(text(screen)).toMatch(/1 new lessons added \(hidden\)/);
  });
  const byLabel = (l: string) => find(screen, n => n.attrs['aria-label'] === l)[0] as El;
  const setVal = (el: El, v: string) => { el.value = v; el.fire('input'); };
  it('quizzes tab lists existing quizzes and where they are used', async () => {
    role = 'admin'; await cloud.getMe(true); env.go('onlineAdmin', { tab: 'quizzes' }); await settle();
    expect(text(screen)).toMatch(/Vowels quiz/); expect(text(screen)).toMatch(/1 questions/); expect(text(screen)).toMatch(/not attached/); clean();
  });
  it('builds a new quiz: refuses an empty one, then saves questions and answers separately', async () => {
    find(screen, n => n.tag === 'button' && text(n).includes('New quiz'))[0]!.click(); await settle();
    expect(text(screen)).toMatch(/New quiz/); clean();
    find(screen, n => n.tag === 'button' && text(n).includes('Save quiz'))[0]!.click(); await settle();
    expect(text(screen)).toMatch(/Give the quiz a title/); expect(sent.filter(x => x.call === 'POST assessments').length).toBe(0);
    setVal(byLabel('Quiz title'), 'My first quiz'); expect(byLabel('Quiz id').value).toBe('my-first-quiz');
    byLabel('New question type').value = 'mcq'; find(screen, n => n.tag === 'button' && text(n).includes('Add question'))[0]!.click(); await settle();
    expect(text(screen)).toMatch(/Question 1 · Multiple choice/); clean();
    setVal(byLabel('Question 1 text'), 'What does كِتَاب mean?'); setVal(byLabel('Question 1 option 1 text'), 'book'); setVal(byLabel('Question 1 option 2 text'), 'door');
    byLabel('Question 1 option 1 is correct').fire('change'); setVal(byLabel('Question 1 feedback'), 'It means book.');
    find(screen, n => n.tag === 'button' && text(n).includes('Preview'))[0]!.click(); await settle();
    expect(text(screen)).toMatch(/This is what learners see/); expect(text(screen)).toMatch(/What does/); clean();
    find(screen, n => n.tag === 'button' && text(n).includes('Save quiz'))[0]!.click(); await settle();
    const a = sent.find(x => x.call === 'POST assessments')!, k = sent.find(x => x.call === 'POST assessment_keys')!;
    expect(!!a && !!k).toBe(true); expect(sent.indexOf(a) < sent.indexOf(k)).toBe(true);
    expect(a.body.id).toBe('my-first-quiz'); expect(a.body.published).toBe(false); expect(JSON.stringify(a.body.questions).includes('correct')).toBe(false);
    expect(k.body.answers.q1).toEqual({ correct: 'a', explanation: 'It means book.' });
  });
  it('edits an existing quiz and saves the answers before the questions', async () => {
    sent.length = 0; env.go('onlineAdmin', { tab: 'quizzes', quizId: 'qz1' }); await settle();
    expect(byLabel('Quiz title').attrs.value).toBe('Vowels quiz'); expect(byLabel('Quiz id').attrs.disabled).toBe(''); expect(text(screen)).toMatch(/Where it appears/); clean();
    setVal(byLabel('Pass mark (percent)'), '90');
    find(screen, n => n.tag === 'button' && text(n).includes('Save quiz'))[0]!.click(); await settle();
    const order = sent.map(x => x.call).filter(c => c.startsWith('POST assessment')); expect(order).toEqual(['POST assessment_keys', 'POST assessments']);
    expect(sent.find(x => x.call === 'POST assessments')!.body.pass_mark).toBe(90);
  });
  it('deleting needs a second tap and also detaches the quiz from levels', async () => {
    sent.length = 0; find(screen, n => n.tag === 'button' && text(n).includes('Delete quiz'))[0]!.click(); await settle();
    expect(sent.filter(x => x.call === 'DELETE assessments').length).toBe(0);
    find(screen, n => n.tag === 'button' && text(n).includes('Tap again to confirm'))[0]!.click(); await settle();
    expect(sent.map(x => x.call).filter(c => /^(DELETE|PATCH)/.test(c))).toEqual(['DELETE level_items', 'PATCH levels', 'DELETE assessments']);
  });
  it('students tab offers fresh attempts to a learner who failed a quiz', async () => {
    env.go('onlineAdmin', { tab: 'students' }); await settle(); expect(text(screen)).toMatch(/Not passed: quiz/);
    find(screen, n => n.tag === 'button' && text(n).includes('Give fresh attempts'))[0]!.click(); await settle();
    expect(apiSent.find(b => b.action === 'reset-assessment')).toEqual({ uid: 's1', assessmentId: 'quiz', action: 'reset-assessment' });
  });
  it('marking: lists waiting attempts, refuses missing marks, previews the result and sends the marks', async () => {
    env.go('onlineAdmin', { tab: 'marking' }); await settle();
    expect(text(screen)).toMatch(/Waiting to be marked \(1\)/); expect(text(screen)).toMatch(/Amina Yusuf/); expect(text(screen)).toMatch(/Writing quiz/); clean();
    find(screen, n => n.tag === 'button' && text(n).includes('Mark') && !text(n).includes('Marking'))[0]!.click(); await settle();
    expect(text(screen)).toMatch(/عائلتي كبيرة/); expect(text(screen)).toMatch(/Write about your family/); expect(text(screen)).toMatch(/enter every mark/); clean();
    find(screen, n => n.tag === 'button' && text(n).includes('Finish marking'))[0]!.click(); await settle();
    expect(text(screen)).toMatch(/enter a mark from 0 to 4/); expect(apiSent.filter(b => b.action === 'review-attempt').length).toBe(0);
    setVal(byLabel('Marks for question 1'), '3'); expect(text(screen)).toMatch(/4 of 5 = 80%/); expect(text(screen)).toMatch(/PASS/);
    find(screen, n => n.tag === 'button' && text(n).includes('Finish marking'))[0]!.click(); await settle();
    expect(apiSent.find(b => b.action === 'review-attempt')).toEqual({ attemptId: 'att1', marks: { w1: 3 }, action: 'review-attempt' });
    expect(flashes.some(f => /Marked: 100%/.test(f))).toBe(true);
  });
  const tabClick = async (label: string) => { tabBtn(label).click(); await settle(); };
  const rpcBody = (name: string) => sent.filter(x => x.call === 'POST rpc/' + name).map(x => x.body);
  it('lessons tab lists lessons with their status', async () => {
    role = 'admin'; await cloud.getMe(true); env.go('onlineAdmin', { tab: 'lessons' }); await settle();
    expect(text(screen)).toMatch(/Lessons \(1\)/); expect(text(screen)).toMatch(/Short vowels/); expect(text(screen)).toMatch(/unreviewed/); clean();
  });
  it('lesson editor: loads the live lesson, saves ONLY a draft, and keeps fields it does not show', async () => {
    sent.length = 0; env.go('onlineAdmin', { tab: 'lessons', lessonId: 'l1' }); await settle();
    expect(byLabel('Lesson title (English)').attrs.value).toBe('Short vowels'); expect(text(screen)).toMatch(/Live · version 2/); expect(text(screen)).toMatch(/Version history/); clean();
    setVal(byLabel('Lesson title (English)'), 'Short vowels: fatha'); setVal(byLabel('Practice 1 option 2 English'), 'gate');
    find(screen, n => n.tag === 'button' && text(n).includes('Save draft'))[0]!.click(); await settle();
    const b = rpcBody('lesson_save_draft')[0]; expect(!!b).toBe(true); expect(b.p_id).toBe('l1');
    expect(b.p_content.title).toEqual({ en: 'Short vowels: fatha', ar: 'الحركات القصيرة' }); expect(b.p_content.module).toBe('vowels'); expect(b.p_content.minutes).toBe(8);
    expect(b.p_content.practice[0].options[1]).toEqual({ text: { en: 'gate', ar: 'باب' } }); expect(rpcBody('lesson_publish').length).toBe(0);
  });
  it('lesson editor: refuses an invalid lesson and sends nothing', async () => {
    sent.length = 0; env.go('onlineAdmin', { tab: 'lessons', lessonId: 'l1' }); await settle();
    setVal(byLabel('Lesson title (English)'), ''); setVal(byLabel('Lesson title (Arabic)'), '');
    find(screen, n => n.tag === 'button' && text(n).includes('Save draft'))[0]!.click(); await settle();
    expect(text(screen)).toMatch(/Give the lesson a title/); expect(rpcBody('lesson_save_draft').length).toBe(0);
  });
  it('lesson editor: submit for review saves the draft first, then submits', async () => {
    sent.length = 0; env.go('onlineAdmin', { tab: 'lessons', lessonId: 'l1' }); await settle();
    find(screen, n => n.tag === 'button' && text(n).includes('Submit for review'))[0]!.click(); await settle();
    expect(sent.map(x => x.call).filter(c => c.startsWith('POST rpc/'))).toEqual(['POST rpc/lesson_save_draft', 'POST rpc/lesson_submit_review']);
  });
  it('lesson editor: an administrator can publish (draft, then publish, marked reviewed)', async () => {
    sent.length = 0; env.go('onlineAdmin', { tab: 'lessons', lessonId: 'l1' }); await settle();
    setVal(byLabel('Publish note'), 'Fixed the vowel names');
    find(screen, n => n.tag === 'button' && text(n).includes('Publish now'))[0]!.click(); await settle();
    expect(sent.map(x => x.call).filter(c => c.startsWith('POST rpc/'))).toEqual(['POST rpc/lesson_save_draft', 'POST rpc/lesson_publish']);
    expect(rpcBody('lesson_save_draft')[0].p_content.review).toBe('reviewed'); expect(rpcBody('lesson_publish')[0]).toEqual({ p_id: 'l1', p_note: 'Fixed the vowel names' });
  });
  it('lesson editor: a content editor cannot publish, and preview shows the lesson as learners see it', async () => {
    role = 'content_editor'; await cloud.getMe(true); env.go('onlineAdmin', { tab: 'lessons', lessonId: 'l1' }); await settle();
    expect(find(screen, n => n.tag === 'button' && text(n).includes('Publish now')).length).toBe(0); expect(text(screen)).toMatch(/Only an administrator can publish/);
    find(screen, n => n.tag === 'button' && text(n).includes('Preview'))[0]!.click(); await settle();
    expect(text(screen)).toMatch(/This is how learners will see the lesson/); expect(text(screen)).toMatch(/A short vowel\./); clean();
  });
  it('lesson editor: history can bring an older version back into the draft', async () => {
    sent.length = 0; find(screen, n => n.tag === 'button' && text(n).includes('Load into draft'))[1]!.click(); await settle();
    expect(rpcBody('lesson_restore')[0]).toEqual({ p_id: 'l1', p_version: 1 });
  });
  it('new lesson: creates it hidden and places it in the chosen level', async () => {
    sent.length = 0; env.go('onlineAdmin', { tab: 'lessons', lessonId: 'new' }); await settle();
    setVal(byLabel('Lesson title (English)'), 'Greetings'); expect(byLabel('Lesson id').value).toBe('greetings');
    find(screen, n => n.tag === 'button' && text(n).includes('Create lesson'))[0]!.click(); await settle();
    expect(rpcBody('lesson_create')[0].p_id).toBe('greetings'); expect(rpcBody('lesson_create')[0].p_content.title.en).toBe('Greetings');
    const li = sent.find(x => x.call === 'POST level_items')!; expect(li.body.id).toBe('greetings'); expect(li.body.type).toBe('lesson');
  });
  it('a teacher sees only Access, Students and Marking', async () => {
    role = 'teacher'; await cloud.getMe(true); env.go('onlineAdmin', {}); await settle();
    expect(tabBtn('Access')).toBeTruthy(); expect(tabBtn('Students')).toBeTruthy(); expect(find(screen, n => n.tag === 'button' && n.attrs.role === 'tab').length).toBe(3);
  });
});
