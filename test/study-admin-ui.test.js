'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { mount } = require('../features/study-reward/page');
const { mountAdmin, coinSources, badgeGroups } = require('../features/study-reward/admin');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.listeners = {}; this.text = ''; }
  set textContent(text) { this.text = String(text); this.children = []; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
  set innerHTML(_) { assert.fail('must use textContent'); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.text = ''; this.children = children; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(type, callback) { this.listeners[type] = callback; }
  focus() { this.focused = true; }
  click() { if (!this.disabled) this.listeners.click(); }
  all() { return [this, ...this.children.flatMap(child => child.all())]; }
}

const row = (kind, day, amount, number = null, detail = '') =>
  ({ kind, occurredOn: '2027-01-' + day, recordedAt: `2027-01-${day}T00:00:00.000Z`, amount, number, detail });
// Newest first, ties in reverse ledger order, exactly as studyReward.get returns it.
const history = () => [row('request', '07', 200, 2), row('badge', '07', 100, null, '架空バッジB'), row('stamp', '05', 100, 2),
  row('paid', '03', 100, 1), row('request', '02', 100, 1), row('stamp', '02', 100, 1)];
const coin = (kind, day, detail = '') => ({ kind, occurredOn: '2027-01-' + day, detail, amount: 100 });
const ledger = () => ({ coinLedger: [coin('badge', '07', '架空バッジB'), coin('stamp', '05'), coin('stamp', '02')],
  requests: [{ number: 2, on: '2027-01-07', yen: 200, paid: false, paidOn: null, coins: [coin('stamp', '05'), coin('badge', '07', '架空バッジB')] },
    { number: 1, on: '2027-01-02', yen: 100, paid: true, paidOn: '2027-01-03', coins: [coin('stamp', '02')] }] });
const admin = { memberUserId: 'father', homeId: 'h', role: 'admin', allowedViews: ['home'] };

function state(overrides = {}) {
  return { role: 'parent', today: '2027-01-07', startDate: '2026-12-28', sourceOk: true, sourceLatest: '2027-01-06',
    stamps: { confirmed: 7, card: 1, toNext: 2, pending: 2, todayState: 'pending' }, week: [],
    coins: { unpaid: 2, unpaidYen: 200, requested: 2, requestable: 0, paidYen: 100 },
    openRequest: { number: 2, count: 2, yen: 200, on: '2027-01-07' },
    badges: { total: 10, latest: { date: '2027-01-07', badge: '架空バッジB' } },
    challenge: { unit: '架空の単元', nextDate: '2027-01-09', ready: false, lastPct: 40, lastDate: '2027-01-02', doneThisMonth: false },
    pendingTaps: [{ date: '2027-01-06' }, { date: '2027-01-07' }], history: history(), weakUnits: [], challengeQueue: ['架空の単元'],
    ...ledger(),
    ...overrides };
}
const quiet = { pendingTaps: [], openRequest: null, challengeQueue: [], challenge: null };

function setup(respond, context = admin) {
  const listeners = {};
  const nodes = Object.fromEntries(['studyAdminRewardView', 'studyAdminRewardContent', 'studyAdminRewardStatus', 'studyAdminRewardReload',
    'studyTabReward', 'studyTabAnalysis', 'studySapuriPanel'].map(id => [id, new Element('div')]));
  const doc = { createElement: tag => new Element(tag), getElementById: id => nodes[id] || null,
    addEventListener(type, callback) { (listeners[type] ||= []).push(callback); } };
  const calls = [];
  const emit = (type, detail) => (listeners[type] || []).forEach(callback => callback({ detail }));
  mountAdmin(doc, mount);
  const api = async (action, payload) => { calls.push([action, payload]); return respond(action, payload); };
  emit('paruru:authenticated', { context, studyRewardApi: api });
  const content = nodes.studyAdminRewardContent;
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return { nodes, content, calls, emit, settle, status: nodes.studyAdminRewardStatus, reload: nodes.studyAdminRewardReload,
    async open() { const work = []; emit('study-sapuri:opened', { waitUntil: promise => work.push(promise) }); await Promise.all(work); },
    button: label => content.all().find(el => el.tag === 'button' && el.textContent === label),
    heads: () => content.all().filter(el => el.className === 'reward-panel-head').map(el => el.textContent),
    kpis: () => Object.fromEntries(content.all().find(el => el.className === 'reward-kpis').children
      .map(item => [item.children[0].textContent, item.children.slice(1).map(el => el.textContent).join('|')])) };
}

test('pending work comes first, then figures that match the server values', async () => {
  const w = setup(async () => state());
  await w.open();
  assert.deepEqual(w.heads().slice(0, 4), ['要対応', 'ごほうびの状況', '交換申請', '100円玉はどこから増えたか']);
  const kpis = w.kpis();
  assert.equal(kpis['有効学習日'], '7日|次の100円まであと2日');
  assert.match(kpis['交換できる額'], /^0円/);
  assert.match(kpis['申請中'], /^200円\|1月7日に申請/);
  assert.match(kpis['支払い済み累計'], /^100円/);
  assert.equal(kpis['獲得バッジ'], '10個|開始時9個＋新規1個');
  assert.equal(kpis['苦手チャレンジ'], '達成0回|次は1月9日から');
  assert.match(w.status.textContent, /時点 ・ 学習記録 1月6日まで/);
});

test('no request and a zero balance are zero; unread source values are not', async () => {
  const empty = setup(async () => state({ ...quiet, history: [], coinLedger: [], requests: [], coins: { unpaid: 0, unpaidYen: 0, requested: 0, requestable: 0, paidYen: 0 },
    badges: { total: 9, latest: null } }));
  await empty.open();
  assert.match(empty.content.textContent, /対応することはありません/);
  assert.match(empty.content.textContent, /交換申請はまだありません/);
  assert.equal(empty.kpis()['交換できる額'], '0円|まだ申請していない分');
  assert.equal(empty.kpis()['獲得バッジ'], '9個|開始時9個＋新規0個');

  const down = setup(async () => state({ sourceOk: false, sourceLatest: null, badges: { total: null, latest: null } }));
  await down.open();
  assert.equal(down.kpis()['獲得バッジ'], '—|学習データ未確認');
  assert.match(down.kpis()['有効学習日'], /^7日\|記録済みの分/);
  assert.match(down.kpis()['苦手チャレンジ'], /学習データ未確認/);
  assert.match(down.status.textContent, /学習記録 未確認/);

  const odd = setup(async () => state({ badges: { total: 8, latest: null, baselineMismatch: true } }));
  await odd.open();
  assert.equal(odd.kpis()['獲得バッジ'], '8個|開始時の9個と一致しません');
});

test('request rows show the ledger coins; an older server is reported, never shown as zero', async () => {
  const w = setup(async () => state({ history: [] }));
  await w.open();
  assert.match(w.content.textContent, /1月7日申請申請中200円対象: スタンプ3日分×1、バッジ「架空バッジB」/);
  assert.match(w.content.textContent, /1月2日申請渡し済み（1月3日）100円対象: スタンプ3日分×1/);
  assert.match(w.content.textContent, /スタンプ3日分2枚 ・ 200円バッジ1枚 ・ 100円チャレンジ0枚 ・ 0円/);

  const old = setup(async () => state({ coinLedger: undefined, requests: undefined }));
  await old.open();
  assert.match(old.kpis()['苦手チャレンジ'], /^—/);
  assert.match(old.kpis()['申請中'], /^200円/);
  assert.doesNotMatch(old.content.textContent, /交換申請はまだありません|0枚|まだ達成していません|未反映/);
  assert.match(old.content.textContent, /サーバーの更新待ち/);
  assert.ok(old.button('渡した'), 'recording a payment does not depend on the lists');
});

test('coin sources and badges keep the start, new and not-yet-reflected apart', async () => {
  assert.deepEqual(coinSources(state().coinLedger).map(k => [k.kind, k.count, k.yen]), [['stamp', 2, 200], ['badge', 1, 100], ['challenge', 0, 0]]);
  const listed = [{ date: '2027-01-07', badge: '架空バッジ Ｂ' }, { date: '2027-01-06', badge: '架空バッジC' },
    { date: '2026-12-01', badge: '架空バッジA' }, { date: null, badge: '架空バッジD' }];
  const groups = badgeGroups(state(), listed);
  assert.deepEqual([groups.rewarded.length, groups.before.length, groups.waiting.map(b => b.badge), groups.undated.length], [1, 1, ['架空バッジC'], 1]);

  const w = setup(async () => state());
  await w.open();
  assert.match(w.content.textContent, /対象外）読み込み中です/);
  w.emit('study-sapuri:data', { state: 'ready', badges: listed });
  assert.match(w.content.textContent, /12月1日架空バッジA/);
  assert.match(w.content.textContent, /ごほうび未反映1月6日架空バッジC/);
  w.emit('study-sapuri:data', { state: 'failed', badges: [] });
  assert.match(w.content.textContent, /学習分析を読めないため、一覧は表示できません/);
  assert.match(w.kpis()['獲得バッジ'], /^10個/, 'a failed analysis keeps the reward figures');
  assert.equal(w.calls.length, 1, 'badge data never triggers another request');
});

test('payment is confirmed, sent once and shown from the new answer', async () => {
  global.confirm = () => true;
  let release;
  const paid = state({ ...quiet, coins: { unpaid: 0, unpaidYen: 0, requested: 0, requestable: 0, paidYen: 300 },
    requests: ledger().requests.map(r => ({ ...r, paid: true, paidOn: r.paidOn || '2027-01-07' })), history: [row('paid', '07', 200, 2), ...history()] });
  const w = setup(action => action === 'pay' ? new Promise(resolve => { release = () => resolve(paid); }) : state());
  await w.open();
  const pay = w.button('渡した');
  pay.click(); pay.disabled = false; pay.click();
  w.button('確認した').click();
  assert.deepEqual(w.calls.slice(1), [['pay', { request: 2 }]]);
  release(); await w.settle();
  assert.match(w.status.textContent, /渡したことを記録しました/);
  assert.match(w.kpis()['支払い済み累計'], /^300円/);
  assert.match(w.content.textContent, /渡し済み（1月7日）/);
  assert.equal(w.button('渡した'), undefined);
  delete global.confirm;
});

test('an unknown write and a failed refresh block actions until a good read', async () => {
  global.confirm = () => true;
  let fail = false;
  const w = setup(async () => { if (fail) throw new Error('network'); return state(); });
  await w.open();
  fail = true;
  w.button('渡した').click(); await w.settle();
  assert.match(w.status.textContent, /記録できたか確認できません/);
  assert.equal(w.button('渡した').disabled, true);
  fail = false; w.reload.click(); await w.settle();
  assert.equal(w.button('渡した').disabled, false);
  fail = true; w.reload.click(); await w.settle();
  assert.match(w.content.textContent, /前回 .+ の内容です/);
  assert.equal(w.button('渡した').disabled, true);
  delete global.confirm;

  const never = setup(async () => { throw new Error('network'); });
  await never.open();
  assert.equal(never.content.children.length, 0, 'a failed first read shows no figures');
  assert.match(never.status.textContent, /読み込めませんでした/);
});

test('only the administrator reads; feature off, lock and other members show nothing', async () => {
  for (const context of [{ ...admin, role: 'guardian', memberUserId: 'mother' }, { ...admin, role: 'self_record', memberUserId: 'youngest_daughter' },
    { ...admin, features: { 'study-reward': false } }]) {
    const w = setup(async () => state(), context);
    await w.open();
    assert.equal(w.calls.length, 0);
    assert.equal(w.content.children.length, 0);
  }
  const w = setup(async () => state());
  await w.open();
  w.emit('kaz-os:locked');
  w.emit('study-sapuri:data', { state: 'ready', badges: [{ date: '2026-12-01', badge: '架空' }] });
  assert.equal(w.content.children.length, 0);
});

test('pending rows fold after two with the request first; tabs switch and reopen on rewards', async () => {
  const w = setup(async () => state());
  await w.open();
  const rows = w.content.all().filter(el => el.className === 'reward-action-row');
  assert.match(rows[0].textContent, /交換のおねがい 200円/);
  assert.deepEqual(rows.map(el => Boolean(el.hidden)), [false, false, true]);
  w.button('あと1件を表示').click();
  assert.equal(rows[2].hidden, false);
  w.nodes.studyTabAnalysis.click();
  assert.deepEqual([w.nodes.studyAdminRewardView.hidden, w.nodes.studySapuriPanel.hidden], [true, false]);
  w.nodes.studyTabAnalysis.listeners.keydown({ key: 'ArrowLeft', preventDefault() {} });
  assert.equal(w.nodes.studyTabReward.focused, true);
  w.nodes.studyTabAnalysis.click(); await w.open();
  assert.equal(w.nodes.studySapuriPanel.hidden, true);
});

test('administrator links to the reward page land on the merged page; others are unchanged', () => {
  const app = read('app.js');
  const scope = { appAuthenticationState: 'active_member', activeMembershipContext: admin }; vm.createContext(scope);
  const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));
  vm.runInContext(part('function isViewAllowed_(viewName)', '\nfunction getViewNavigationItems_') + part('function normalizeAllowedView_', '\nfunction applyAllowedViews_'), scope);
  assert.equal(scope.normalizeAllowedView_('study-reward'), 'study-sapuri');
  scope.activeMembershipContext = { ...admin, features: { 'study-sapuri': false } };
  assert.equal(scope.normalizeAllowedView_('study-reward'), 'study-reward');
  scope.activeMembershipContext = { ...admin, features: { 'study-reward': false } };
  assert.equal(scope.normalizeAllowedView_('study-reward'), 'home');
  for (const member of ['mother', 'youngest_daughter']) {
    scope.activeMembershipContext = { memberUserId: member, role: 'self_record', allowedViews: ['home'] };
    assert.equal(scope.normalizeAllowedView_('study-reward'), 'study-reward');
  }
  assert.match(read('features/navigation/config.js'), /id: "study-reward"[^\n]+mergedInto: "study-sapuri"/);
  assert.match(read('features/navigation/home-pins.js'), /row\.hidden = destination\.hidden \|\| Boolean\(!pinned && item\.mergedInto && isVisible\(item\.mergedInto\)\)/);
  assert.match(app, /detail\.navigationId && activeView === viewName/);
  assert.ok(read('sw.js').includes('versioned("features/study-reward/admin.js")'));
  assert.doesNotMatch(read('features/study-reward/admin.js'), /innerHTML|localStorage|sessionStorage|indexedDB|console\./);
});
