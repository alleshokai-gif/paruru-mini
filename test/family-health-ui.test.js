'use strict';
// Synthetic values only.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const context = {}; context.globalThis = context;
vm.runInNewContext(read('features/family-health/page.js'), context);
const api = context.PALURUFamilyHealth, plain = value => JSON.parse(JSON.stringify(value));
const item = over => ({key: '架空値mg', name: '架空値', category: '血糖', unit: 'mg', lower: 10, upper: 20, qualitative: false, ...over});
const row = (date, text, value = Number.isFinite(Number(text)) ? Number(text) : null) => [0, date, text, value, -1];
const view = (i, rows, today = '2026-06-01') => plain(api.itemView(item(i), rows, today));

test('shared family name is dropped from buttons, never to empty', () => {
  assert.deepEqual(plain(api.shortNames(['架空太郎', '架空花'])), ['太郎', '花']);
  assert.deepEqual(plain(api.shortNames(['架空', '架空花'])), ['空', '空花']);
  assert.deepEqual(plain(api.shortNames(['架空花'])), ['架空花']);
});
test('months are grouped with distinct kinds and totals', () => {
  const months = plain(api.medsByMonth([['2026-03', 0, 'A', 100, '', null, 30], ['2026-03', 0, 'A', 50, '', null, null], ['2026-01', 0, 'B', null, '', null, null]]));
  assert.deepEqual(months.map(m => [m.month, m.kinds, m.cost, m.saving]), [['2026-03', 1, 150, 30], ['2026-01', 1, null, 0]], 'a month without any price is unknown, not 0');
});
test('latest value is judged inclusively; old results need no attention', () => {
  assert.equal(view({}, [row('2026-05-01', '20')]).latest.judged, 'in');
  assert.equal(view({}, [row('2026-05-01', '20.1')]).attention, true);
  assert.equal(view({}, [row('2026-05-01', '9')]).latest.judged, 'low');
  const old = view({}, [row('2020-05-01', '99')]);
  assert.deepEqual([old.old, old.attention], [true, false]);
  assert.equal(view({lower: null, upper: null}, [row('2026-05-01', '99')]).latest.judged, null);
});
test('blood pressure text becomes two series with their own upper limits', () => {
  const v = view({category: '血圧', lower: 85, upper: 130}, [row('2026-01-01', '120/80'), row('2026-02-01', '120/86')]);
  assert.deepEqual(v.series.map(s => s.points.map(p => p.value)), [[120, 120], [80, 86]]);
  assert.deepEqual(v.entries.map(e => e.judged), ['in', 'high']);
  assert.equal(v.range, '上 130まで・下 85まで');
});
test('a range in another unit is not used to call values abnormal', () => {
  const v = view({key: '架空数万/mm3', unit: '/mm3', lower: 1500, upper: 3500}, [row('2026-05-01', '20')]);
  assert.deepEqual([v.latest.judged, v.range, v.unit], [null, '', '万/mm3']);
  assert.match(v.note, /判定はしていません/);
});
test('ALP before the 2020 method change is not compared with the current range', () => {
  const v = view({key: 'ALPU/l'}, [row('2020-01-01', '200'), row('2026-01-01', '15')]);
  assert.deepEqual(v.entries.map(e => e.judged), [null, 'in']); assert.match(v.note, /方法が変わりました/);
});
test('groups keep unknown categories, and hide context rows', () => {
  const items = [item({key: '年齢', category: ''}), item({category: '新分類'}), item({category: '血糖'}), item({category: ''})];
  const labs = items.map((_, i) => [i, '2026-01-01', '15', 15, -1]);
  assert.deepEqual(plain(api.labGroups({items}, {labs}, '2026-06-01')).map(g => g.name), ['血糖', '新分類', 'その他']);
});
test('malformed payloads fail closed', () => {
  const good = {persons: [{name: 'x', meds: [['2026-01', -1, 'A', null, '', null, null]], labs: [[0, '2026-01-01', '1', 1, -1]]}], items: [item()], facilities: []};
  assert.equal(api.validate(good), good);
  for (const change of [d => { d.persons[0].labs[0][0] = 5; }, d => { d.persons[0].meds[0][0] = '1月'; }, d => { delete d.items; }]) {
    const bad = structuredClone(good); change(bad);
    assert.throws(() => api.validate(bad), {code: 'FAMILY_HEALTH_INVALID_RESPONSE'});
  }
});
test('page is wired as an ordinary family page and never persists or injects health data', () => {
  const app = read('app.js'), page = read('features/family-health/page.js'), sw = read('sw.js'), nav = read('features/navigation/config.js');
  assert.match(read('index.html'), /id="familyHealthView"[^>]+data-view="family-health"/);
  assert.match(nav, /id: "family-health"[^\n]+pinnable: true[^\n]+menu: true/); assert.doesNotMatch(nav, /id: "family-health"[^\n]+adminOnly/);
  assert.match(app, /familyHealthApi: callAuthenticatedFamilyHealth_/);
  assert.match(sw, /versioned\("features\/family-health\/page\.js"\)/);
  assert.doesNotMatch(page, /innerHTML|localStorage|sessionStorage|indexedDB|caches\.|console\./);
});
test('all family roles may open it; the request carries no person or sheet field', async () => {
  const app = read('app.js'), calls = [];
  const c = vm.createContext({AbortController, setTimeout, clearTimeout, appAuthenticationState: 'active_member', activeMembershipContext: {role: 'guardian', allowedViews: ['home']},
    createHomeControlError: code => Object.assign(new Error(code), {code}), callHomeControlApi: async p => { calls.push(p); return {}; }});
  vm.runInContext(app.slice(app.indexOf('function isViewAllowed_('), app.indexOf('\nfunction getViewNavigationItems_')) + app.slice(app.indexOf('async function callAuthenticatedFamilyHealth_'), app.indexOf('async function callAuthenticatedFamilySchedule_(')), c);
  for (const role of ['admin', 'guardian', 'self_record']) { c.activeMembershipContext.role = role; await c.callAuthenticatedFamilyHealth_(); }
  assert.deepEqual(plain(calls), Array(3).fill({action: 'familyHealth.get'}));
  c.activeMembershipContext.role = 'viewer';
  await assert.rejects(c.callAuthenticatedFamilyHealth_(), {code: 'FORBIDDEN'});
  c.appAuthenticationState = 'signed_out';
  await assert.rejects(c.callAuthenticatedFamilyHealth_(), {code: 'UNAUTHENTICATED'});
  assert.equal(calls.length, 3);
});
test('screen lifecycle: refresh keeps data, losing the role or signing out clears it, transport failure is not a login error', async () => {
  const listeners = {}, nodes = {};
  const element = () => ({children: [], dataset: {}, attributes: {}, style: {}, append(...n) { this.children.push(...n); }, replaceChildren(...n) { this.children = n; },
    setAttribute(k, v) { this.attributes[k] = v; }, addEventListener(n, f) { this['on' + n] = f; }, querySelector: () => null, textContent: ''});
  for (const id of ['Panel', 'Status', 'Content', 'Reload', 'Back']) nodes['familyHealth' + id] = element();
  const c = {document: {getElementById: id => nodes[id], createElement: element, createElementNS: element, addEventListener: (n, f) => { listeners[n] = f; }, dispatchEvent() {}}, CustomEvent: class {}};
  c.globalThis = c; vm.runInNewContext(read('features/family-health/page.js'), c);
  const data = {persons: [{name: '架空', meds: [['2026-01', -1, 'A', 1, '', null, null]], labs: []}], items: [], facilities: [], sourceUpdatedAt: '2026-01-01T00:00:00Z'};
  let respond = async () => data;
  const signIn = role => listeners['paruru:authenticated']({detail: {context: {role}, familyHealthApi: () => respond()}});
  const open = () => { let p; listeners['family-health:opened']({detail: {waitUntil: x => { p = x; }}}); return p; };
  const shown = () => nodes.familyHealthContent.children.length > 0;
  signIn('guardian'); await open(); assert(shown());
  signIn('guardian'); assert(shown(), 'token refresh keeps the screen');
  respond = async () => { throw Object.assign(new Error('x'), {code: 'HOME_CONTROL_UNAVAILABLE'}); };
  nodes.familyHealthReload.onclick(); await new Promise(r => setImmediate(r));
  assert(shown()); assert.match(nodes.familyHealthStatus.textContent, /通信できませんでした.*前に読み込んだ/);
  signIn('viewer'); assert(!shown(), 'role lost');
  respond = async () => data; signIn('admin'); await open(); assert(shown());
  listeners['kaz-os:locked'](); assert(!shown());
});
