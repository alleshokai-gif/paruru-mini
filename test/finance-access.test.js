'use strict';
// kaz-context#768. Synthetic members only; no finance value exists in PALURU.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createWorld } = require('./fixtures/member-access-world');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const VIEWS = ['dashboard', 'cashflow', 'pickup', 'utility', 'tuition', 'vendor_rank', 'spend_rank'].map(id => 'finance_' + id);
const ask = (w, uid, view) => w.call(uid, 'finance.access', { view });
const code = result => result.error?.code;
const grant = (w, member, revision, changes) => w.call('owner', 'members.access.save', { targetMemberUserId: member, revision, changes });

test('only the administrator sees finance pages until a page is granted', () => {
  const w = createWorld();
  for (const view of [...VIEWS, 'finance_public_burden']) {
    assert.deepEqual(ask(w, 'owner', view), { success: true, data: { allowed: true, view } });
    for (const uid of ['parent', 'learner', 'member', 'disabled', 'other', 'outsider']) assert.equal(code(ask(w, uid, view)), 'FORBIDDEN', uid + view);
  }
  const features = w.call('parent', 'auth.session.resolve').data.features;
  assert(Object.keys(features).filter(id => id.startsWith('finance-')).every(id => features[id] === false));
});

test('a grant opens exactly that page and revoking closes it on the next request', () => {
  const w = createWorld();
  assert.equal(grant(w, 'mother', 0, { 'finance-utility': true }).success, true);
  assert.equal(ask(w, 'parent', 'finance_utility').success, true);
  assert.deepEqual(VIEWS.filter(view => ask(w, 'parent', view).success), ['finance_utility']);
  assert.equal(code(ask(w, 'parent', 'finance_public_burden')), 'FORBIDDEN');
  assert.equal(grant(w, 'mother', 1, { 'finance-utility': false }).success, true);
  assert.equal(code(ask(w, 'parent', 'finance_utility')), 'FORBIDDEN');
});

test('the public burden page can never be granted and the youngest member stays blocked', () => {
  const w = createWorld();
  assert.equal(grant(w, 'mother', 0, { 'finance-public-burden': true }).success, false);
  const youngest = { memberUserId: 'youngest_daughter', role: '' };
  const item = w.context.describeMemberFeatures_(youngest, [{ featureId: 'finance-utility', access: 'allow' }]).find(f => f.id === 'finance-utility');
  assert.deepEqual([item.allowed, item.changeable], [false, false]);
});

test('a missing permission map is a denial, and unknown views or extra fields are refused', () => {
  const w = createWorld();
  assert.equal(w.context.isActorFeatureAllowed_({ role: 'guardian', memberUserId: 'mother' }, 'finance-utility'), false);
  assert.equal(w.context.isActorFeatureAllowed_(null, 'finance-utility'), false);
  for (const view of ['finance_other', 'home_board', '', undefined, 1]) assert.equal(code(ask(w, 'owner', view)), 'INVALID_INPUT');
  assert.equal(code(w.call('owner', 'finance.access', { view: VIEWS[0], role: 'admin' })), 'INVALID_INPUT');
});

test('expired sign-in, denial and a broken check are told apart', () => {
  const w = createWorld();
  const failing = [['AUTH_TOKEN_EXPIRED', 'UNAUTHENTICATED'], ['AUTH_VERIFIER_UNAVAILABLE', 'SERVICE_UNAVAILABLE'],
    ['AUTH_CONFIGURATION_ERROR', 'SERVICE_UNAVAILABLE'], ['AUTH_USER_DISABLED', 'FORBIDDEN']];
  for (const [thrown, expected] of failing) {
    w.context.fixtureThrow = () => { throw Object.assign(new Error(thrown), { code: thrown }); };
    vm.runInContext('verifyFirebaseIdToken_ = fixtureThrow', w.context);
    assert.equal(code(ask(w, 'owner', VIEWS[0])), expected);
  }
  const sheet = createWorld();
  grant(sheet, 'mother', 0, { 'finance-utility': true });
  sheet.control.failRead = true;
  assert.equal(code(ask(sheet, 'parent', 'finance_utility')), 'SERVICE_UNAVAILABLE');
});

// ---- PWA frame ----
function page() {
  const listeners = { doc: {}, root: {} };
  const node = () => ({ children: [], dataset: {}, attributes: {}, on: {}, value: '',
    setAttribute(k, v) { this.attributes[k] = v; }, replaceChildren(...n) { this.children = n; }, addEventListener(k, f) { this.on[k] = f; } });
  const parts = { select: node(), tabs: node(), stage: node(), back: node() };
  let isActive = true;
  const requests = [];
  const entries = [{ state: { kept: 1 }, hash: '' }];
  const location = { get hash() { return entries.at(-1).hash; } };
  const history = {
    get state() { return entries.at(-1).state; },
    pushState(state, _, hash) { entries.push({ state, hash }); },
    replaceState(state, _, hash) { entries[entries.length - 1] = { state, hash }; },
    back() { entries.pop(); listeners.root.popstate(); },
  };
  const document = {
    getElementById: () => ({ classList: { contains: () => isActive }, querySelector: s => parts[/finance-(\w+)/.exec(s)[1]] }),
    createElement: node, addEventListener: (k, f) => { listeners.doc[k] = f; },
    dispatchEvent: event => { requests.push(event.detail.viewName); },
  };
  const context = { document, location, history, Option: function (label, value) { return { label, value }; },
    CustomEvent: function (type, init) { return { type, ...init }; }, addEventListener: (k, f) => { listeners.root[k] = f; } };
  context.globalThis = context;
  vm.runInNewContext(read('features/finance/page.js'), context);
  const signIn = (member, financeSession = { idToken: async () => 'synthetic', denied() {} }) =>
    listeners.doc['paruru:authenticated']({ detail: { context: member, financeSession } });
  return { context, listeners, parts, requests, entries, signIn, setActive: value => { isActive = value; }, open: () => listeners.doc['finance:opened']() };
}
const admin = { role: 'admin', memberUserId: 'father', features: {} };

test('pages follow the recorded permissions and the admin-only page ignores features', () => {
  const { PALURUFinance } = page().context;
  assert.equal(PALURUFinance.pagesFor(admin).length, 8);
  const guardian = { role: 'guardian', features: { 'finance-utility': true, 'finance-public-burden': true } };
  assert.deepEqual([...PALURUFinance.pagesFor(guardian)].map(item => item.slug), ['utility']);
  assert.equal(PALURUFinance.pagesFor({ role: 'guardian' }).length, 0);
  assert.equal(PALURUFinance.pagesFor(null).length, 0);
});

test('page list matches the server registry', () => {
  const w = createWorld();
  const server = JSON.parse(vm.runInContext('JSON.stringify(Object.keys(MEMBER_FEATURES).filter(id => MEMBER_FEATURES[id].grantOnly))', w.context));
  assert.deepEqual([...page().context.PALURUFinance.PAGES].filter(item => !item.adminOnly).map(item => item.feature), server);
});

test('opening adds one history entry; page changes add none; back returns home', () => {
  const p = page();
  p.signIn(admin); p.open();
  assert.deepEqual([p.entries.length, p.entries[1].hash, p.entries[1].state.kept], [2, '#finance/dashboard', 1]);
  p.parts.select.value = 'utility'; p.parts.select.on.change();
  assert.deepEqual([p.entries.length, p.entries[1].hash], [2, '#finance/utility']);
  assert.equal(p.parts.stage.children[0].src, '../signage-assets/finance/utility/');
  p.parts.back.on.click();
  assert.deepEqual([p.entries.length, p.requests.join()], [1, 'home']);
});

test('a deep link opens its page, and one without permission falls back to an allowed page', () => {
  const p = page();
  p.entries[0].hash = '#finance/tuition';
  p.signIn(admin); p.open();
  assert.deepEqual([p.entries.length, p.parts.stage.children[0].src], [1, '../signage-assets/finance/tuition/']);
  p.parts.back.on.click();
  assert.deepEqual(p.requests, ['home']);
  const q = page();
  q.entries[0].hash = '#finance/public-burden';
  q.signIn({ role: 'guardian', features: { 'finance-utility': true } }); q.open();
  assert.deepEqual([q.entries[0].hash, q.parts.stage.children[0].src], ['#finance/utility', '../signage-assets/finance/utility/']);
});

test('sign-out removes the frame and stops lending the session', async () => {
  const p = page();
  p.signIn(admin); p.open();
  assert.equal(await p.context.PALURU_FINANCE_HOST.idToken(), 'synthetic');
  p.listeners.doc['kaz-os:locked']();
  assert.equal(p.parts.stage.children.length, 0);
  assert.equal(await p.context.PALURU_FINANCE_HOST.idToken(), null);
  const hidden = page();
  hidden.signIn(admin); hidden.setActive(false);
  assert.equal(await hidden.context.PALURU_FINANCE_HOST.idToken(), null);
});
