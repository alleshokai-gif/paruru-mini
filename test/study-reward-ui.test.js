'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { setImmediate: drain } = require('node:timers/promises');
const { mount, roleFor } = require('../features/study-reward/page');

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.listeners = {}; this.text = ''; }
  set textContent(text) { this.text = String(text); this.children = []; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
  set innerHTML(_) { assert.fail('reward page must use textContent'); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.text = ''; this.children = children; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(type, callback) { this.listeners[type] = callback; }
  click() { if (!this.disabled) this.listeners.click(); }
  all() { return [this, ...this.children.flatMap(child => child.all())]; }
}

const learner = { memberUserId: 'youngest_daughter', role: 'self_record', allowedViews: ['home'] };
const parent = { memberUserId: 'mother', role: 'self_record', allowedViews: ['home'] };
const today = '2026-12-30';
const syntheticLabel = '<img src=fixture onerror=alert(1)>';

function state(overrides = {}) {
  return {
    role: 'learner', today, startDate: '2026-12-28', sourceOk: true, sourceLatest: '2026-12-29',
    stamps: { confirmed: 5, card: 2, toNext: 1, pending: 1, todayState: 'pending' },
    week: [
      { date: '2026-12-28', state: 'confirmed' }, { date: '2026-12-29', state: 'none' },
      { date: today, state: 'pending' }, { date: '2026-12-31', state: 'future' },
      { date: '2027-01-01', state: 'future' }, { date: '2027-01-02', state: 'future' },
      { date: '2027-01-03', state: 'future' },
    ],
    coins: { unpaid: 12, unpaidYen: 1200, requested: 0, requestable: 12, paidYen: 0 },
    openRequest: null, badges: { total: 10, latest: { date: today, badge: syntheticLabel } },
    challenge: { unit: '架空の単元', nextDate: '2027-01-04', ready: false, lastPct: 72, lastDate: today, doneThisMonth: false },
    ...overrides,
  };
}

function setup(actor, getResponse) {
  const listeners = {};
  const nodes = Object.fromEntries(['View', 'Content', 'Status', 'Reload', 'Back'].map(key => ['studyReward' + key, new Element('div')]));
  const document = { createElement: tag => new Element(tag), getElementById: id => nodes[id],
    addEventListener(type, callback) { listeners[type] = callback; },
  };
  const calls = [];
  const api = (action, payload, signal) => {
    calls.push({ action, payload, signal });
    return getResponse(action, payload);
  };
  const session = context => listeners['paruru:authenticated']({ detail: { context, studyRewardApi: api } });
  const open = async () => {
    const work = [];
    listeners['study-reward:opened']({ detail: { waitUntil: promise => work.push(promise) } });
    await Promise.all(work);
  };
  mount(document);
  session(actor);
  const content = nodes.studyRewardContent;
  return { session, open, calls, content, listeners, reload: nodes.studyRewardReload, status: nodes.studyRewardStatus,
    button: label => content.all().find(el => el.tag === 'button' && el.textContent === label) };
}

test('learner cards show pending stamps, bounded coins, literal labels, week and rules in order', async () => {
  const w = setup(learner, async () => state());
  await w.open();
  assert.deepEqual(w.content.all().filter(el => el.tag === 'h2').map(el => el.textContent),
    ['スタンプカード', '100円玉', 'バッジ', 'にがてチャレンジ', '今週の学習']);
  assert.deepEqual(w.content.all().find(el => el.className === 'reward-stamps').children.map(el => el.dataset.state),
    ['confirmed', 'confirmed', 'pending']);
  assert.equal(w.content.all().find(el => el.className === 'reward-coins').children.filter(el => el.tag === 'span').length, 10);
  assert.match(w.content.textContent, /×12/);
  for (const copy of ['あと1日で 100円', '1,200円', 'やったね！ メールで かくにん中だよ', 'メールは 9時間くらい おくれて とどくよ',
    '1月4日から ちょうせんできるよ', '— きろくが まだ とどいていない日', syntheticLabel]) {
    assert.ok(w.content.textContent.includes(copy), copy);
  }
  assert.equal(w.content.all().find(el => el.className === 'reward-week').children.length, 7);
  assert.ok(!/72%|学習なし|やっていない|要対応/.test(w.content.textContent));
  assert.equal(w.button('やった！'), undefined);
  assert.equal(w.button('交換したい').disabled, false);
});

test('learner tap, request and exceptional states use server conditions and preserve the open amount', async () => {
  let dto = state({ stamps: { card: 0, toNext: 3, pending: 0, todayState: 'none' } });
  const w = setup(learner, async action => {
    if (action === 'tap') dto = state({ stamps: { card: 0, toNext: 3, pending: 1, todayState: 'pending' } });
    if (action === 'request') dto = state({ openRequest: { number: 1, count: 2, yen: 200, on: today } });
    return dto;
  });
  await w.open();
  w.button('やった！').click();
  await drain();
  assert.match(w.content.textContent, /かくにん中だよ/);
  w.button('交換したい').click();
  await drain();
  assert.match(w.content.textContent, /おうちの人に おねがい中（200円）/);
  assert.equal(w.button('交換したい'), undefined);
  dto = state({ stamps: { card: 1, toNext: 2, pending: 0, todayState: 'confirmed' },
    challenge: { unit: '架空の単元', ready: false, doneThisMonth: true } });
  await w.open();
  assert.match(w.content.textContent, /きょうの スタンプ、ついたよ.*今月は クリア！/);
  dto = state({ sourceOk: false, stamps: { card: 0, toNext: 3, pending: 0, todayState: 'cancelled' },
    coins: { unpaid: 0, unpaidYen: 0, requestable: 0 }, badges: { total: null, latest: null } });
  await w.open();
  assert.match(w.content.textContent, /学習データを読めませんでした。スタンプと100円玉は記録ずみの分です。/);
  assert.match(w.content.textContent, /おうちの人に きいてみてね/);
  assert.equal(w.button('交換したい').disabled, true);
});

test('writes disable the control and a dropped response never retries before explicit refresh', async () => {
  let rejectWrite;
  const w = setup(learner, async action => {
    if (action === 'get') return state();
    return new Promise((_, reject) => { rejectWrite = reject; });
  });
  await w.open();
  const request = w.button('交換したい');
  request.click();
  assert.equal(request.disabled, true);
  assert.equal(w.reload.disabled, true);
  request.click();
  rejectWrite(new Error('synthetic network failure'));
  await drain();
  assert.equal(w.status.textContent, 'とどいたか わかりません。「さいしんにする」を おしてね。');
  await w.open();
  assert.deepEqual(w.calls.map(call => call.action), ['get', 'request']);
  assert.equal(w.button('交換したい').disabled, true);
  w.reload.click();
  await drain();
  assert.deepEqual(w.calls.map(call => call.action), ['get', 'request', 'get']);
  assert.equal(w.button('交換したい').disabled, false);
});

test('parent action queue, confirmation dialogs, weak-unit table, baseline, history and empty state', async () => {
  const parentState = {
    role: 'parent', pendingTaps: [{ date: today }], openRequest: { number: 2, count: 2, yen: 200, on: today },
    badges: { total: 8, latest: null, baselineMismatch: true },
    weakUnits: [{ unit: syntheticLabel, pct: 60, questions: 10, lastDate: today, recheckOn: '2027-01-06', queued: false }],
    challengeQueue: ['架空の単元'], history: [{ occurredOn: today, kind: 'request', amount: 200, number: 2 }],
  };
  const dialog = [];
  let confirmed = false;
  const oldConfirm = global.confirm;
  global.confirm = message => { dialog.push(message); return confirmed; };
  try {
    const w = setup(parent, async action => state(action === 'pay'
      ? { ...parentState, openRequest: null, pendingTaps: [] } : parentState));
    await w.open();
    assert.equal(w.content.all().find(el => el.tag === 'h2').textContent, '要対応');
    assert.match(w.content.textContent, /200円.*確認した.*取り消す.*基準の9個.*初回正答率.*60%.*交換と発生の履歴/);
    w.button('渡した').click();
    assert.equal(w.calls.length, 1);
    assert.match(dialog[0], /200円/);
    assert.equal(w.button('取り消す').className, 'reward-button reward-danger');
    w.button('取り消す').click();
    assert.match(dialog[1], /12月30日/);
    confirmed = true;
    w.button('取り消す').click();
    await drain();
    assert.deepEqual(w.calls.at(-1).payload, { date: today });
    w.button('確認した').click();
    await drain();
    assert.deepEqual(w.calls.at(-1).payload, { date: today });
    w.button('次のチャレンジにする').click();
    await drain();
    assert.deepEqual(w.calls.at(-1).payload, { unit: syntheticLabel });
    w.button('渡した').click();
    await drain();
    assert.deepEqual(w.calls.at(-1).payload, { request: 2 });
    assert.match(w.content.textContent, /対応することはありません/);
  } finally { global.confirm = oldConfirm; }
});

test('lock and member switch clear private text, abort a pending read and discard its stale response', async () => {
  let finish;
  let slow = false;
  const w = setup(learner, async () => slow ? new Promise(resolve => { finish = resolve; }) : state());
  await w.open();
  slow = true;
  const pending = w.open();
  const signal = w.calls.at(-1).signal;
  w.listeners['kaz-os:locked']();
  assert.equal(signal.aborted, true);
  assert.equal(w.content.children.length, 0);
  finish(state());
  await pending;
  assert.equal(w.content.textContent, '');
  await w.open();
  assert.equal(w.calls.length, 2);
  slow = false;
  w.session(learner);
  await w.open();
  w.session(parent);
  assert.equal(w.content.textContent, '');
});

test('view gate, hashes, cache entries, menu label and builds match the authenticated PWA wiring', () => {
  const read = file => fs.readFileSync(file, 'utf8');
  const app = read('app.js');
  const index = read('index.html');
  const sw = read('sw.js');
  const build = vm.createContext();
  vm.runInContext(read('build.js'), build);
  const config = read('features/navigation/config.js');
  const scope = vm.createContext({ appAuthenticationState: 'active_member' });
  vm.runInContext(app.slice(app.indexOf('function isViewAllowed_'), app.indexOf('function getViewNavigationItems_')), scope);
  for (const [context, expected] of [[learner, 'learner'], [{ ...learner, role: '' }, 'learner'], [parent, 'parent'],
    [{ ...parent, memberUserId: 'fixture_admin', role: 'admin' }, 'parent'], [{ ...parent, memberUserId: 'father' }, 'parent'],
    [{ ...learner, role: 'guardian' }, ''], [{ ...learner, memberUserId: 'second_son' }, ''],
    [{ ...learner, memberUserId: 'eldest_daughter' }, ''], [{ ...learner, allowedViews: [] }, ''], [null, '']]) {
    scope.activeMembershipContext = context;
    assert.equal(roleFor(context), expected);
    assert.equal(Boolean(scope.isViewAllowed_('study-reward')), Boolean(expected));
  }
  scope.activeMembershipContext = { ...learner, features: { cashflow: true } };
  assert.equal(scope.isViewAllowed_('cashflow'), false);
  assert.equal(scope.isViewAllowed_('study-sapuri'), false);
  scope.activeMembershipContext = parent;
  assert.equal(scope.isViewAllowed_('cashflow'), true);
  scope.appAuthenticationState = 'locked';
  assert.equal(scope.isViewAllowed_('study-reward'), false);
  assert.match(app, /location\?\.hash === "#study-reward"/);
  assert.match(app, /"study-reward:opened"/);
  assert.match(app, /callHomeControlApi\(body, \{ signal: controller.signal \}\)/);
  assert.match(index, /data-view="study-reward" hidden/);
  assert.match(config, /id: "study-reward", label: "スタサプごほうび", short: "ごほうび", pinnable: true, icon: "⭐"/);
  for (const resource of ['page.js', 'view.css']) {
    assert.ok(sw.includes('versioned("features/study-reward/' + resource + '")'));
    assert.ok(index.includes('features/study-reward/' + resource + '?v=' + build.BUILD_ID));
  }
  assert.doesNotMatch(read('features/study-reward/page.js'), /innerHTML|localStorage|sessionStorage|indexedDB/);
});

