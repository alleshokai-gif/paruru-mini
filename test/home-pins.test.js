'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { setTimeout: wait } = require('node:timers/promises');
const { createStore } = require('../features/navigation/home-pins');

const defaults = { existing: ['family-schedules', 'shopping', 'bus'], new: ['family-schedules', 'bus'] };
const firstRevision = '2026-12-26T03:00:00.000Z';
const snapshot = (pins, revision = firstRevision, profile = 'existing') => ({ pins, revision, profile });

test('youngest member defaults apply only when the member has no saved pins', () => {
  const learnerDefaults = ['study-reward', 'family-schedules', 'shopping', 'bus', 'popio'];
  const store = createStore({ defaults: { ...defaults, youngest_daughter: learnerDefaults }, changed() {} });
  const memberUserId = 'youngest_daughter';
  store.setSession({ memberUserId });
  assert.deepEqual(store.state().pins, learnerDefaults);
  store.setSession({ memberUserId, homePins: snapshot(null, '', 'new') });
  assert.deepEqual(store.state().pins, learnerDefaults);
  store.setSession({ memberUserId, homePins: snapshot([]) });
  assert.deepEqual(store.state().pins, []);
  store.setSession({ memberUserId: 'fixture_other_member', homePins: snapshot(null, '', 'new') });
  assert.deepEqual(store.state().pins, defaults.new);
});

function server() {
  const tabs = {
    Home_Members: [
      ['homeId', 'memberUserId', 'displayName', 'role', 'status', 'createdAt', 'updatedAt'],
      ['h1', 'father', '父', 'admin', 'active', '', ''],
      ['h1', 'eldest_son', '長男', '', 'active', '', ''],
    ],
    Home_Identities: [
      ['homeId', 'memberUserId', 'provider', 'providerSubject', 'status', 'createdAt', 'updatedAt'],
      ['h1', 'father', 'firebase:test', 'a', 'active', '2026-12-26 17:59:59', ''],
      ['h1', 'eldest_son', 'firebase:test', 'b', 'active', '2026-12-26 18:00:00', ''],
    ],
  };
  let writes = 0;
  let locked = false;
  const control = { onLock: null };
  const spreadsheet = {
    insertSheet(name) {
      assert(locked);
      tabs[name] = [];
      return this.getSheetByName(name);
    },
    getSheetByName(name) {
      const rows = tabs[name];
      if (!rows) return null;
      return {
        getDataRange: () => ({ getValues: () => rows.map(row => row.slice()) }),
        getRange(row, column, height, width) {
          return {
            getValues: () => rows.slice(row - 1, row - 1 + height).map(cells => cells.slice(column - 1, column - 1 + width)),
            getFormulas: () => [Array(width).fill('')],
            setValues: values => {
              assert(locked);
              writes++;
              values.forEach((cells, offset) => {
                const index = row - 1 + offset;
                rows[index] ||= [];
                rows[index].splice(column - 1, cells.length, ...cells);
              });
            },
          };
        },
        appendRow(row) { assert(locked); writes++; rows.push(row.slice()); },
        getLastRow: () => rows.length,
        getLastColumn: () => rows[0]?.length || 0,
        getMaxRows: () => 1000,
        setFrozenRows() {},
      };
    },
  };
  class FixedDate extends Date { static now() { return Date.parse(firstRevision); } }
  const context = vm.createContext({
    Date: FixedDate,
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, flush() { assert(locked); } },
    LockService: { getScriptLock: () => ({ waitLock() { assert(!locked); locked = true; control.onLock?.(); }, releaseLock() { assert(locked); locked = false; } }) },
    Utilities: {
      computeDigest: (_, value) => [...crypto.createHash('sha256').update(value).digest()],
      formatDate: () => '2026-12-26T12:00:00+09:00', DigestAlgorithm: {}, Charset: {},
    },
  });
  for (const name of ['Code', 'HomeMembershipService', 'HomeMemberPolicy', 'HomeIdentityService', 'FeatureAccessService', 'AuthenticatedActorService', 'PaluruUserAccountService', 'HomePinsService']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../gas', `${name}.js`), 'utf8'), context, { filename: name });
  }
  vm.runInContext(`
    json_ = value => value;
    function verifyFirebaseIdToken_(subject) {
      if (!['a', 'b'].includes(subject)) throw Object.assign(new Error('AUTH_TOKEN_INVALID'), {code: 'AUTH_TOKEN_INVALID'});
      return {provider:'firebase:test', providerSubject:subject, authTime:1};
    }
    function firebaseAuthError_(code) { return Object.assign(new Error(code), {code:code}); }
  `, context);
  function call(member, action, payload) {
    const body = { action, auth: { provider: 'firebase', idToken: member }, ...payload };
    return JSON.parse(JSON.stringify(context.doPost({ postData: { contents: JSON.stringify(body) } })));
  }
  return {
    tabs, spreadsheet, control,
    writes: () => writes,
    resolve: member => call(member, 'auth.session.resolve'),
    save: (member, pins, revision = '', extra) => call(member, 'home.pins.save', { pins, revision, ...extra }),
    access: (revision, changes) => call('a', 'members.access.save', { targetMemberUserId: 'eldest_son', revision, changes }),
  };
}

test('GAS session profiles use the identity cutoff and read without creating a tab', () => {
  const backend = server();
  assert.deepEqual(backend.resolve('a').data.homePins, snapshot(null, '', 'existing'));
  assert.deepEqual(backend.resolve('b').data.homePins, snapshot(null, '', 'new'));
  backend.tabs.Home_Identities[1][5] = 'malformed';
  assert.equal(backend.resolve('a').data.homePins.profile, 'existing');
  backend.tabs.Home_Identities[1][5] = new Date('2026-12-26T09:00:00Z');
  assert.equal(backend.resolve('a').data.homePins.profile, 'new');
  assert.equal(backend.tabs.Member_Home_Pins, undefined);
});

test('GAS isolates members, rejects extra targets, and uses the authenticated POST route', () => {
  const backend = server();
  assert.equal(backend.save('a', ['bus'], '', { memberUserId: 'eldest_son' }).error.code, 'INVALID_HOME_PINS');
  assert.equal(backend.save('a', ['bus'], '', { homeId: 'h2' }).error.code, 'INVALID_HOME_PINS');
  assert.equal(backend.save('invalid', ['bus']).success, false);
  assert.equal(backend.tabs.Member_Home_Pins, undefined);
  assert.deepEqual(backend.save('a', ['bus']).data, snapshot(['bus']));
  assert.deepEqual(backend.resolve('b').data.homePins, snapshot(null, '', 'new'));
  assert.deepEqual(backend.save('b', ['nurse']).data, snapshot(['nurse'], firstRevision, 'new'));
  assert.deepEqual(backend.resolve('a').data.homePins, snapshot(['bus']));
  assert.equal(backend.tabs.Member_Home_Pins.length, 3);
  backend.tabs.Home_Identities[2][1] = 'father';
  backend.tabs.Home_Identities[2][0] = 'h2';
  backend.tabs.Home_Members.push(['h2', 'father', '父', 'admin', 'active', '', '']);
  assert.deepEqual(backend.resolve('b').data.homePins, snapshot(null, '', 'new'));
  assert.deepEqual(backend.save('b', ['infection']).data.pins, ['infection']);
  assert.deepEqual(backend.resolve('a').data.homePins.pins, ['bus']);
});

test('GAS conflicts return the current pins, and same-content saves do not change the row', () => {
  const backend = server();
  backend.save('a', ['bus']);
  const firstWrites = backend.writes();
  assert.deepEqual(backend.save('a', ['bus'], firstRevision).data, snapshot(['bus']));
  assert.equal(backend.writes(), firstWrites);
  const saved = backend.save('a', ['shopping', 'bus'], firstRevision).data;
  assert(saved.revision > firstRevision);
  const conflict = backend.save('a', ['settings'], firstRevision);
  assert.equal(conflict.error.code, 'PINS_CONFLICT');
  assert.deepEqual(conflict.data, saved);
  assert.equal(backend.writes(), firstWrites + 1);
  assert.deepEqual(backend.save('a', [], saved.revision).data.pins, []);
});

test('GAS validates input and applies the feature gate only to new pins, with independent access and pin writes', () => {
  const backend = server();
  for (const pins of [['bus', 'bus'], ['Bus'], ['x'.repeat(41)], Array.from({length: 25}, (_, i) => `pin-${i}`), null]) {
    assert.equal(backend.save('a', pins).error.code, 'INVALID_HOME_PINS');
  }
  assert.equal(backend.save('b', ['shopping']).error.code, 'FORBIDDEN');
  assert.equal(backend.access(0, { shopping: true, 'family-schedules': true, 'match-videos': true }).success, true);
  const existing = backend.save('b', ['family-schedules', 'shopping', 'match-videos', 'future-item']).data;
  assert.deepEqual(existing.pins, ['family-schedules', 'shopping', 'match-videos', 'future-item']);
  assert.equal(backend.access(3, { shopping: false, nurse: false }).success, true);
  const denied = backend.resolve('b').data;
  assert.equal(denied.features.shopping, false);
  assert.deepEqual(denied.homePins, existing);
  assert.equal(backend.save('b', [...existing.pins, 'nurse'], existing.revision).error.code, 'FORBIDDEN');
  const updated = backend.save('b', [...existing.pins, 'bus'], existing.revision).data;
  assert.deepEqual(updated.pins, [...existing.pins, 'bus']);
  assert.deepEqual(backend.resolve('b').data.features, denied.features);
  assert.equal(backend.access(5, { shopping: true }).success, true);
  assert.equal(backend.resolve('b').data.features.shopping, true);
  assert.deepEqual(backend.resolve('b').data.homePins, updated);
});

test('GAS rechecks access when a deny lands between actor resolution and the pin lock', () => {
  const backend = server();
  assert.equal(backend.access(0, { shopping: true }).success, true);
  backend.control.onLock = () => {
    backend.tabs.Member_Feature_Access.push(['fixture-time', 'h1', 'eldest_son', 'shopping', 'deny', 'father']);
  };
  assert.equal(backend.save('b', ['shopping']).error.code, 'FORBIDDEN');
  assert.equal(backend.tabs.Member_Home_Pins, undefined);
});

test('GAS updates by header name and returns disabled editing when the tab cannot be read', () => {
  const backend = server();
  backend.tabs.Member_Home_Pins = [
    ['pins', 'memberUserId', 'extra', 'homeId', 'updatedAt'],
    ['["shopping"]', 'father', 'preserve', 'h1', firstRevision],
  ];
  const updated = backend.save('a', ['bus'], firstRevision).data;
  assert.deepEqual(backend.tabs.Member_Home_Pins[1], ['["bus"]', 'father', 'preserve', 'h1', updated.revision]);
  backend.tabs.Member_Home_Pins[1][0] = 'not JSON';
  let login = backend.resolve('a');
  assert.equal(login.success, true);
  assert.deepEqual(login.data.homePins, { ...snapshot(null, ''), available: false });
  assert.equal(backend.save('a', ['bus'], firstRevision).error.code, 'PINS_UNAVAILABLE');
  backend.tabs.Member_Home_Pins[0][0] = 'bad header';
  assert.equal(backend.resolve('a').data.homePins.available, false);
  const getSheet = backend.spreadsheet.getSheetByName;
  backend.spreadsheet.getSheetByName = function(name) {
    if (name === 'Member_Home_Pins') throw new Error('unreadable');
    return getSheet.call(this, name);
  };
  login = backend.resolve('b');
  assert.equal(login.success, true);
  assert.equal(login.data.homePins.available, false);
});

test('Firebase auth clones the optional pins and keeps login active on a malformed snapshot', async () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../features/auth/firebase-auth.js'), 'utf8'), context);
  let resolveTokenChange;
  let pins = snapshot(['bus']);
  const auth = context.PALURUFirebaseAuth.create({
    firebase: {
      initializeApp() {}, initializeAuth() {},
      onIdTokenChanged(_, callback) { resolveTokenChange = callback; },
      getIdToken: async () => 'synthetic',
    },
    gis: { initialize() {} },
    firebaseConfig: { apiKey: 'stub', authDomain: 'stub', projectId: 'stub', appId: 'stub' },
    googleClientId: 'stub',
    resolveActor: async () => ({ memberUserId: 'father', displayName: '父', features: { bus: true }, homePins: pins }),
    registerUser() {},
  });
  await auth.initialize();
  resolveTokenChange({ uid: 'synthetic' });
  const first = await auth.retryResolve();
  assert.deepEqual(Array.from(first.homePins.pins), ['bus']);
  first.homePins.pins.push('inbox');
  assert.deepEqual(Array.from(auth.getSafeState().actor.homePins.pins), ['bus']);
  pins = snapshot(['nurse']);
  const refreshed = await auth.refreshActor();
  assert.deepEqual(Array.from(refreshed.homePins.pins), ['nurse']);
  assert.equal(refreshed.features.bus, true);
  pins = { pins: ['bus', 'bus'], revision: firstRevision, profile: 'new' };
  const malformed = await auth.retryResolve();
  assert.equal(malformed.memberUserId, 'father');
  assert.deepEqual(JSON.parse(JSON.stringify(malformed.homePins)), { ...snapshot(null, '', 'new'), available: false });
  pins = undefined;
  assert.equal((await auth.retryResolve()).homePins, undefined);
});

test('PWA defaults support old servers and account switch cancels pending or in-flight writes', async () => {
  const calls = [];
  let finish;
  const store = createStore({ defaults, changed() {}, delay: 5, save(payload, signal) {
    calls.push({ payload, signal });
    return new Promise(resolve => { finish = resolve; });
  } });
  store.setSession({ memberUserId: 'a' });
  assert.deepEqual(store.state().pins, defaults.existing);
  assert.equal(store.state().editable, false);
  store.setSession({ memberUserId: 'b', homePins: snapshot(null, '', 'new') });
  assert.deepEqual(store.state().pins, defaults.new);
  store.update(() => [], () => true);
  store.setSession(null);
  await wait(15);
  assert.equal(calls.length, 0);
  store.setSession({ memberUserId: 'b', homePins: snapshot([], firstRevision, 'new') });
  store.update(() => ['bus'], () => true);
  await wait(15);
  assert.equal(calls.length, 1);
  store.setSession({ memberUserId: 'a', homePins: snapshot(['settings']) });
  assert.equal(calls[0].signal.aborted, true);
  finish({ success: true, data: snapshot(['bus']) });
  await wait(0);
  assert.deepEqual(store.state().pins, ['settings']);
  assert.equal(store.state().status, '');
});

test('PWA debounces quick changes, preserves unknown IDs, and rolls back on failure', async () => {
  const calls = [];
  let fail = false;
  const nextRevision = '2026-12-26T03:00:00.001Z';
  const store = createStore({ defaults, changed() {}, delay: 5, async save(payload) {
    calls.push(payload);
    if (fail) throw new Error('transport');
    return { success: true, data: snapshot(payload.pins, nextRevision) };
  } });
  store.setSession({ memberUserId: 'a', homePins: snapshot(['future-item', 'bus']) });
  const visible = id => id !== 'future-item';
  store.update(pins => [...pins, 'shopping'], visible);
  store.update(pins => [...pins, 'infection'], visible);
  assert.deepEqual(store.state().pins, ['future-item', 'bus', 'shopping', 'infection']);
  await wait(15);
  assert.deepEqual(calls, [{ pins: ['future-item', 'bus', 'shopping', 'infection'], revision: firstRevision }]);
  assert.equal(store.state().status, '保存しました');
  fail = true;
  store.update(pins => pins.filter(id => id !== 'bus'), visible);
  await wait(15);
  assert.equal(calls[1].revision, nextRevision);
  assert.deepEqual(store.state().pins, calls[0].pins);
  assert.match(store.state().status, /元に戻しました/);
});

test('PWA serializes in-flight edits, skips refresh while pending, and adopts the conflict snapshot', async () => {
  const calls = [];
  const nextRevision = '2026-12-26T03:00:00.001Z';
  const newer = '2026-12-26T03:00:00.002Z';
  const store = createStore({ defaults, changed() {}, delay: 5, save(payload) {
    return new Promise(resolve => { calls.push({ payload, resolve }); });
  } });
  store.setSession({ memberUserId: 'a', homePins: snapshot(['bus']) });
  store.update(pins => [...pins, 'shopping'], () => true);
  await wait(15);
  store.update(pins => pins.toReversed(), () => true);
  store.refresh({ memberUserId: 'a', homePins: snapshot(['inbox'], newer) });
  await wait(15);
  assert.equal(calls.length, 1);
  assert.deepEqual(store.state().pins, ['shopping', 'bus']);
  calls[0].resolve({ success: true, data: snapshot(calls[0].payload.pins, nextRevision) });
  await wait(0);
  assert.deepEqual(calls[1].payload, { pins: ['shopping', 'bus'], revision: nextRevision });
  calls[1].resolve({ success: false, error: { code: 'PINS_CONFLICT' }, data: snapshot([], newer) });
  await wait(0);
  assert.deepEqual(store.state().pins, []);
  assert.match(store.state().status, /別の端末/);
  store.refresh({ memberUserId: 'a', homePins: snapshot(['bus'], firstRevision) });
  store.refresh({ memberUserId: 'a', homePins: snapshot(['settings'], newer) });
  assert.deepEqual(store.state().pins, []);
  store.refresh({ memberUserId: 'a', homePins: snapshot(['shopping'], '2026-12-26T03:00:00.003Z') });
  assert.deepEqual(store.state().pins, ['shopping']);
});

test('feature reload flushes the debounce immediately and waits for a second edit queued during a save', async () => {
  const calls = [];
  const store = createStore({ defaults, changed() {}, save(payload) {
    return new Promise(resolve => calls.push({ payload, resolve }));
  } });
  store.setSession({ memberUserId: 'a', homePins: snapshot(['bus']) });
  store.update(pins => [...pins, 'shopping'], () => true);
  const pending = store.flushBeforeReload();
  await Promise.resolve();
  assert.deepEqual(calls.map(call => call.payload.pins), [['bus', 'shopping']]);
  calls[0].resolve({ success: true, data: snapshot(['bus', 'shopping'], '2026-12-26T03:00:00.001Z') });
  assert.equal(await pending, '');

  const active = createStore({ defaults, changed() {}, delay: 0, save(payload) {
    return new Promise(resolve => calls.push({ payload, resolve }));
  } });
  active.setSession({ memberUserId: 'a', homePins: snapshot(['bus']) });
  active.update(pins => [...pins, 'shopping'], () => true);
  await wait(10);
  active.update(pins => [...pins, 'inbox'], () => true);
  let finished = false;
  const draining = active.flushBeforeReload().then(result => { finished = true; return result; });
  calls[1].resolve({ success: true, data: snapshot(['bus', 'shopping'], '2026-12-26T03:00:00.001Z') });
  await wait(0);
  assert.equal(finished, false);
  assert.deepEqual(calls[2].payload, { pins: ['bus', 'shopping', 'inbox'], revision: '2026-12-26T03:00:00.001Z' });
  calls[2].resolve({ success: true, data: snapshot(calls[2].payload.pins, '2026-12-26T03:00:00.002Z') });
  assert.equal(await draining, '');
});

test('feature reload returns a notice for an unconfirmed or rejected pin save', async () => {
  let signal;
  const store = createStore({ defaults, changed() {}, save(_, requestSignal) {
    signal = requestSignal;
    return new Promise(() => {});
  } });
  store.setSession({ memberUserId: 'a', homePins: snapshot(['bus']) });
  store.update(pins => [...pins, 'shopping'], () => true);
  assert.match(await store.flushBeforeReload(20), /確認できません/);
  assert.equal(signal.aborted, true);

  const rejected = createStore({ defaults, changed() {}, save: async () => ({ success: false, error: { code: 'FORBIDDEN' } }) });
  rejected.setSession({ memberUserId: 'a', homePins: snapshot(['bus']) });
  rejected.update(pins => [...pins, 'shopping'], () => true);
  assert.match(await rejected.flushBeforeReload(), /元に戻しました/);
  assert.deepEqual(rejected.state().pins, ['bus']);
});
