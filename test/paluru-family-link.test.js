'use strict';

// Real GAS sources over in-memory sheets. Synthetic ids only.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const test = require('node:test');

const root = path.join(__dirname, '..');
const MEMBERS = ['homeId', 'memberUserId', 'displayName', 'role', 'status', 'createdAt', 'updatedAt'];
const IDENTITIES = ['homeId', 'memberUserId', 'provider', 'providerSubject', 'status', 'createdAt', 'updatedAt'];
const LINKED = [['father', '父', 'admin', 'A'], ['second_son', '次男', 'self_record', 'B'], ['eldest_daughter', '長女', 'self_record', 'C']];
const NEW_ROLES = { mother: 'self_record', eldest_son: 'self_record', youngest_daughter: '' };

function world(options = {}) {
  const tabs = {
    Home_Members: [(options.memberHeaders || MEMBERS).slice()],
    Home_Identities: [IDENTITIES.slice()],
  };
  const addMember = (memberUserId, displayName, role, status = 'active') => {
    const row = { homeId: 'h1', memberUserId, displayName, role, status, createdAt: 't', updatedAt: 't' };
    tabs.Home_Members.push(tabs.Home_Members[0].map((header) => row[header]));
  };
  LINKED.forEach(([id, name, role, uid]) => {
    addMember(id, name, role);
    tabs.Home_Identities.push(['h1', id, 'firebase:test', uid, 'active', 't', 't']);
  });
  const control = { failWrite: 0, writes: 0, locked: false, dirty: false, flushFails: false };
  const write = (action, header) => {
    control.writes += 1;
    if (control.failWrite === control.writes) throw new Error('injected write failure');
    // Creating the header row of a new sheet is not a data write.
    if (!header) assert.strictEqual(control.locked, true, 'data is written under the lock');
    action();
    if (!header) control.dirty = true;
  };
  const sheet = (rows) => ({
    getDataRange: () => ({ getValues: () => rows.map((row) => row.slice()) }),
    getLastColumn: () => (rows[0] ? rows[0].length : 0),
    getLastRow: () => rows.length,
    setFrozenRows() {},
    appendRow: (row) => write(() => rows.push(row.slice())),
    getRange: (r, c, h, w) => ({
      getValues: () => rows.slice(r - 1, r - 1 + h).map((row) => row.slice(c - 1, c - 1 + w)),
      setValues: (values) => write(() => values.forEach((row, i) => {
        rows[r - 1 + i] = rows[r - 1 + i] || [];
        row.forEach((value, j) => { rows[r - 1 + i][c - 1 + j] = value; });
      }), rows.length === 0),
    }),
  });
  let ids = 0;
  const context = vm.createContext({
    SpreadsheetApp: {
      flush() { if (control.flushFails) throw new Error('injected flush failure'); control.dirty = false; },
      getActiveSpreadsheet: () => ({
        getSheetByName: (name) => (tabs[name] ? sheet(tabs[name]) : null),
        insertSheet: (name) => { tabs[name] = []; return sheet(tabs[name]); },
      }),
    },
    LockService: { getScriptLock: () => ({
      waitLock() { assert.strictEqual(control.locked, false); control.locked = true; },
      releaseLock() {
        if (!control.flushFails) assert.strictEqual(control.dirty, false, 'flushed before the lock is released');
        control.locked = false;
      },
    }) },
    Utilities: {
      getUuid: () => `id-${++ids}`,
      computeDigest: (_algorithm, value) => Array.from(Buffer.from(String(value))),
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 },
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
    nowTokyoString_: () => `now-${control.writes}`,
  });
  ['HomeMemberPolicy', 'HomeMembershipService', 'FirebaseAuthVerifier', 'HomeIdentityService',
    'AuthenticatedActorService', 'PaluruUserAccountService'].forEach((name) => {
    vm.runInContext(fs.readFileSync(path.join(root, 'gas', `${name}.js`), 'utf8'), context);
  });
  // A token is "<uid>|<device>": two devices of one account share the uid.
  vm.runInContext(`verifyFirebaseIdToken_ = function(token) {
    if (!token) throw firebaseAuthError_('AUTH_TOKEN_INVALID');
    return { provider: 'firebase:test', providerSubject: token.split('|')[0], authTime: 1 };
  };`, context);
  const call = (name, uid, extra) => {
    try {
      const value = context[name](Object.assign({ auth: { provider: 'firebase', idToken: uid } }, extra));
      return { ok: true, value: JSON.parse(JSON.stringify(value)) };
    } catch (error) { return { ok: false, code: context.normalizeAuthRegistrationErrorCode_(error.code) }; }
  };
  return {
    tabs, control, addMember, context,
    register: (uid, displayName = 'テスト') => call('registerPaluruUser_', uid, { displayName }),
    list: (uid = 'A') => call('listPendingPaluruUserLinks_', uid),
    link: (userAccountId, targetMemberUserId, uid = 'A') => call('linkPaluruUserToMember_', uid, { userAccountId, targetMemberUserId }),
    actor: (uid) => call('resolveFirebaseAuthenticatedActor_', uid),
    accountId: (uid) => tabs.PALURU_Users.find((row) => row[2] === uid)[0],
    everything: () => JSON.stringify(tabs),
    roster: () => JSON.stringify([tabs.Home_Members, tabs.Home_Identities]),
    offered: () => call('listPendingPaluruUserLinks_', 'A').value.members.map((member) => member.memberUserId),
  };
}

test('three members without a row are linked with ordinary roles; linked members do not change', () => {
  const w = world();
  const before = JSON.stringify([w.tabs.Home_Members, w.tabs.Home_Identities]);
  const actors = ['A', 'B', 'C'].map((uid) => JSON.stringify(w.actor(uid)));
  assert.deepStrictEqual(w.offered(), Object.keys(NEW_ROLES));
  Object.entries(NEW_ROLES).forEach(([memberUserId, role], index) => {
    const uid = `N${index}`;
    w.register(uid);
    assert.strictEqual(w.actor(uid).ok, false, 'not a member before the link');
    assert.strictEqual(w.link(w.accountId(uid), memberUserId).ok, true);
    const done = w.everything();
    assert.strictEqual(w.link(w.accountId(uid), memberUserId).ok, true, 'repeat succeeds');
    assert.strictEqual(w.everything(), done, 'repeat writes nothing');
    const actor = w.actor(uid).value;
    assert.deepStrictEqual([actor.memberUserId, actor.role], [memberUserId, role]);
    assert(!actor.capabilities.some((name) => /supervision|review|home\.control/.test(name)));
    assert(!actor.allowedViews.some((name) => /settings|kaz-os/.test(name)));
  });
  assert.strictEqual(JSON.stringify([w.tabs.Home_Members.slice(0, 4), w.tabs.Home_Identities.slice(0, 4)]), before);
  assert.deepStrictEqual(['A', 'B', 'C'].map((uid) => JSON.stringify(w.actor(uid))), actors);
  assert.deepStrictEqual(['A|2', 'B|2', 'C|2'].map((uid) => JSON.stringify(w.actor(uid))), actors, 'new device');
  assert.deepStrictEqual(w.offered(), []);
});

test('an existing usable row is kept exactly as it is', () => {
  const w = world();
  w.addMember('eldest_son', '長男', '');
  const row = JSON.stringify(w.tabs.Home_Members[4]);
  w.register('N');
  assert.strictEqual(w.link(w.accountId('N'), 'eldest_son').ok, true);
  assert.strictEqual(w.tabs.Home_Members.length, 5);
  assert.strictEqual(JSON.stringify(w.tabs.Home_Members[4]), row);
  assert.strictEqual(w.actor('N').value.role, '');
});

test('an unusable row is not offered and is refused without a write', () => {
  const cases = {
    disabled: [['mother', '母', '', 'disabled']],
    duplicate: [['mother', '母', ''], ['mother', '母', '']],
    renamed: [['mother', '別名', '']],
    role: [['mother', '母', 'owner']],
  };
  Object.entries(cases).forEach(([name, rows]) => {
    const w = world();
    rows.forEach((row) => w.addMember(...row));
    w.register('N');
    const before = w.roster();
    assert(!w.offered().includes('mother'), name);
    assert.strictEqual(w.link(w.accountId('N'), 'mother').code, 'MEMBERSHIP_CONFLICT', name);
    assert.strictEqual(w.roster(), before, name);
  });
});

test('existing links cannot be replaced or crossed', () => {
  const w = world();
  w.register('N');
  const account = w.accountId('N');
  LINKED.forEach(([memberUserId]) => assert.strictEqual(w.link(account, memberUserId).code, 'MEMBER_ALREADY_LINKED'));
  assert.strictEqual(w.link(account, 'mother').ok, true);
  const before = w.roster();
  assert.strictEqual(w.link(account, 'eldest_son').code, 'IDENTITY_MAPPING_CONFLICT');
  w.register('N2');
  assert.strictEqual(w.link(w.accountId('N2'), 'mother').code, 'MEMBER_ALREADY_LINKED');
  assert.strictEqual(w.roster(), before);
});

test('a failure at any write is completed by repeating, without duplicates', () => {
  [1, 2, 3].forEach((failAt) => {
    const w = world();
    w.register('N');
    const account = w.accountId('N');
    const linkedRows = w.roster();
    w.control.writes = 0;
    w.control.failWrite = failAt;
    assert.strictEqual(w.link(account, 'mother').ok, false, `write ${failAt}`);
    assert.strictEqual(w.control.locked, false, 'lock released');
    w.control.failWrite = 0;
    // Only the status write was lost: the member can already sign in.
    assert.strictEqual(w.actor('N').ok, failAt === 3);
    assert.strictEqual(w.list().value.users.length, failAt === 3 ? 0 : 1);
    assert.strictEqual(w.link(account, 'mother').ok, true);
    assert.strictEqual(w.tabs.Home_Members.filter((row) => row[1] === 'mother').length, 1);
    assert.strictEqual(w.tabs.Home_Identities.filter((row) => row[1] === 'mother').length, 1);
    assert.strictEqual(JSON.stringify([w.tabs.Home_Members.slice(0, 4), w.tabs.Home_Identities.slice(0, 4)]), linkedRows);
    assert.strictEqual(w.tabs.PALURU_Users.find((row) => row[2] === 'N')[4], 'linked');
  });
});

test('people outside the family and non-admins get nothing', () => {
  const w = world();
  w.register('X');
  const account = w.accountId('X');
  const before = w.roster();
  ['X', 'Z', 'B', ''].forEach((uid) => {
    assert.strictEqual(w.list(uid).ok, false);
    assert.strictEqual(w.link(account, 'mother', uid).ok, false);
  });
  ['X', 'Z'].forEach((uid) => assert.strictEqual(w.actor(uid).ok, false));
  ['constructor', '__proto__', 'toString', 'stranger'].forEach((id) => {
    assert.strictEqual(w.link(account, id).code, 'MEMBERSHIP_NOT_FOUND', id);
  });
  assert.strictEqual(w.roster(), before);
});

test('a missing row is never created for members without a default role', () => {
  const w = world();
  w.tabs.Home_Members = w.tabs.Home_Members.filter((row) => row[1] !== 'eldest_daughter');
  w.tabs.Home_Identities = w.tabs.Home_Identities.filter((row) => row[1] !== 'eldest_daughter');
  w.register('N');
  assert(!w.offered().includes('eldest_daughter'));
  assert.strictEqual(w.link(w.accountId('N'), 'eldest_daughter').code, 'MEMBERSHIP_CONFLICT');
  assert(!Object.values(vm.runInContext('HOME_MEMBER_LINK_DEFAULT_ROLE', w.context)).some((role) => /admin|guardian/.test(role)));
});

test('rows are appended by header name', () => {
  const w = world({ memberHeaders: MEMBERS.slice().reverse() });
  w.register('N');
  assert.strictEqual(w.link(w.accountId('N'), 'mother').ok, true);
  assert.strictEqual(w.actor('N').value.role, 'self_record');
});

test('a repeated header stops the link before any write', () => {
  const w = world({ memberHeaders: MEMBERS.concat('memberUserId') });
  w.tabs.Home_Members.push(['h1', 'mother', '母', '', 'active', 't', 't', '']);
  w.register('N');
  // Resolve the admin as usual; only the link code sees the odd header row.
  vm.runInContext("resolveFirebaseAuthenticatedActor_ = () => ({ homeId: 'h1', role: 'admin' });", w.context);
  const before = w.roster();
  assert.strictEqual(w.link(w.accountId('N'), 'mother').code, 'SCHEMA_MISMATCH');
  assert.strictEqual(w.roster(), before);
});

test('a failing flush does not hide the real error', () => {
  const w = world();
  w.register('N');
  w.control.flushFails = true;
  assert.strictEqual(w.link(w.accountId('N'), 'stranger').code, 'MEMBERSHIP_NOT_FOUND');
  assert.strictEqual(w.control.locked, false);
});

test('names that a sheet reads as a formula are refused', () => {
  const w = world();
  ['=1+1', '+1', '-1', '@x', '  =1'].forEach((name) => assert.strictEqual(w.register('N', name).code, 'INVALID_DISPLAY_NAME'));
  assert.strictEqual(w.register('N', 'てすと').ok, true);
});

test('the admin confirms the person before the link is sent', async () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const start = app.indexOf('function renderPendingPaluruUserLinks_');
  const source = app.slice(start, app.indexOf('authAdminLinkingRefresh?.addEventListener', start));
  const element = (tag) => ({
    tag, children: [], options: [], listeners: {}, value: '', textContent: '', selectedIndex: 0,
    setAttribute() {}, append(...items) { this.children.push(...items); }, replaceChildren() { this.children = []; },
    appendChild(item) { this.children.push(item); if (item.tag === 'option') this.options.push(item); },
    addEventListener(name, handler) { this.listeners[name] = handler; },
  });
  const sent = []; const asked = []; let answer = false;
  const list = element('div');
  const context = vm.createContext({
    document: { createElement: element }, authAdminLinkingList: list, authAdminLinkingStatus: null,
    window: { confirm: (text) => { asked.push(text); return answer; } },
    callHomeControlApi: async (body) => { sent.push(body); }, loadPendingPaluruUserLinks_: async () => {},
  });
  vm.runInContext(source, context);
  context.renderPendingPaluruUserLinks_({
    users: [
      { userAccountId: 'u1', displayName: 'テスト', createdAt: '2026-01-02T03:04:05+09:00' },
      { userAccountId: 'u2', displayName: 'テ スト', createdAt: '2026-01-02T09:00:00+09:00' },
    ], members: [{ memberUserId: 'mother', displayName: '母' }],
  });
  const [who, select, button] = list.children[0].children;
  const registered = who.children[1];
  select.value = 'mother'; select.selectedIndex = 1;
  await button.listeners.click();
  assert.strictEqual(sent.length, 0);
  assert(['テスト', '母', '2026-01-02 03:04', '同じ名前'].every((text) => asked[0].includes(text)));
  assert(registered.textContent.includes('2026-01-02 03:04'));
  answer = true;
  await button.listeners.click();
  assert.strictEqual(sent.length, 1);
  assert.deepStrictEqual([sent[0].userAccountId, sent[0].targetMemberUserId], ['u1', 'mother']);
});
