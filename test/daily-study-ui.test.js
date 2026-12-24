'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const context = {}; context.globalThis = context;
vm.runInNewContext(read('features/daily-study/page.js'), context);
vm.runInNewContext(read('features/daily-study/game.js'), context);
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
  for (const file of ['page.js', 'view.css', 'game.js', 'game.css']) {
    assert.match(index, new RegExp('features/daily-study/' + file));
    assert(read('sw.js').includes(`versioned("features/daily-study/${file}")`));
  }
  assert.match(index, /daily-study\/page\.js[^>]* defer><\/script>\s*<script[^>]*daily-study\/game\.js[^>]* defer>/);
  const build = 'v20261224-study-game-v2';
  assert.deepEqual([...new Set(Array.from(index.matchAll(/\?v=([^"]+)/g), match => match[1]))], [build]);
  assert(read('build.js').includes(build) && read('sw.js').includes(build));
  assert.match(app, /dailyStudyApi: callAuthenticatedDailyStudy_/);
  assert.match(app, /hash === "#daily-study"/);
  for (const source of [page, read('features/daily-study/game.js')]) assert.doesNotMatch(source, /innerHTML|localStorage|sessionStorage|indexedDB|caches\.|console\./);
});

test('only the learner and the administrator see it', () => {
  const app = read('app.js'), c = vm.createContext({appAuthenticationState: 'active_member', activeMembershipContext: {allowedViews: ['home']}});
  vm.runInContext(app.slice(app.indexOf('function isViewAllowed_('), app.indexOf('\nfunction getViewNavigationItems_')), c);
  const allowed = (role, memberUserId) => { Object.assign(c.activeMembershipContext, {role, memberUserId}); return c.isViewAllowed_('daily-study'); };
  assert(allowed('admin', 'x')); assert(allowed('self_record', 'second_son'));
  assert(!allowed('self_record', 'x')); assert(!allowed('guardian', 'second_son')); assert(!allowed('viewer', 'second_son'));
});

function screen() {
  const listeners = {}, nodes = {}, timers = new Map();
  let now = Date.parse('2026-12-31T12:00:00Z'), timerId = 0;
  const addTimer = (callback, delay, interval = 0) => {
    timers.set(++timerId, { callback, at: now + delay, interval });
    return timerId;
  };
  const all = node => [node, ...(node.children || []).flatMap(all)];
  const matches = (node, selector) => selector.startsWith('#') ? node.id === selector.slice(1)
    : selector.startsWith('.') ? node.className?.split(/\s+/).includes(selector.slice(1)) : node.tag === selector;
  const element = tag => ({
    tag, children: [], attributes: {}, textContent: '', dataset: {}, style: { setProperty() {} },
    get firstElementChild() { return this.children[0]; },
    get classList() { return { add: (...names) => { this.className = [this.className, ...names].filter(Boolean).join(' '); }, toggle() {} }; },
    append(...children) { for (const child of children) child.parent = this; this.children.push(...children); },
    replaceChildren(...children) { this.children = []; this.append(...children); },
    remove() { this.parent.children = this.parent.children.filter(child => child !== this); },
    setAttribute(key, value) { this.attributes[key] = value; if (key === 'class') this.className = value; },
    addEventListener(name, callback) { this['on' + name] = callback; },
    querySelectorAll(selector) { return all(this).slice(1).filter(el => selector.split(', ').includes(el.tag)); },
    querySelector(selector) { return all(this).find(el => matches(el, selector)); },
    focus() { nodes.focused = this; },
    showModal() { this.open = true; },
    close() { this.open = false; },
  });
  for (const id of ['Panel', 'Status', 'Content', 'Reload', 'Back', 'Admin']) nodes['dailyStudy' + id] = element('div');
  nodes.dailyStudyAdmin.hidden = true;
  const emit = (name, detail) => listeners[name]?.({ detail });
  const c = {
    document: {
      hidden: false, body: element('body'), getElementById: id => nodes[id], createElement: element,
      createElementNS: (_, tag) => element(tag),
      addEventListener: (name, callback) => { listeners[name] = callback; },
      dispatchEvent(event) { view.events.push(event.type); emit(event.type, event.detail); },
    },
    Date: class extends Date { static now() { return now; } },
    performance: { now: () => now },
    setTimeout: addTimer, clearTimeout: id => timers.delete(id),
    setInterval: (fn, delay) => addTimer(fn, delay, delay), clearInterval: id => timers.delete(id),
    CustomEvent: class { constructor(type, { detail }) { this.type = type; this.detail = detail; } },
    confirm: message => { view.confirms.push(message); return view.confirm(message); },
  };
  c.globalThis = c;
  vm.runInNewContext(read('features/daily-study/page.js'), c);
  vm.runInNewContext(read('features/daily-study/game.js'), c);
  const dialog = c.document.body.children[0];
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const view = {
    calls: [], confirms: [], events: [], respond: async () => today(), confirm: () => true,
    signIn: role => emit('paruru:authenticated', {
      context: {role}, dailyStudyApi: p => { view.calls.push(p); return view.respond(p); },
    }),
    open: () => { let pending; emit('daily-study:opened', {waitUntil: x => { pending = x; }}); return pending; },
    text: () => all(dialog).map(n => n.textContent).filter(Boolean).join('|'),
    adminText: () => all(nodes.dailyStudyContent).map(n => n.textContent).filter(Boolean).join('|'),
    status: () => nodes.dailyStudyStatus.textContent, adminHidden: () => nodes.dailyStudyAdmin.hidden,
    find: tag => all(dialog).filter(n => n.tag === tag),
    select: selector => dialog.querySelector(selector),
    key(key) {
      view.select('.dsg-confirm').onkeydown({key, target: nodes.focused, preventDefault() {}, stopPropagation() {}});
    },
    findAdmin: tag => all(nodes.dailyStudyContent).filter(n => n.tag === tag),
    heading: () => nodes.focused?.textContent, stage: () => dialog.open ? dialog.dataset.screen : null,
    lock: () => emit('kaz-os:locked'),
    hidden(value) { c.document.hidden = value; emit('visibilitychange'); },
    async advance(ms) {
      const end = now + ms;
      while (true) {
        const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [id, timer] = next;
        now = timer.at;
        if (timer.interval) timer.at += timer.interval;
        else timers.delete(id);
        timer.callback();
      }
      now = end;
      await flush();
    },
    type(value) { const input = view.find('input')[0]; input.value = value; input.oninput(); },
    async submit() { view.find('form')[0].onsubmit({preventDefault() {}}); await flush(); },
    async press(label, admin = false) {
      const el = (admin ? view.findAdmin('button') : view.find('button')).find(b => all(b).some(n => n.textContent === label));
      assert(el, `missing button ${label}`);
      assert(!el.disabled, `disabled button ${label}`);
      for (let node = el; node; node = node.parent) assert(!node.inert, `inactive button ${label}`);
      el.onclick();
      await flush();
    },
  };
  return view;
}

const badge = (kind, goal, now, day = null, label = String(goal)) => ({id: kind + goal, kind, label, now, goal, day, used: false});
const badges = extra => ({yen: 100, ready: 2, open: null, requests: [], badges: [
  badge('streak', 3, 3, '2026-12-31'), badge('streak', 7, 4), badge('solved', 10, 6),
  badge('cured', 5, 0), badge('unit', 7, 7, '2026-12-30', '架空・単元'),
], ...extra});
const asked = state => [{number: 1, count: 2, yen: 200, at: '2026-12-31T21:00:00+09:00', state, closed_at: null}];
const sampleQuestions = () => [
  question(1, {subject: '化学', prompt: '<架空 A>'}),
  question(2, {subject: '科学', prompt: '架空 B', kind: 'number'}),
  question(3, {subject: '公共', prompt: '架空 C', kind: 'order', items: ['架空項目一', '架空項目二'], review: true}),
];
function grade(v, questions = sampleQuestions(), attach = null) {
  v.respond = async p => {
    if (p.action === 'answer') questions = questions.map(q => q.slot === p.slot && !q.result
      ? {...q, result: {...result(p.slot === 1 && p.value !== null), ...(p.value === null ? {given: '', note: '時間切れ'} : {})}} : q);
    if (p.action === 'report') questions = questions.map(q => q.slot === p.slot ? {...q, reported: true} : q);
    return {...today(questions), badges: attach};
  };
}
async function begin(v) {
  v.signIn('self_record');
  await v.open();
  await v.press('冒険に出る');
  if (v.stage() === 'ready') await v.press('スタート');
}

test('pure limits, floors from units, nearest badge and retained admin badge rows', () => {
  const game = context.PALURUStudyGame;
  assert.deepEqual({...game.limits}, {term: 30, formula: 60, order: 60, number: null});
  assert.deepEqual({...game.floor(badges())}, {now: 7, total: 7});
  assert.deepEqual({...game.floor({badges: [badge('unit', 7, 11), badge('unit', 10, 3)]})}, {now: 10, total: 17});
  assert.equal(game.nextBadge(badges()).id, 'streak7');
  assert.equal(game.nextBadge(null), null);
  assert.deepEqual(JSON.parse(JSON.stringify(api.badgeRows(badges().badges))), [
    ['連続で学習', '4日', '獲得 1枚・次は 7日', true], ['正解した問題', '6問', '次は 10問', false],
    ['まちがいを克服', '0問', '次は 5問', false], ['架空・単元', '7/7問', '獲得', true],
  ]);
  assert.throws(() => api.validate({...today(), badges: {yen: '100'}}), {code: 'DAILY_STUDY_INVALID_RESPONSE'});
});

test('learner sees one quest at a time, judgement waits, then results and local review', async () => {
  const v = screen(); grade(v);
  v.signIn('self_record'); await v.open();
  assert.equal(v.stage(), 'home');
  assert(v.adminHidden());
  assert.deepEqual(v.calls.map(p => p.action), ['today']);
  assert.doesNotMatch(v.text(), /架空 A|架空 B|架空 C/);
  await v.press('冒険に出る'); assert.equal(v.stage(), 'ready');
  assert.match(v.text(), /用語は30秒。.*30秒をすぎると、逃げられるよ/);
  await v.press('スタート'); assert.equal(v.heading(), '第1の間 / 3');
  assert.match(v.text(), /<架空 A>/);
  assert.doesNotMatch(v.text(), /架空 B|架空 C|正しい答え/);
  assert.equal(v.find('input').length, 1);
  v.type('合成入力'); await v.submit();
  assert.equal(v.stage(), 'judgement'); assert.match(v.text(), /撃破！.*あなたの答え.*正しい答え.*解説/);
  await v.advance(120000); assert.equal(v.stage(), 'judgement');
  await v.press('次の間へ'); assert.equal(v.heading(), '第2の間 / 3');
  assert.match(v.text(), /時間制限なし・じっくりでOK/);
  v.type('1'); await v.submit();
  assert.match(v.text(), /逃げられた.*あとで再戦できるよ/);
  await v.press('次の間へ'); assert.equal(v.heading(), '冒険の準備');
  assert.match(v.text(), /並べ替えは60秒。.*60秒をすぎると、逃げられるよ/);
  await v.press('スタート'); assert.equal(v.heading(), '第3の間 / 3');
  assert.match(v.text(), /リベンジ戦/);
  await v.press('架空項目二'); await v.press('架空項目一'); await v.submit();
  assert.deepEqual(Array.from(v.calls.at(-1).value), [1, 0]);
  await v.press('結果へ'); assert.match(v.text(), /1\/3 正解.*突破口をひらいた.*○ 化学.*× 科学.*× 公共/);
  const done = v.calls.length;
  await v.press('復習の間'); assert.match(v.text(), /架空 B/); assert.doesNotMatch(v.text(), /正しい答え/);
  assert(v.select('.dsg-guardian').className.includes('dsg-golem'));
  await v.press('答えを見る'); assert.match(v.text(), /正しい答え.*解説/);
  await v.press('次へ'); assert.match(v.text(), /架空 C/);
  await v.press('答えを見る'); await v.press('次へ');
  await v.press('塔にもどる'); assert.match(v.text(), /今日の冒険はクリア！.*次のクエストは 20:00/);
  await v.press('逃げられた'); assert.equal(v.stage(), 'judgement');
  assert.equal(v.calls.length, done);
  assert(v.calls.every(p => p.action !== 'status'));
});

test('no clock before Start; time pauses while hidden, confirming or away from the quest', async () => {
  const v = screen(); grade(v);
  v.signIn('self_record'); await v.open();
  await v.advance(31000);
  await v.press('冒険に出る'); await v.advance(31000);
  assert.deepEqual(v.calls.map(p => p.action), ['today']);
  await v.press('スタート'); assert.match(v.text(), /あと 30 秒/);
  await v.advance(25000); assert.match(v.text(), /あと 5 秒/);
  v.hidden(true); await v.advance(60000); v.hidden(false);
  assert.match(v.text(), /あと 5 秒/);
  await v.press('この問題おかしい');
  assert.match(v.text(), /今後は出なくなります/);
  assert.equal(v.select('.dsg-shell').inert, true);
  assert.equal(v.heading(), 'やめる');
  v.key('Tab'); assert.equal(v.heading(), 'はい');
  v.key('Tab'); assert.equal(v.heading(), 'やめる');
  v.hidden(true); await v.advance(20000); v.hidden(false);
  await v.advance(20000);
  assert.equal(v.calls.length, 1);
  v.key('Escape');
  assert.equal(v.select('.dsg-shell').inert, false);
  assert.equal(v.heading(), 'この問題おかしい');
  assert.equal(v.confirms.length, 0);
  assert.match(v.text(), /あと 5 秒/);
  v.type('架空の途中');
  await v.press('もどる'); await v.advance(31000);
  await v.press('冒険に出る'); assert.equal(v.stage(), 'quest');
  assert.equal(v.find('input')[0].value, '架空の途中');
  assert.match(v.text(), /あと 5 秒/);
  await v.advance(5000);
  assert.deepEqual({...v.calls.at(-1)}, {action: 'answer', day: '2026-12-31', slot: 1, value: '架空の途中'});
});

test('timer for every kind and timeout with empty, partial and complete answers', async () => {
  for (const [kind, draft, sent] of [
    ['term', '', null], ['formula', 'X7', 'X7'], ['order', [1], null], ['order', [1, 0], [1, 0]], ['number', '7', undefined],
  ]) {
    const v = screen();
    grade(v, [question(1, {kind, items: kind === 'order' ? ['架空項目一', '架空項目二'] : []})]);
    await begin(v);
    const limit = context.PALURUStudyGame.limits[kind];
    if (kind === 'order') for (const i of draft) await v.press(['架空項目一', '架空項目二'][i]);
    else v.type(draft);
    if (limit === null) {
      await v.advance(120000); assert.equal(v.calls.length, 1); assert.match(v.text(), /時間制限なし/);
    } else {
      assert.match(v.text(), new RegExp(`あと ${limit} 秒`));
      await v.advance(limit * 1000 - 100); assert.equal(v.calls.length, 1);
      await v.advance(100); assert.equal(v.calls.length, 2);
      assert.deepEqual(JSON.parse(JSON.stringify(v.calls.at(-1).value)), sent);
      if (sent === null) {
        assert.equal(v.select('.dsg-verdict-banner').textContent, '時間切れ！');
        assert.match(v.text(), /あとで再戦できるよ/);
      }
    }
  }
});

test('a wrong draft sent at timeout keeps the payload and shows the timed judgement', async () => {
  const v = screen();
  grade(v, [question(2, {kind: 'formula'})]);
  await begin(v);
  v.type('X7');
  await v.advance(60000);
  assert.deepEqual({...v.calls.at(-1)}, {action: 'answer', day: '2026-12-31', slot: 2, value: 'X7'});
  assert.equal(v.heading(), '時間切れ！');
  assert.match(v.text(), /あとで再戦できるよ.*あなたの答え/);
});

test('empty submissions, a lost send, and token refresh preserve the input and remaining time', async () => {
  const v = screen(); grade(v); await begin(v);
  await v.submit(); assert.equal(v.calls.length, 1); assert.match(v.text(), /答えを入れてから/);
  v.type('架空入力');
  await v.advance(7000);
  let reject;
  v.respond = () => new Promise((_, fail) => { reject = fail; });
  await v.submit();
  assert(v.find('input')[0].disabled);
  await v.submit();
  await v.advance(30000);
  assert.equal(v.calls.length, 2);
  reject(new TypeError('network')); await v.advance(0);
  assert.match(v.text(), /通信できませんでした。もう一度押してください。二重に記録されることはありません/);
  v.signIn('self_record');
  await v.advance(30000);
  assert.equal(v.find('input')[0].value, '架空入力');
  assert.match(v.text(), /あと 23 秒/);
  assert.equal(v.calls.length, 2);
  grade(v); await v.submit();
  assert.equal(v.calls.at(-1).value, '架空入力');
  assert.equal(v.stage(), 'judgement');
});

test('answer awards only actual floor gain and newly earned badges', async () => {
  const v = screen(), base = [badge('unit', 7, 6), badge('solved', 10, 6)];
  v.respond = async () => ({...today(sampleQuestions()), badges: badges({badges: base})});
  await begin(v);
  v.respond = async () => ({...today([question(1, {result: result(true)})]), badges: badges({
    badges: [badge('unit', 7, 7, '2026-12-31'), base[1]],
  })});
  v.type('架空入力'); await v.submit();
  assert.match(v.text(), /\+1階.*紋章を手に入れた！/);
  await v.press('結果へ'); assert.match(v.text(), /今日 \+1階.*今日の紋章/);
});

test('connection retry, day changes and permission failures clear stale screens', async () => {
  const v = screen(); grade(v); await begin(v); v.type('前の日の入力');
  v.respond = async p => {
    if (p.action === 'answer') throw Object.assign(new Error('x'), {code: 'STUDY_DAY_CHANGED'});
    return {...today(), day: '2027-01-01'};
  };
  await v.submit(); assert.equal(v.stage(), 'home'); assert.match(v.text(), /新しい問題に変わりました/);
  await v.press('冒険に出る'); assert.equal(v.stage(), 'ready');
  await v.press('スタート'); assert.equal(v.find('input')[0].value, '');
  await v.press('×'); assert.equal(v.stage(), null); assert(v.events.includes('paruru:view-request'));
  v.respond = async () => { throw new TypeError('network'); };
  await v.open(); assert.equal(v.stage(), 'error'); assert.match(v.text(), /通信できませんでした/); assert.doesNotMatch(v.text(), /問い/);
  assert(v.select('.dsg-tower-sky'));
  v.respond = async () => { throw Object.assign(new Error('x'), {code: 'FORBIDDEN'}); };
  await v.press('もう一度'); assert.equal(v.stage(), 'denied'); assert.match(v.text(), /使える人が決まっています/);
  v.lock(); assert.equal(v.text(), '');
});

test('preparing is a separate screen and can retry when the tower becomes ready', async () => {
  const v = screen();
  v.signIn('self_record');
  v.respond = async () => ({...today([]), status: 'preparing'});
  await v.open(); assert.equal(v.heading(), '塔の準備中');
  assert.doesNotMatch(v.text(), /冒険に出る/);
  grade(v);
  await v.press('もう一度'); assert.equal(v.stage(), 'home');
});

test('20:00 JST reloads once, including on resume; a failed reload waits for retry', async () => {
  const v = screen(); grade(v); await begin(v);
  v.hidden(true);
  await v.advance(23 * 3600000);
  assert.equal(v.calls.length, 1);
  v.respond = async () => { throw new TypeError('network'); };
  v.hidden(false); await v.advance(0);
  assert.equal(v.stage(), 'error');
  await v.advance(60000); assert.equal(v.calls.length, 2);
  v.respond = async () => ({...today(), day: '2027-01-01'});
  await v.press('もう一度');
  assert.match(v.text(), /20時を過ぎた/);
});

test('lock discards a delayed answer and allows the next session to load', async () => {
  const v = screen(); grade(v); await begin(v);
  let resolve;
  v.respond = () => new Promise(done => { resolve = done; });
  v.type('架空入力'); await v.submit();
  v.lock(); assert.equal(v.stage(), null); assert.equal(v.text(), '');
  v.signIn('self_record'); grade(v);
  const opening = v.open();
  await v.advance(0); assert.equal(v.calls.length, 2);
  resolve(today([question(1, {result: result(true)})]));
  await opening;
  assert.equal(v.stage(), 'home'); assert.equal(v.calls.length, 3);
  assert.doesNotMatch(v.text(), /正しい答え/);
});

test('report confirms, closes the quest and sends no fabricated answer', async () => {
  const v = screen(); grade(v); await begin(v);
  await v.press('この問題おかしい');
  assert.equal(v.calls.length, 1);
  await v.press('やめる');
  assert.equal(v.heading(), 'この問題おかしい');
  assert.equal(v.calls.length, 1);
  await v.press('この問題おかしい'); await v.press('はい');
  assert.deepEqual({...v.calls.at(-1)}, {action: 'report', day: '2026-12-31', slot: 1});
  assert.match(v.text(), /指摘済み.*もう出ません/);
  assert.doesNotMatch(v.text(), /正しい答え/);
});

test('redemption confirms the amount and number, reloads changed badges, and hides the button when open', async () => {
  const v = screen();
  const data = extra => ({...today(), badges: badges(extra)});
  let extra = {ready: 4, requests: asked('paid')};
  v.respond = async () => data(extra);
  v.signIn('self_record'); await v.open();
  await v.press('紋章'); assert.match(v.text(), /4枚 = 400円.*受け渡しずみ.*連続.*正解.*リベンジ.*単元制覇/);
  v.respond = async p => {
    if (p.action === 'redeem') throw Object.assign(new Error('x'), {code: 'STUDY_BADGES_CHANGED'});
    return data(extra);
  };
  await v.press('換金する'); assert.equal(v.select('.dsg-confirm-question').textContent, '4枚を400円に換金します。Kazに知らせます。');
  assert.equal(v.calls.length, 1);
  await v.press('やめる'); assert.equal(v.heading(), '換金する');
  assert.equal(v.calls.length, 1);
  await v.press('換金する'); await v.press('はい');
  assert.deepEqual({...v.calls.at(-2)}, {action: 'redeem', day: '2026-12-31', count: 4, number: 2});
  assert.equal(v.calls.at(-1).action, 'today');
  assert.match(v.text(), /バッジの枚数が変わりました/);
  await v.press('紋章');
  extra = {ready: 0, requests: [{...asked('open')[0], number: 2, count: 4, yen: 400}, ...asked('paid')]};
  v.respond = async () => data(extra);
  await v.press('換金する'); await v.press('はい');
  assert.match(v.text(), /申請中 4枚・400円/); assert.doesNotMatch(v.text(), /換金する|0枚 = 0円/);
  extra = {ready: 0, requests: asked('paid')};
  await v.press('もどる'); await v.press('×'); await v.open(); await v.press('紋章');
  assert.match(v.text(), /紋章を集めると、ここに宝がたまるよ/);
  assert.doesNotMatch(v.text(), /換金する|0枚 = 0円/);
});

test('ready is seen only after Start and is tracked per kind even for matching limits', async () => {
  const v = screen();
  grade(v, [question(1, {kind: 'formula'}), question(2, {kind: 'order'}), question(3, {kind: 'formula'})]);
  v.signIn('self_record'); await v.open();
  await v.press('冒険に出る');
  assert.match(v.text(), /化学式は60秒。/);
  await v.press('もどる'); await v.press('冒険に出る');
  assert.equal(v.stage(), 'ready');
  await v.press('スタート'); v.type('X7'); await v.submit();
  await v.press('次の間へ');
  assert.equal(v.stage(), 'ready');
  assert.match(v.text(), /並べ替えは60秒。/);
  await v.press('もどる'); await v.press('3の間・架空');
  assert.equal(v.stage(), 'quest');
  assert.match(v.text(), /あと 60 秒/);
});

test('result gives the title for each score', async () => {
  const titles = ['作戦を立て直そう', '突破口をひらいた', 'あと一歩！', '完全制覇！'];
  for (const [score, title] of titles.entries()) {
    const v = screen();
    grade(v, [1, 2, 3].map(slot => question(slot, {result: result(slot <= score)})));
    v.signIn('self_record'); await v.open();
    assert.match(v.text(), new RegExp(`今日の正解.*${'★'.repeat(score)}${'☆'.repeat(3 - score)}.*${score}/3`));
    await v.press('結果を見る');
    assert.match(v.text(), new RegExp(`${score}/3 正解.*${title}`));
  }
});

test('administrator starts at the 14-day record, settles requests and opens an isolated trial', async () => {
  const v = screen();
  const status = state => ({released: false, bank_total: 9, days: [{day: '2026-12-31', opened_at: null, results: []}], badges: badges({requests: asked(state)})});
  v.signIn('admin');
  v.respond = async p => p.action === 'today' ? {...today(), trial: true, badges: badges()} : status(p.action === 'settle' ? 'paid' : 'open');
  await v.open();
  assert.deepEqual(v.calls.map(p => p.action), ['status']);
  assert.equal(v.stage(), null); assert(!v.adminHidden());
  assert.match(v.adminText(), /換金の申請：2枚・200円.*本人の記録（14日分）.*公開前.*未開封/);
  assert.doesNotMatch(v.adminText(), /問い|英検|試し解き/);
  await v.press('渡した', true);
  assert.deepEqual({...v.calls.at(-1)}, {action: 'settle', number: 1, result: 'paid'});
  assert.match(v.adminText(), /受け渡しずみ/); assert.doesNotMatch(v.adminText(), /渡した/);
  const respond = v.respond;
  v.respond = async p => { if (p.action === 'status') throw new TypeError('network'); return respond(p); };
  await v.open(); assert.match(v.status(), /通信できませんでした.*の内容です/);
  await v.press('本人の画面を試す', true);
  assert.equal(v.stage(), 'home'); assert.match(v.text(), /試し解き/);
  await v.press('紋章'); assert.doesNotMatch(v.text(), /換金する|架空・単元|枚 =/);
  v.lock(); assert.equal(v.adminText(), ''); assert(v.adminHidden());
});
