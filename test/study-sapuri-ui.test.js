'use strict';
// Synthetic UI contract tests. Invented values only.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const pageSource = read('features/study/page.js');

class FakeElement {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attributes = {}; this.className = ''; this._text = ''; this.listeners = {}; }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  set innerHTML(_) { throw new Error('innerHTML must not be used'); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this._text = ''; this.children = nodes; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k]; }
  addEventListener(n, f) { this.listeners[n] = f; }
  all() { return [this, ...this.children.flatMap(c => c.all())]; }
}

function data(overrides = {}) {
  return {period: '2026-01-01〜2026-01-20', generatedAt: null,
    metrics: {periodLabel: '2026-01-01〜2026-01-20', studyDays: 0, elapsedDays: 20, studyDayRate: 0, streakDays: 0,
      completedLessons: 3, answers: 9, accuracyRate: null, firstTryAccuracyRate: 70, retryLessons: null,
      retryPerfectLessons: 0, attemptedUnits: 2, masteredUnits: 1, unitMasteryRate: 50, badges: 1},
    daily: [
      {date: '2026-01-20', studied: null, lessons: 0, questions: 0, correct: 0, pct: null, retries: 0, durationSec: 0, rule: '架空：1問以上で学習日'},
      {date: '2026-01-19', studied: null, lessons: 1, questions: 1, correct: 0, pct: 0, retries: 0, durationSec: 120, rule: '架空：1問以上で学習日'},
      {date: '2026-01-18', studied: null, lessons: 0, questions: 0, correct: 0, pct: null, retries: 0, durationSec: 0, rule: null},
      {date: '2026-01-17', studied: null, lessons: null, questions: null, correct: null, pct: null, retries: null, durationSec: null, rule: null},
    ], dailyTotal: 40,
    units: [{unit: '<img src=x onerror=alert(1)>', firstDate: null, lastDate: '2026-01-10', firstCorrect: 0, firstTotal: 5, firstPct: 0,
      lessons: 1, retried: null, retryCleared: null, className: '架空分類', state: null}], unitTotal: 1,
    badges: [{date: '2026-01-05', badge: '架空バッジ'}], badgeTotal: 1,
    strengths: ['架空得意'], weaknesses: [], ...overrides};
}

function loadPure() {
  const context = {}; context.globalThis = context;
  vm.runInNewContext(pageSource, context, {filename: 'page.js'});
  return context.PALURUStudySapuri;
}

test('existing daily judgement: one answer qualifies; current day and unknown are not "no learning"', () => {
  const api = loadPure();
  const d = data();
  const ref = api.referenceDate(d);
  assert.equal(ref, '2026-01-20');
  assert.equal(api.dayStatus(d.daily[0], ref).kind, 'pending', 'snapshot day is still counting');
  assert.equal(api.dayStatus(d.daily[1], ref).kind, 'studied', 'one answer with zero correct still counts');
  assert.equal(api.dayStatus(d.daily[2], ref).kind, 'none');
  assert.equal(api.dayStatus(d.daily[3], ref).kind, 'unknown', 'missing counts are not labeled as no learning');
  assert.equal(api.dayStatus({date: '2026-01-21', questions: 0}, ref).kind, 'pending');
  assert.equal(api.referenceDate({period: '2026-01-01〜2026-01-15', metrics: {}}), '2026-01-15');
  assert.equal(api.referenceDate({period: null, metrics: {}}), null);
});

test('zero and null are distinguished', () => {
  const api = loadPure();
  assert.equal(api.value(0, '%'), '0%'); assert.equal(api.value(null, '%'), '—'); assert.equal(api.value(undefined), '—');
});

test('renderer uses textContent, shows 4 rates, source period and absent generation time and no browser-time substitute', () => {
  const api = loadPure();
  const container = new FakeElement('div');
  const make = (tag, text) => { const el = new FakeElement(tag); if (text !== undefined) el.textContent = String(text); return el; };
  api.render(container, data(), make);
  const text = container.textContent;
  const rates = container.all().filter(el => el.className === 'study-sapuri-rate');
  assert.deepEqual(rates.map(el => el.dataset.metric), ['studyDayRate', 'accuracyRate', 'firstTryAccuracyRate', 'unitMasteryRate']);
  assert.match(rates[0].textContent, /0%/); assert.match(rates[1].textContent, /—/);
  for (const label of ['対象期間', '生成時刻', 'スナップショットに記録なし', '最近の学習', '得意', '苦手', '単元（1件）', 'バッジ（1個）', '最新4日分を表示（全40日）', '集計待ち', '学習あり', '学習なし', '記録不明', '判定: 1問でも回答した日を学習日とします']) {
    assert.ok(text.includes(label), label);
  }
  assert.ok(text.includes('<img src=x onerror=alert(1)>'), 'markup stays literal text');
  assert.ok(!/T\d{2}:\d{2}/.test(text));
});

test('response validation rejects malformed payloads', () => {
  const api = loadPure();
  assert.throws(() => api.validate(null), {code: 'STUDY_SAPURI_INVALID_RESPONSE'});
  assert.throws(() => api.validate(data({daily: 'x'})), {code: 'STUDY_SAPURI_INVALID_RESPONSE'});
  assert.throws(() => api.validate(data({daily: [{date: 'bad'}]})), {code: 'STUDY_SAPURI_INVALID_RESPONSE'});
  assert.ok(api.validate(data()));
});

test('page lifecycle: admin-only API, memory-only data, cleared on lock', async () => {
  const ids = {}, docListeners = {};
  for (const id of ['studySapuriPanel', 'studySapuriStatus', 'studySapuriContent', 'studySapuriReload', 'studySapuriBack']) ids[id] = new FakeElement('div');
  const document = {getElementById: id => ids[id] || null, createElement: tag => new FakeElement(tag),
    addEventListener: (n, f) => { docListeners[n] = f; }, dispatchEvent() {}};
  const context = {document, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } }}; context.globalThis = context;
  vm.runInNewContext(pageSource, context, {filename: 'page.js'});
  let calls = 0;
  const api = async () => { calls++; return data(); };
  const open = async () => { const pending = []; docListeners['study-sapuri:opened']({detail: {waitUntil: p => pending.push(p)}}); await Promise.all(pending); };
  docListeners['paruru:authenticated']({detail: {context: {role: 'guardian'}, studySapuriApi: api}});
  await open();
  assert.equal(calls, 0, 'non-admin never calls the API');
  docListeners['paruru:authenticated']({detail: {context: {role: 'admin'}, studySapuriApi: api}});
  await open();
  assert.equal(calls, 1); assert.ok(ids.studySapuriContent.textContent.includes('単元'));
  docListeners['kaz-os:locked']();
  assert.equal(ids.studySapuriContent.children.length, 0, 'data cleared on lock');
  await open(); assert.equal(calls, 1, 'locked session cannot read');
  docListeners['paruru:authenticated']({detail: {context: {role: 'admin'}, studySapuriApi: async () => { throw Object.assign(new Error('x'), {code: 'FORBIDDEN'}); }}});
  await open();
  assert.equal(ids.studySapuriStatus.textContent, 'この記録を表示する権限がありません。');
});

test('client view gate: admin with Home only; guardian/self_record/locked are hidden', () => {
  const app = read('app.js');
  const c = {appAuthenticationState: 'active_member', activeMembershipContext: {role: 'admin', allowedViews: ['home']}}; vm.createContext(c);
  const start = app.indexOf('function isViewAllowed_(viewName)'), end = app.indexOf('\nfunction getViewNavigationItems_', start);
  vm.runInContext(app.slice(start, end), c);
  assert.equal(c.isViewAllowed_('study-sapuri'), true);
  for (const role of ['guardian', 'self_record', '']) { c.activeMembershipContext.role = role; assert.equal(c.isViewAllowed_('study-sapuri'), false, role); }
  c.activeMembershipContext.role = 'admin'; c.activeMembershipContext.allowedViews = ['inbox']; assert.equal(c.isViewAllowed_('study-sapuri'), false);
  c.activeMembershipContext.allowedViews = ['home']; c.appAuthenticationState = 'locked'; assert.equal(c.isViewAllowed_('study-sapuri'), false);
});

test('static wiring: menu, view, build, service worker and storage boundaries', () => {
  const index = read('index.html'), app = read('app.js'), sw = read('sw.js'), build = read('build.js'), nav = read('features/navigation/config.js'), css = read('features/study/view.css');
  const buildId = build.match(/BUILD_ID = "([^"]+)"/)[1];
  assert.match(nav, /id: "study-sapuri", label: "スタサプ学習"[^\n]*adminOnly: true, menu: true, section: "暮らし"/);
  assert.match(nav, /id: "study-sapuri"[^\n]+pinnable: true/);
  assert.doesNotMatch(nav.match(/existing: Object\.freeze\(\[[^\n]+/)[0], /"study-sapuri"/, 'not a default Home shortcut');
  assert.ok(index.includes('data-view="study-sapuri"') && index.includes(`./features/study/page.js?v=${buildId}`) && index.includes(`./features/study/view.css?v=${buildId}`));
  assert.ok(index.includes(`./app.js?v=${buildId}`) && sw.includes(`importScripts("./build.js?v=${buildId}")`));
  assert.ok(sw.includes('versioned("features/study/page.js")'));
  assert.doesNotMatch(sw, /studySapuriLearning|study-sapuri-learning/, 'no API data in Service Worker');
  assert.ok(app.includes('if (viewName === "study-sapuri") return activeMembershipContext?.role === "admin" && isViewAllowed_("home");'));
  assert.ok(app.includes('callHomeControlApi({ action: "studySapuriLearning.get" }'));
  assert.doesNotMatch(pageSource, /localStorage|sessionStorage|indexedDB|caches\.|innerHTML|insertAdjacentHTML|console\./);
  assert.doesNotMatch(css.replace(/@media\([^)]*\)/g, ''), /width:\s*\d{3,}px/, 'no fixed widths that force horizontal scroll at 390px');
  assert.match(css, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});
