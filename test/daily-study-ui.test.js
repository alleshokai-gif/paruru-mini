'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const context = {}; context.globalThis = context;
vm.runInNewContext(read('features/daily-study/page.js'), context);
const api = context.PALURUDailyStudy;
const question = (slot, extra = {}) => ({slot, subject: '架空', unit: '架空の単元', kind: 'term', prompt: '問い', unit_label: '', items: [], review: false, reported: false, result: null, ...extra});
const result = correct => ({correct, note: '', given: 'あ', answer: 'い', explanation: '解説', answered_at: ''});
const today = (questions = [question(1), question(2)]) => ({status: 'ready', day: '2026-12-31', trial: false, questions});

test('payload shape, counts, period and record wording', () => {
  assert.equal(api.validate(today()).status, 'ready');
  for (const bad of [null, {}, {...today(), day: 'x'}, today([question(1, {kind: 'essay'})]), today([question(1, {result: {correct: 'yes'}})])])
    assert.throws(() => api.validate(bad), {code: 'DAILY_STUDY_INVALID_RESPONSE'});
  assert.deepEqual({...api.counts([question(1, {result: result(true)}), question(2, {result: result(false)}), question(3)])}, {total: 3, answered: 2, correct: 1});
  assert.equal(api.period('2026-12-31'), '12/31 20:00 〜 1/1 20:00');
  assert.equal(api.dayText({opened_at: null, results: []}), '未開封');
  assert.equal(api.dayText({opened_at: 'x', results: [{subject: 'A', correct: false, note: '桁ミス', reported: false}, {subject: 'B', correct: null, note: null, reported: false}]}), 'A 不正解（桁ミス）、B 未回答');
});

test('page is wired and never persists, logs or injects study data', () => {
  const page = read('features/daily-study/page.js'), app = read('app.js'), index = read('index.html');
  assert.match(index, /id="dailyStudyView"[^>]+data-view="daily-study"/);
  for (const file of ['page.js', 'view.css']) { assert.match(index, new RegExp('features/daily-study/' + file)); assert(read('sw.js').includes(`versioned("features/daily-study/${file}")`)); }
  assert.match(app, /dailyStudyApi: callAuthenticatedDailyStudy_/);
  assert.match(app, /hash === "#daily-study"/);
  assert.doesNotMatch(page, /innerHTML|localStorage|sessionStorage|indexedDB|caches\.|console\./);
});

test('only the learner and the administrator see it', () => {
  const app = read('app.js'), c = vm.createContext({appAuthenticationState: 'active_member', activeMembershipContext: {allowedViews: ['home']}});
  vm.runInContext(app.slice(app.indexOf('function isViewAllowed_('), app.indexOf('\nfunction getViewNavigationItems_')), c);
  const allowed = (role, memberUserId) => { Object.assign(c.activeMembershipContext, {role, memberUserId}); return c.isViewAllowed_('daily-study'); };
  assert(allowed('admin', 'x')); assert(allowed('self_record', 'second_son'));
  assert(!allowed('self_record', 'x')); assert(!allowed('guardian', 'second_son')); assert(!allowed('viewer', 'second_son'));
});

function screen() {
  const listeners = {}, nodes = {};
  const element = tag => ({tag, children: [], attributes: {}, textContent: '', append(...n) { this.children.push(...n); }, replaceChildren(...n) { this.children = n; },
    setAttribute(k, v) { this.attributes[k] = v; }, addEventListener(n, f) { this['on' + n] = f; }, querySelector: () => null});
  for (const id of ['Panel', 'Status', 'Content', 'Reload', 'Back']) nodes['dailyStudy' + id] = element('div');
  const c = {confirm: () => true, document: {getElementById: id => nodes[id], createElement: element, createTextNode: text => ({textContent: text, children: []}),
    addEventListener: (n, f) => { listeners[n] = f; }, dispatchEvent() {}}, CustomEvent: class {}};
  c.globalThis = c; vm.runInNewContext(read('features/daily-study/page.js'), c);
  const all = node => [node, ...(node.children || []).flatMap(all)];
  const view = {calls: [], respond: async () => today(),
    signIn: role => listeners['paruru:authenticated']({detail: {context: {role}, dailyStudyApi: p => { view.calls.push(p); return view.respond(p); }}}),
    open: () => { let p; listeners['daily-study:opened']({detail: {waitUntil: x => { p = x; }}}); return p; },
    text: () => all(nodes.dailyStudyContent).map(n => n.textContent).join('|'), status: () => nodes.dailyStudyStatus.textContent,
    find: tag => all(nodes.dailyStudyContent).filter(n => n.tag === tag), lock: () => listeners['kaz-os:locked']()};
  view.type = (index, value) => { const input = view.find('input')[index]; input.value = value; input.oninput(); };
  view.submit = async index => { view.find('form')[index].onsubmit({preventDefault() {}}); await new Promise(r => setImmediate(r)); };
  return view;
}

test('answering keeps the other draft; a lost connection invites a safe second press', async () => {
  const v = screen(); v.signIn('self_record'); await v.open();
  assert.deepEqual({...v.calls[0]}, {action: 'today'}); assert.equal(v.calls.length, 1, 'the learner never asks for the record');
  await v.submit(0); assert.equal(v.calls.length, 1); assert.match(v.text(), /答えを入れてから/);
  v.type(0, 'あ'); v.type(1, '書きかけ');
  v.respond = async () => { throw new TypeError('network'); };
  await v.submit(0);
  assert.match(v.text(), /通信できませんでした。もう一度押してください。二重に記録されることはありません/);
  assert.equal(v.find('input')[0].value, 'あ');
  v.respond = async () => today([question(1, {result: result(false)}), question(2)]);
  await v.submit(0);
  assert.deepEqual({...v.calls.at(-1)}, {action: 'answer', day: '2026-12-31', slot: 1, value: 'あ'});
  assert.match(v.text(), /× 不正解/); assert.equal(v.find('input')[0].value, '書きかけ');
});

test('day change reloads; denied and locked clear the screen; stale content is labelled', async () => {
  const v = screen(); v.signIn('self_record'); await v.open(); v.type(0, 'あ');
  v.respond = async p => { if (p.action === 'answer') throw Object.assign(new Error('x'), {code: 'STUDY_DAY_CHANGED'}); return {...today(), day: '2027-01-01'}; };
  await v.submit(0); await new Promise(r => setImmediate(r));
  assert.match(v.status(), /新しい問題に変わりました/); assert.equal(v.find('input')[0].value, '');
  v.respond = async () => { throw new TypeError('network'); };
  await v.open(); assert.match(v.status(), /通信できませんでした.*の内容です/); assert.match(v.text(), /問い/);
  v.respond = async () => { throw Object.assign(new Error('x'), {code: 'FORBIDDEN'}); };
  await v.open(); assert.equal(v.text(), ''); assert.match(v.status(), /使える人が決まっています/);
  v.respond = async () => today(); await v.open(); v.lock(); assert.equal(v.text(), '');
});

test('administrator sees the trial note and the learner record; its failure does not hide the questions', async () => {
  const v = screen(); v.signIn('admin');
  v.respond = async p => p.action === 'today' ? {...today(), trial: true} : {released: false, bank_total: 9, days: [{day: '2026-12-31', opened_at: null, results: []}]};
  await v.open(); assert.match(v.text(), /試し解き/); assert.match(v.text(), /公開前/); assert.match(v.text(), /未開封/);
  v.respond = async p => { if (p.action === 'today') return today(); throw new TypeError('network'); };
  await v.open(); assert.match(v.text(), /問い/); assert.match(v.text(), /本人の記録/);
});

const badge = (kind, goal, now, day = null, label = String(goal)) => ({id: kind + goal, kind, label, now, goal, day, used: false});
const badges = extra => ({yen: 100, ready: 2, open: null, requests: [], badges: [badge('streak', 3, 3, '2026-12-31'), badge('streak', 7, 4), badge('solved', 10, 6), badge('cured', 5, 0), badge('unit', 7, 7, '2026-12-30', '架空・単元')], ...extra});
const asked = state => [{number: 1, count: 2, yen: 200, at: '2026-12-31T21:00:00+09:00', state, closed_at: null}];

test('badges: rows, new badge, redemption is asked once and waits', async () => {
  assert.deepEqual(JSON.parse(JSON.stringify(api.badgeRows(badges().badges))), [['連続で学習', '4日', '獲得 1枚・次は 7日', true], ['正解した問題', '6問', '次は 10問', false], ['まちがいを克服', '0問', '次は 5問', false], ['架空・単元', '7/7問', '獲得', true]]);
  assert.throws(() => api.validate({...today(), badges: {yen: '100'}}), {code: 'DAILY_STUDY_INVALID_RESPONSE'});
  const v = screen(), press = async name => { v.find('button').find(b => b.textContent === name).onclick(); await new Promise(r => setImmediate(r)); };
  v.signIn('self_record'); v.respond = async () => ({...today(), badges: badges()}); await v.open();
  assert.match(v.text(), /今日もらったバッジ：連続で学習 3日\|/); assert.match(v.text(), / 枚 = 200円/);
  v.respond = async () => ({...today(), badges: badges({ready: 0, requests: asked('open')})});
  await press('換金する');
  assert.deepEqual({...v.calls.at(-1)}, {action: 'redeem', day: '2026-12-31', count: 2, number: 1});
  assert.match(v.text(), /申請中です：2枚・200円/); assert(!v.find('button').some(b => b.textContent === '換金する'));
});

test('administrator closes a request; the trial shows no badges of its own', async () => {
  const v = screen(), status = state => ({released: true, bank_total: 9, days: [], badges: badges({requests: asked(state)})});
  v.signIn('admin'); v.respond = async p => p.action === 'today' ? {...today(), trial: true, badges: badges()} : status(p.action === 'settle' ? 'paid' : 'open');
  await v.open(); assert.match(v.text(), /換金の申請：2枚・200円/); assert.doesNotMatch(v.text(), /今日もらった|換金できます/);
  v.find('button').find(b => b.textContent === '渡した').onclick(); await new Promise(r => setImmediate(r));
  assert.deepEqual({...v.calls.at(-1)}, {action: 'settle', number: 1, result: 'paid'});
  assert.match(v.text(), /受け渡しずみ/); assert(!v.find('button').some(b => b.textContent === '渡した'));
});
