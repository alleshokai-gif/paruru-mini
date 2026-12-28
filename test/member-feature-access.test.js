'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { ACCESS_TAB, ACCESS_HEADERS, HOME, createWorld } = require('./fixtures/member-access-world');
const { createMembershipRefresh } = require('../features/member-access/session');

const feature = (member, id) => member.features.find(item => item.id === id);
const errorCode = result => result.error?.code;
const save = (w, targetMemberUserId, revision, changes, uid = 'owner') =>
  w.call(uid, 'members.access.save', { targetMemberUserId, revision, changes });
const VIDEO_ID = 'hv_' + '1'.repeat(32);
const REQUEST_ID = '11111111-1111-4111-8111-111111111111';

test('missing tab preserves every role baseline and list creation is lazy', () => {
  const w = createWorld();
  for (const uid of ['owner', 'parent', 'learner', 'member']) {
    const before = w.actor(uid);
    assert.deepEqual(before.capabilities, [...w.context.getEffectiveMemberCapabilities_(before.memberUserId, before.role)]);
    assert.deepEqual(before.allowedViews, [...w.context.getEffectiveMemberAllowedViews_(before.memberUserId, before.role)]);
    assert.deepEqual(w.call(uid, 'auth.session.resolve').data.features, before.featureAccess);
    assert.equal(before.featureAccess['daily-study'], ['owner', 'learner'].includes(uid));
    assert.equal(before.featureAccess.shopping, uid !== 'member');
    assert.equal(before.featureAccess.nurse, true);
  }
  const list = w.call('owner', 'members.access.list').data.members;
  assert.deepEqual(list.map(member => member.memberUserId), ['father', 'mother', 'second_son', 'eldest_son']);
  assert.equal(list[0].locked, true);
  assert(list.every(member => member.revision === 0 && member.features.length === 13));
  for (const member of [list[0], list[2]]) assert.equal(feature(member, 'daily-study').label, '今日の学習');
  assert.equal(feature(list[3], 'family-health').changeable, false);
  assert.equal(feature(list[3], 'family-works').changeable, false);
  assert.equal(feature(list[3], 'match-videos').changeable, true);
  assert.equal(save(w, 'second_son', 0, { nurse: true }).success, true);
  assert.equal(w.tabs[ACCESS_TAB], undefined);
});

test('mixed saves preserve feature kinds for the access page and keep admin links locked with their reason', () => {
  const w = createWorld();
  const admin = w.call('owner', 'members.access.list').data.members.find(member => member.memberUserId === 'father');
  const linkIds = ['bus', 'infection', 'ecocute', 'cashflow'];
  assert.deepEqual(admin.features.filter(item => item.kind === 'entry').map(item => item.id), linkIds);
  for (const id of linkIds) {
    const { allowed, changeable, reason } = feature(admin, id);
    assert.deepEqual({ allowed, changeable, reason }, { allowed: true, changeable: false, reason: '管理者は変更できません。' });
  }

  const saved = save(w, 'eldest_son', 0, { 'family-documents': false, cashflow: false });
  assert.equal(saved.success, true);
  assert.equal(feature(saved.data, 'family-documents').kind, 'enforced');
  assert.equal(feature(saved.data, 'cashflow').kind, 'entry');
  assert.equal(feature(saved.data, 'family-documents').allowed, false);
  assert.equal(feature(saved.data, 'cashflow').allowed, false);
});

test('cashflow is ineligible for the youngest member even with a persisted allow row', () => {
  const w = createWorld();
  const member = { homeId: HOME, memberUserId: 'youngest_daughter', role: 'self_record' };
  w.tabs[ACCESS_TAB] = [ACCESS_HEADERS.slice(), ['2026-12-28T00:00:00Z', HOME, member.memberUserId, 'cashflow', 'allow', 'father']];
  const access = w.context.resolveMemberFeatureAccess_(member);
  assert.equal(access.cashflow, false);
  for (const id of ['shopping', 'family-schedules', 'match-videos', 'family-health', 'family-works', 'popio', 'nurse', 'family-documents', 'bus', 'infection']) {
    assert.equal(access[id], true, id);
  }
  const item = w.context.describeMemberFeatures_(member, [{ featureId: 'cashflow', access: 'allow' }]).find(entry => entry.id === 'cashflow');
  assert.deepEqual(JSON.parse(JSON.stringify(item)), {
    id: 'cashflow', label: 'キャッシュフロー', kind: 'entry', base: false, allowed: false, changeable: false, reason: 'この方は利用対象外です。',
  });
  assert.equal(w.context.isActorFeatureAllowed_({ ...member, featureAccess: { cashflow: true } }, 'cashflow'), false);
  assert.equal(w.actor('parent').featureAccess.cashflow, true);
});

test('server routes deny all Mini feature reads and writes immediately, while other users are unaffected', () => {
  const w = createWorld();
  const denied = { 'match-videos': false, 'family-health': false, 'family-works': false, nurse: false, popio: false, 'family-documents': false,
    shopping: false, 'family-schedules': false, 'daily-study': false, bus: false, infection: false, ecocute: false, cashflow: false };
  const result = save(w, 'second_son', 0, denied);
  assert.equal(result.success, true);
  assert.equal(result.data.revision, 13);
  assert.deepEqual(w.tabs[ACCESS_TAB][0], ACCESS_HEADERS);
  assert.equal(w.control.writes, 1);
  assert(w.tabs[ACCESS_TAB].slice(1).every(row => row[1] === HOME && row[2] === 'second_son' && row[5] === 'father'));
  const routes = [
    ['listHandballMatchVideos'], ['getHandballMatchVideoLink', {id: VIDEO_ID}], ['getHandballMatchVideoThumbnail', {id: VIDEO_ID}],
    ['familyHealth.get'], ['familyWorks.list'], ['familyWorks.get', { workId: 'w-20260101-abcd' }], ['nurseOkanComment', { clientRequestId: REQUEST_ID }],
    ['health.context.get'], ['health.daily.recordSlot'],
    ['pet.health.getDashboard'], ['pet.health.record'], ['familyInbox.listSubjects'], ['familyInbox.submit'],
  ];
  for (const [action, body] of routes) assert.equal(errorCode(w.call('learner', action, body)), 'FORBIDDEN', action);
  assert.equal(w.control.privateReads, 0);
  const after = w.actor('learner');
  assert(Object.values(after.featureAccess).every(allowed => !allowed));
  assert.deepEqual(after.allowedViews, ['home', 'inbox']);
  assert(after.capabilities.includes('memo.self.read'));
  assert.equal(w.context.hasRoleCapability_(after, 'health.self.read'), false);
  assert.equal(w.context.hasRoleCapability_(after, 'family.inbox.submit'), false);
  assert.equal(w.context.isActorFeatureAllowed_(after, 'unknown-feature'), true);
  assert(Object.values(w.actor('owner').featureAccess).every(Boolean));
  assert.equal(w.actor('parent').featureAccess.nurse, true);
  assert.equal(w.actor('other').featureAccess.nurse, true);
  assert.equal(w.context.resolveHomeAgentReadActor_({ auth: w.auth('learner') }).featureAccess.nurse, false);
  assert.equal(w.context.resolveHomeAgentControlActor_({ auth: w.auth('owner') }).featureAccess.nurse, true);

  assert.equal(save(w, 'second_son', 13, { 'match-videos': true, 'family-documents': true }).success, true);
  assert.equal(w.call('learner', 'listHandballMatchVideos', undefined, 2).success, true);
  assert.equal(w.call('learner', 'familyInbox.listSubjects').success, true);
  assert.equal(w.actor('learner', 2).featureAccess['match-videos'], true);
  assert.equal(w.call('learner', 'auth.session.resolve', undefined, 2).data.features['match-videos'], true);
});

test('only a fresh admin can edit active members of their own home', () => {
  const w = createWorld();
  assert.equal(errorCode(w.call('parent', 'members.access.list')), 'FORBIDDEN');
  assert.equal(errorCode(save(w, 'second_son', 0, { nurse: false }, 'learner')), 'FORBIDDEN');
  assert.equal(errorCode(save(w, 'father', 0, { nurse: false })), 'ADMIN_LOCKED');
  for (const target of ['eldest_daughter', 'youngest_daughter']) {
    assert.equal(errorCode(save(w, target, 0, { nurse: false })), 'INVALID_INPUT');
  }
  for (const changes of [{ role: true }, { settings: true }, { 'home.control': true }, { 'family-health': true }, { 'family-works': true }, { nurse: 'deny' }, JSON.parse('{"__proto__":true}')]) {
    assert.equal(errorCode(save(w, 'eldest_son', 0, changes)), 'INVALID_INPUT');
  }
  assert.equal(errorCode(w.call('owner', 'members.access.list', { homeId: 'fixture-other' })), 'INVALID_INPUT');
  assert.equal(errorCode(w.call('learner', 'members.access.save', { role: 'admin' })), 'INVALID_INPUT');
  assert.equal(w.control.writes, 0);
  w.tabs.Home_Members[1][2] = 'guardian';
  assert.equal(errorCode(save(w, 'second_son', 0, { nurse: false })), 'FORBIDDEN');
});

test('role-less grants are scoped and leave health and study off by default', () => {
  const w = createWorld();
  assert.equal(errorCode(w.call('member', 'listHandballMatchVideos')), 'FORBIDDEN');
  const granted = save(w, 'eldest_son', 0, { shopping: true, 'family-schedules': true, 'match-videos': true });
  assert.equal(granted.success, true);
  const actor = w.actor('member');
  assert.equal(actor.role, '');
  assert.deepEqual(actor.allowedViews, ['home', 'inbox', 'nurse-okan', 'popio-health', 'bus', 'shopping', 'family-schedules', 'match-videos']);
  assert(!actor.capabilities.includes('home.control'));
  assert.equal(w.call('member', 'listHandballMatchVideos').success, true);
  assert.equal(errorCode(w.call('member', 'familyHealth.get')), 'FORBIDDEN');
  assert.equal(errorCode(w.call('member', 'familyWorks.list')), 'FORBIDDEN');
  assert.equal(actor.featureAccess['daily-study'], false);
});

test('study viewer grants are off by default and scoped to a non-learner across member roles', () => {
  for (const role of ['', 'self_record', 'guardian']) {
    const w = createWorld();
    const id = 'daily-study', memberId = 'eldest_son';
    w.tabs.Home_Members.find(row => row[4] === memberId)[2] = role;
    const before = w.actor('member');
    const beforeOther = w.actor('parent');
    const listed = w.call('owner', 'members.access.list').data.members.find(member => member.memberUserId === memberId);
    assert.deepEqual(feature(listed, id), {
      id, label: '今日の学習（見るだけ）', kind: 'enforced', allowed: false, base: false, changeable: true, reason: '',
    });
    assert.equal(errorCode(save(w, memberId, 0, { [id]: true }, 'parent')), 'FORBIDDEN');
    assert.equal(errorCode(w.call('member', 'home.pins.save', { pins: [id], revision: '' })), 'FORBIDDEN');
    const granted = save(w, memberId, 0, { [id]: true });
    assert.equal(granted.success, true);
    assert.equal(feature(granted.data, id).allowed, true);
    const after = w.actor('member');
    assert.deepEqual(after, { ...before, featureAccess: { ...before.featureAccess, [id]: true } });
    assert.equal(w.call('member', 'auth.session.resolve').data.features[id], true);
    assert.deepEqual(w.actor('parent'), beforeOther);
    const pinned = w.call('member', 'home.pins.save', { pins: [id], revision: '' });
    assert.equal(pinned.success, true);
    assert.deepEqual(pinned.data.pins, [id]);
    const revoked = save(w, memberId, 1, { [id]: false });
    assert.equal(revoked.success, true);
    assert.equal(feature(revoked.data, id).allowed, false);
    assert.deepEqual(w.actor('member'), before);
    assert.equal(w.call('member', 'auth.session.resolve').data.features[id], false);
  }
});

test('a role-less learner is ineligible even if a study allow exists in the ledger', () => {
  const w = createWorld();
  w.tabs.Home_Members.find(row => row[3] === HOME && row[4] === 'second_son')[2] = '';
  w.tabs[ACCESS_TAB] = [ACCESS_HEADERS.slice(), ['', HOME, 'second_son', 'daily-study', 'allow', 'father']];
  const learner = w.call('owner', 'members.access.list').data.members.find(member => member.memberUserId === 'second_son');
  assert.equal(feature(learner, 'daily-study').label, '今日の学習');
  assert.equal(feature(learner, 'daily-study').changeable, false);
  assert.equal(w.actor('learner').featureAccess['daily-study'], false);
  assert.equal(errorCode(save(w, 'second_son', 1, { 'daily-study': true })), 'INVALID_INPUT');
});

test('revision conflict, exact replay, first-write failure, and multi-row failure preserve the ledger', () => {
  const w = createWorld();
  const changes = { nurse: false, popio: false };
  w.control.failWrite = true;
  assert.equal(errorCode(save(w, 'second_son', 0, changes)), 'ACCESS_UNAVAILABLE');
  assert.equal(w.tabs[ACCESS_TAB], undefined);
  w.control.failWrite = false;
  const saved = save(w, 'second_son', 0, changes);
  assert.equal(saved.success, true);
  assert.deepEqual(save(w, 'second_son', 0, { popio: false, nurse: false }), saved);
  assert.equal(errorCode(save(w, 'second_son', 0, { popio: false })), 'ACCESS_CONFLICT');
  assert.equal(errorCode(save(w, 'second_son', 0, { shopping: false })), 'ACCESS_CONFLICT');
  assert.equal(w.control.writes, 2);
  const previous = w.tabs[ACCESS_TAB].map(row => row.slice());
  w.control.failWrite = true;
  assert.equal(errorCode(save(w, 'second_son', 2, { nurse: true, popio: true })), 'ACCESS_UNAVAILABLE');
  assert.deepEqual(w.tabs[ACCESS_TAB], previous);
  assert.equal(w.control.locked, false);
});

test('cache requires the complete feature map and expires after eight seconds; fresh requests always see denies', () => {
  const w = createWorld();
  const body = { auth: w.auth('learner') };
  const read = () => w.context.resolveFirebaseAuthenticatedActorForRead_(body, { cache: w.cache, nowSeconds: () => w.control.clock });
  assert.equal(read().featureAccess.nurse, true);
  const key = [...w.cacheValues.keys()][0];
  assert.match(key, /^firebase-read-actor-v2:/);
  const old = JSON.parse(w.cacheValues.get(key));
  delete old.actor.featureAccess;
  w.cacheValues.set(key, JSON.stringify(old));
  assert.equal(save(w, 'second_son', 0, { nurse: false }).success, true);
  assert.equal(read().featureAccess.nurse, false);
  const reads = w.control.reads;
  assert.equal(read().featureAccess.nurse, false);
  assert.equal(w.control.reads, reads);
  assert.equal(save(w, 'second_son', 1, { nurse: true }).success, true);
  assert.equal(w.actor('learner').featureAccess.nurse, true);
  assert.equal(read().featureAccess.nurse, false);
  w.control.clock += 8;
  assert.equal(read().featureAccess.nurse, true);
});

test('invalid persisted access means deny, admins ignore overrides, and malformed tabs fail closed', () => {
  const w = createWorld();
  w.tabs[ACCESS_TAB] = [ACCESS_HEADERS.slice(),
    ['', HOME, 'father', 'nurse', 'deny', 'father'],
    ['', HOME, 'second_son', 'nurse', 'allow', 'father'],
    ['', HOME, 'second_son', 'nurse', 'unexpected', 'father'],
    ['', HOME, 'eldest_son', 'daily-study', 'unexpected', 'father']];
  assert.equal(w.actor('owner').featureAccess.nurse, true);
  assert.equal(w.actor('learner').featureAccess.nurse, false);
  assert.equal(w.actor('member').featureAccess['daily-study'], false);
  w.control.failRead = true;
  assert.throws(() => w.actor('learner'), /fixture read error/);
  assert.equal(w.call('learner', 'listHandballMatchVideos').success, false);
  w.control.failRead = false;
  w.tabs[ACCESS_TAB][0][4] = 'broken';
  assert.throws(() => w.actor('learner'), { code: 'DATA_INTEGRITY_ERROR' });
  assert.equal(errorCode(w.call('owner', 'members.access.list')), 'DATA_INTEGRITY_ERROR');
});

test('Mini honours the Gateway column names and never reorders an existing ledger', () => {
  const w = createWorld();
  const headers = [...ACCESS_HEADERS].reverse();
  w.tabs[ACCESS_TAB] = [headers, ['', HOME, 'second_son', 'nurse', 'deny', 'father'].reverse()];
  assert.equal(w.actor('learner').featureAccess.nurse, false);
  assert.equal(save(w, 'second_son', 1, { nurse: true }).success, true);
  assert.deepEqual(w.tabs[ACCESS_TAB][0], headers);
  assert.deepEqual(w.tabs[ACCESS_TAB][2].slice(0, 5), ['father', 'allow', 'nurse', 'second_son', HOME]);
  w.tabs[ACCESS_TAB].push(['father', 'deny', '', 'second_son', HOME, '']);
  assert.throws(() => w.actor('learner'), { code: 'DATA_INTEGRITY_ERROR' });
});

test('visibility refresh throttles, transport errors keep context, and changes reload once', async () => {
  let now = 0, calls = 0, reloads = 0, published = 0;
  let startFlush, finishFlush;
  const flushing = new Promise(resolve => { startFlush = resolve; });
  const waitForPins = new Promise(resolve => { finishFlush = resolve; });
  let current = { memberUserId: 'fixture', features: { nurse: true, popio: true }, homePins: { pins: ['bus'] } };
  let response = { ...current, features: { popio: true, nurse: true }, homePins: { pins: ['inbox'] } };
  const refresh = createMembershipRefresh({
    current: () => current,
    now: () => now,
    resolve: async () => { calls++; if (!response) throw new Error('network'); return response; },
    apply: (context, changed) => { current = context; if (!changed) published++; },
    beforeReload: () => { startFlush(); return waitForPins; },
    reload: () => { reloads++; },
  });
  await refresh('visible');
  now += 59_999;
  await refresh('visible');
  assert.equal(calls, 1);
  assert.equal(published, 1);
  assert.deepEqual(current.homePins.pins, ['inbox']);
  assert.equal(reloads, 0);
  response = null;
  const previous = current;
  now++;
  await refresh('visible');
  assert.equal(current, previous);
  assert.equal(calls, 2);
  response = { ...current, features: { nurse: false, popio: false } };
  const refreshing = Promise.all([refresh('forbidden'), refresh('forbidden')]);
  await flushing;
  assert.equal(reloads, 0);
  assert.equal(current.features.nurse, false);
  finishFlush();
  await refreshing;
  await refresh('forbidden');
  assert.equal(current.features.nurse, false);
  assert.equal(calls, 3);
  assert.equal(reloads, 1);
});

test('Firebase keeps feature DTOs isolated and token refresh publishes no active view event', async () => {
  const scope = vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve('../features/auth/firebase-auth.js'), 'utf8'), scope);
  const user = { uid: 'fixture-user' };
  const states = [];
  let observer, notifyOnToken = false;
  let serverActor = { memberUserId: 'fixture', displayName: 'テスト', role: '', allowedViews: ['home'] };
  const auth = scope.PALURUFirebaseAuth.create({
    firebase: {
      initializeApp: () => ({}), initializeAuth: () => ({}),
      onIdTokenChanged(_auth, callback) { observer = callback; },
      async getIdToken() {
        if (notifyOnToken) observer({ ...user });
        return 'fixture-token';
      },
    },
    gis: { initialize() {} },
    firebaseConfig: { apiKey: 'fixture', authDomain: 'fixture', projectId: 'fixture', appId: 'fixture' },
    googleClientId: 'fixture',
    resolveActor: async () => serverActor,
    registerUser: async () => ({}),
    onState: state => states.push(state.state),
  });
  await auth.initialize();
  observer(user);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(Object.hasOwn(auth.getSafeState().actor, 'features'), false);
  assert.deepEqual(states, ['booting', 'resolving', 'active']);

  serverActor = { ...serverActor, features: { nurse: false } };
  notifyOnToken = true;
  const refreshed = await auth.refreshActor();
  assert.deepEqual(states, ['booting', 'resolving', 'active']);
  refreshed.features.nurse = true;
  assert.equal(auth.getSafeState().actor.features.nurse, false);
  serverActor = { ...serverActor, features: { nurse: 'deny' } };
  await assert.rejects(auth.refreshActor(), { code: 'IDENTITY_MAPPING_INVALID' });
  assert.equal(auth.getSafeState().actor.features.nurse, false);
});
