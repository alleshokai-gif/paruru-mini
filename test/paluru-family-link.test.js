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
const NEW_ROLES = { mother: 'self_record', eldest_son: 'self_record', youngest_daughter: 'self_record' };

// Like Sheets: text that looks like a date and time is stored as a date.
const cell = (value) => (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value) ? new Date(`${value.replace(' ', 'T')}+09:00`) : value);
const tokyo = (date) => new Date(date.getTime() + 9 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');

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
    getDataRange: () => ({ getValues: () => (rows.length ? rows.map((row) => row.slice()) : [['']]) }),
    getLastColumn: () => (rows[0] ? rows[0].length : 0),
    getLastRow: () => rows.length,
    setFrozenRows() {},
    appendRow: (row) => write(() => rows.push(row.map(cell))),
    getRange: (r, c, h, w) => ({
      getValues: () => rows.slice(r - 1, r - 1 + h).map((row) => row.slice(c - 1, c - 1 + w)),
      setValues: (values) => write(() => values.forEach((row, i) => {
        rows[r - 1 + i] = rows[r - 1 + i] || [];
        row.forEach((value, j) => { rows[r - 1 + i][c - 1 + j] = cell(value); });
      }), rows.length === 0),
    }),
  });
  let ids = 0;
  const cache = {};
  const accounts = {};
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
      formatDate: tokyo,
      getUuid: () => `id-${++ids}`,
      computeDigest: (_algorithm, value) => Array.from(Buffer.from(String(value))),
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 },
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
    CacheService: { getScriptCache: () => {
      if (control.cacheFails) throw new Error('injected cache failure');
      return {
        get: (key) => (key in cache ? cache[key] : null),
        put: (key, value, seconds) => { if (control.putFails) throw new Error('injected put failure'); assert(seconds <= 21600); cache[key] = value; },
        remove: (key) => { delete cache[key]; },
      };
    } },
    nowTokyoString_: () => `2026-01-02 03:04:${String(control.writes % 60).padStart(2, '0')}`,
  });
  ['HomeMemberPolicy', 'HomeMembershipService', 'FeatureAccessService', 'FirebaseAuthVerifier', 'HomeIdentityService',
    'AuthenticatedActorService', 'PaluruUserAccountService'].forEach((name) => {
    vm.runInContext(fs.readFileSync(path.join(root, 'gas', `${name}.js`), 'utf8'), context);
  });
  // A token is "<uid>|<device>": two devices of one account share the uid.
  context.lookupFirebaseAccount_ = (token) => {
    const uid = token.split('|')[0];
    return accounts[uid] || { emailVerified: true, providerUserInfo: [{ providerId: 'google.com', email: `${uid}@example.com` }] };
  };
  vm.runInContext(`verifyFirebaseIdToken_ = function(token, overrides) {
    if (!token) throw firebaseAuthError_('AUTH_TOKEN_INVALID');
    if (overrides && overrides.lookupAccount) overrides.lookupAccount(token, {});
    return { provider: 'firebase:test', providerSubject: token.split('|')[0], authTime: 1 };
  };`, context);
  const call = (name, uid, extra) => {
    try {
      const value = context[name](Object.assign({ auth: { provider: 'firebase', idToken: uid } }, extra));
      return { ok: true, value: JSON.parse(JSON.stringify(value)) };
    } catch (error) { return { ok: false, code: context.normalizeAuthRegistrationErrorCode_(error.code) }; }
  };
  return {
    tabs, control, addMember, context, cache, accounts,
    register: (uid, displayName = 'テスト') => call('registerPaluruUser_', uid, { displayName }),
    list: (uid = 'A') => call('listPendingPaluruUserLinks_', uid),
    // The admin screen sends back the address it was shown.
    link: (userAccountId, targetMemberUserId, uid = 'A', accountEmail = cache[`paluru_pending_email_v1_${userAccountId}`]) => (
      call('linkPaluruUserToMember_', uid, { userAccountId, targetMemberUserId, accountEmail })),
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

test('an interrupted link keeps the approved pair and is finished by repeating', () => {
  [1, 2, 3].forEach((failAt) => {
    const w = world();
    w.register('N');
    w.register('N2');
    const account = w.accountId('N');
    const linkedRows = w.roster();
    w.control.writes = 0;
    w.control.failWrite = failAt;
    assert.strictEqual(w.link(account, 'mother').ok, false, `write ${failAt}`);
    assert.strictEqual(w.control.locked, false, 'lock released');
    w.control.failWrite = 0;
    assert.strictEqual(w.actor('N').ok, failAt === 3, 'no sign-in before the member row exists');
    const users = w.list().value.users;
    assert.strictEqual(users.length, 2, 'the admin still sees it');
    if (failAt > 1) {
      assert.deepStrictEqual(users[0].members, [{ memberUserId: 'mother', displayName: '母' }]);
      assert(!w.offered().includes('mother'));
      const half = w.roster();
      assert.strictEqual(w.link(account, 'eldest_son').code, 'IDENTITY_MAPPING_CONFLICT');
      assert.strictEqual(w.link(w.accountId('N2'), 'mother').code, 'MEMBER_ALREADY_LINKED');
      assert.strictEqual(w.roster(), half);
    }
    assert.strictEqual(w.link(account, 'mother').ok, true);
    assert.strictEqual(w.actor('N').ok, true);
    assert.strictEqual(w.tabs.Home_Members.filter((row) => row[1] === 'mother').length, 1);
    assert.strictEqual(w.tabs.Home_Identities.filter((row) => row[1] === 'mother').length, 1);
    assert.strictEqual(JSON.stringify([w.tabs.Home_Members.slice(0, 4), w.tabs.Home_Identities.slice(0, 4)]), linkedRows);
    assert.strictEqual(w.tabs.PALURU_Users.find((row) => row[2] === 'N')[4], 'linked');
    assert.strictEqual(w.list().value.users.length, 1);
  });
});

test('the admin links by the address Google verified, which is never stored in a sheet', () => {
  const w = world();
  // Neither the registration answer nor its repeat carries the address; only the admin's list does.
  ['N', 'Z', 'N'].forEach((uid) => assert.deepStrictEqual(w.register(uid, '母').value, { status: 'pending_link', displayName: '母' }));
  assert.deepStrictEqual(w.list().value.users.map((user) => user.accountEmail), ['n@example.com', 'z@example.com']);
  const before = w.everything();
  [undefined, '', 'z@example.com', 'N@example.com'].forEach((email) => {
    const answer = w.link(w.accountId('N'), 'mother', 'A', email === undefined ? null : email);
    assert.strictEqual(answer.code, 'ACCOUNT_CHECK_REQUIRED');
  });
  assert.strictEqual(w.everything(), before);
  assert.strictEqual(w.link(w.accountId('N'), 'mother').ok, true);
  assert(!w.everything().includes('@'));
  assert.deepStrictEqual(Object.values(w.cache), ['z@example.com'], 'forgotten after the link');
});

test('a lost address stops only the link and returns when the person opens PALURU again', () => {
  const w = world();
  w.context.json_ = (value) => value;
  const open = (uid) => JSON.parse(JSON.stringify(w.context.authSessionResolve_({ auth: { provider: 'firebase', idToken: uid } })));
  w.control.cacheFails = true;
  assert.strictEqual(w.register('N').ok, true);
  assert.deepStrictEqual([open('N').error.code, open('N').data], ['MEMBER_LINK_PENDING', {}]);
  assert.strictEqual(w.list().value.users[0].accountEmail, '');
  assert.strictEqual(w.link(w.accountId('N'), 'mother', 'A', '').code, 'ACCOUNT_CHECK_REQUIRED');
  assert.strictEqual(w.actor('A').ok, true);
  w.control.cacheFails = false;
  open('N');
  assert.strictEqual(w.list().value.users[0].accountEmail, 'n@example.com');
  assert.strictEqual(w.link(w.accountId('N'), 'mother').ok, true);
  assert.deepStrictEqual([open('Z').error.code, open('Z').data], ['REGISTRATION_REQUIRED', {}]);
});

test('an address that changed and could not be renewed is not used', () => {
  const w = world();
  w.register('N');
  const old = w.list().value.users[0].accountEmail;
  w.accounts.N = { emailVerified: true, providerUserInfo: [{ providerId: 'google.com', email: 'new@example.com' }] };
  w.control.putFails = true;
  w.register('N');
  assert.strictEqual(w.link(w.accountId('N'), 'mother', 'A', old).code, 'ACCOUNT_CHECK_REQUIRED');
});

test('a person whose link stopped half-way keeps the waiting screen', () => {
  const w = world();
  w.context.json_ = (value) => value;
  const open = (uid) => w.context.authSessionResolve_({ auth: { provider: 'firebase', idToken: uid } }).error.code;
  w.register('N');
  w.control.writes = 0;
  w.control.failWrite = 2;
  assert.strictEqual(w.link(w.accountId('N'), 'mother').ok, false);
  w.control.failWrite = 0;
  assert.strictEqual(open('N'), 'MEMBER_LINK_PENDING');
  // Somebody without a waiting registration still gets the real reason.
  w.tabs.Home_Members = w.tabs.Home_Members.filter((row) => row[1] !== 'second_son');
  assert.strictEqual(open('B'), 'MEMBERSHIP_NOT_FOUND');
});

test('only an address that Google verified is used', () => {
  const google = (email) => ({ providerId: 'google.com', email });
  [
    { emailVerified: false, providerUserInfo: [google('n@example.com')] },
    { emailVerified: true, email: 'typed@example.com', providerUserInfo: [{ providerId: 'password', email: 'typed@example.com' }] },
    { emailVerified: true, providerUserInfo: [google('n\u0430@example.com')] },
    { emailVerified: true, providerUserInfo: [google('a@example.com'), google('b@example.com')] },
    { emailVerified: true },
  ].forEach((account) => {
    const w = world();
    w.accounts.N = account;
    w.register('N');
    assert.strictEqual(w.list().value.users[0].accountEmail, '');
    assert.strictEqual(w.link(w.accountId('N'), 'mother', 'A', '').code, 'ACCOUNT_CHECK_REQUIRED');
  });
});

test('the admin sees the current state of all six members without changing it', () => {
  const w = world();
  w.addMember('mother', '母', '');
  const before = w.roster();
  const states = () => Object.fromEntries(w.list().value.roster.map((member) => [member.memberUserId, `${member.state}:${member.role}`]));
  assert.deepStrictEqual(states(), {
    father: 'active:admin', mother: 'not_linked:', eldest_son: 'no_row:', eldest_daughter: 'active:self_record',
    second_son: 'active:self_record', youngest_daughter: 'no_row:',
  });
  assert.strictEqual(w.roster(), before);
  assert.strictEqual(w.list('B').code, 'FORBIDDEN');
  assert.strictEqual(w.list('Z').code, 'IDENTITY_NOT_MAPPED');
  // A working member with a stronger role is not called broken.
  const strong = world();
  strong.addMember('youngest_daughter', '次女', 'guardian');
  strong.tabs.Home_Identities.push(['h1', 'youngest_daughter', 'firebase:test', 'Y', 'active', 't', 't']);
  assert.deepStrictEqual(strong.list().value.roster.at(-1), { memberUserId: 'youngest_daughter', displayName: '次女', role: 'guardian', state: 'active' });
  // Looking does not even create the registration sheet.
  assert.strictEqual(strong.tabs.PALURU_Users, undefined);
  // Two active links, a link without a row, and a disabled row are all shown as needing a check.
  w.tabs.Home_Identities.push(['h1', 'second_son', 'firebase:test', 'B2', 'active', 't', 't']);
  w.tabs.Home_Identities.push(['h1', 'eldest_son', 'firebase:test', 'D', 'active', 't', 't']);
  w.addMember('youngest_daughter', '次女', '', 'disabled');
  ['second_son', 'eldest_son', 'youngest_daughter'].forEach((id) => assert(states()[id].startsWith('check:'), id));
});

test('the youngest member is never linked to a guardian or admin row', () => {
  ['guardian', 'admin'].forEach((role) => {
    const w = world();
    w.addMember('youngest_daughter', '次女', role);
    w.register('N');
    const before = w.roster();
    assert(!w.offered().includes('youngest_daughter'));
    assert.strictEqual(w.link(w.accountId('N'), 'youngest_daughter').code, 'MEMBERSHIP_CONFLICT');
    assert.strictEqual(w.roster(), before);
  });
});

test('odd stored data never opens a second link', () => {
  // Sign-in ignores the spaces, so the link check must too.
  const spaced = world();
  spaced.addMember('mother', '母', '');
  spaced.tabs.Home_Identities.push(['h1', 'mother ', 'firebase:test', 'M', 'active', 't', 't']);
  assert.strictEqual(spaced.actor('M').ok, true);
  spaced.register('N');
  assert(!spaced.offered().includes('mother'));
  assert.strictEqual(spaced.link(spaced.accountId('N'), 'mother').code, 'MEMBER_ALREADY_LINKED');
  // A finished account that lost its identity is not a new registration.
  const lost = world();
  lost.register('N');
  assert.strictEqual(lost.link(lost.accountId('N'), 'mother').ok, true);
  lost.tabs.Home_Identities.pop();
  const before = lost.roster();
  assert.strictEqual(lost.link(lost.accountId('N'), 'eldest_son').code, 'REGISTRATION_NOT_PENDING');
  assert.strictEqual(lost.roster(), before);
  // The same when only the member row is gone.
  const noRow = world();
  noRow.register('N');
  assert.strictEqual(noRow.link(noRow.accountId('N'), 'mother').ok, true);
  noRow.tabs.Home_Members.pop();
  assert.strictEqual(noRow.link(noRow.accountId('N'), 'mother').code, 'REGISTRATION_NOT_PENDING');
  assert.strictEqual(noRow.actor('N').ok, false);
  // Sign-in needs the exact member id, so a row with spaces is not reported as linked.
  const inexact = world();
  inexact.addMember('mother ', '母', '');
  inexact.register('N');
  assert(!inexact.offered().includes('mother'));
  assert.strictEqual(inexact.link(inexact.accountId('N'), 'mother').code, 'MEMBERSHIP_CONFLICT');
  // Continuing an interrupted link also checks everybody else's links.
  const twice = world();
  twice.addMember('mother', '母', '');
  twice.register('N');
  twice.tabs.Home_Identities.push(['h1', 'mother', 'firebase:test', 'N', 'active', 't', 't'], ['h1', 'mother ', 'firebase:test', 'M', 'active', 't', 't']);
  assert.strictEqual(twice.link(twice.accountId('N'), 'mother').code, 'MEMBER_ALREADY_LINKED');
  // An id the sheet has turned into a number is not linked, even from an older registration.
  const numeric = world();
  numeric.register('N');
  numeric.tabs.PALURU_Users[1][2] = 123;
  assert.strictEqual(numeric.link(numeric.tabs.PALURU_Users[1][0], 'mother').code, 'USER_ACCOUNT_CONFLICT');
  // An extra column does not stop the link.
  const extra = world();
  extra.tabs.Home_Identities[0].push('note');
  extra.register('N');
  assert.strictEqual(extra.link(extra.accountId('N'), 'mother').ok, true);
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

test('a first registration that stopped before the header can be repeated', () => {
  const w = world();
  w.control.failWrite = 1;
  assert.strictEqual(w.register('N').ok, false);
  assert.deepStrictEqual(w.tabs.PALURU_Users, []);
  w.control.failWrite = 0;
  assert.deepStrictEqual(w.list().value.users, []);
  assert.strictEqual(w.register('N').ok, true);
  assert.strictEqual(w.link(w.accountId('N'), 'mother').ok, true);
});

test('text that a sheet would not keep as it is is refused', () => {
  const w = world();
  ['=1+1', '+1', '-1', '@x', '  =1', 'n@example.com', 'n＠example.com'].forEach((name) => assert.strictEqual(w.register('N', name).code, 'INVALID_DISPLAY_NAME'));
  ['=1', '123', '1e5', 'a b'].forEach((uid) => assert.strictEqual(w.register(uid).code, 'AUTH_TOKEN_INVALID', uid));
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
    document: { createElement: element }, authAdminLinkingList: list, authAdminLinkingStatus: null, activeMembershipContext: { role: 'admin' },
    window: { confirm: (text) => { asked.push(text); return answer; } },
    callHomeControlApi: async (body) => { sent.push(body); }, loadPendingPaluruUserLinks_: async () => {},
  });
  vm.runInContext(source, context);
  context.renderPendingPaluruUserLinks_({
    users: [
      { userAccountId: 'u1', displayName: 'テスト', createdAt: '2026-01-02 03:04:05', accountEmail: 'n@example.com' },
      { userAccountId: 'u2', displayName: 'テ スト', createdAt: '2026-01-02 09:00:00', members: [] },
      { userAccountId: 'u3', displayName: '別', createdAt: '2026-01-02 09:00:00', accountEmail: '' },
    ], members: [{ memberUserId: 'mother', displayName: '母' }],
  });
  const [who, select, button] = list.children[0].children;
  const [, account, registered] = who.children;
  assert.strictEqual(account.textContent, 'n@example.com');
  assert.deepStrictEqual(list.children.map((row) => Boolean(row.children[2].disabled)), [false, false, true]);
  assert.strictEqual(list.children[1].children[1].options.length, 1, 'only the placeholder');
  select.value = 'mother'; select.selectedIndex = 1;
  await button.listeners.click();
  assert.strictEqual(sent.length, 0);
  assert(['テスト', '母', 'n@example.com'].every((text) => asked[0].includes(text)));
  assert(['2026-01-02 03:04', '同じ名前'].every((text) => registered.textContent.includes(text)));
  answer = true;
  await button.listeners.click();
  assert.strictEqual(sent.length, 1);
  assert.deepStrictEqual([sent[0].userAccountId, sent[0].targetMemberUserId, sent[0].accountEmail], ['u1', 'mother', 'n@example.com']);
});

test('an answer that arrives after logout or a newer request is not shown', async () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const start = app.indexOf('function clearPendingPaluruUserLinks_');
  const source = app.slice(start, app.indexOf('function renderPaluruRoster_', start));
  const waiting = []; const shown = [];
  const box = () => ({ cleared: 0, set textContent(value) { assert.strictEqual(value, ''); this.cleared += 1; } });
  const context = vm.createContext({
    appAuthenticationState: 'active_member', activeMembershipContext: { role: 'admin' }, pendingPaluruUserLinksRequest: 0,
    authAdminRoster: box(), authAdminLinkingList: box(), authAdminLinkingStatus: { textContent: '' },
    callHomeControlApi: () => new Promise((resolve, reject) => waiting.push({ resolve, reject })),
    renderPaluruRoster_() {}, renderPendingPaluruUserLinks_: (data) => shown.push(data.id),
  });
  vm.runInContext(source, context);
  const calls = [context.loadPendingPaluruUserLinks_(), context.loadPendingPaluruUserLinks_()];
  waiting[1].resolve({ id: 'new' });
  await calls[1];
  waiting[0].resolve({ id: 'old' });
  await calls[0];
  assert.deepStrictEqual(shown, ['new']);
  const late = context.loadPendingPaluruUserLinks_();
  assert.strictEqual(context.authAdminLinkingList.cleared, 3, 'old rows are gone while loading');
  context.clearPendingPaluruUserLinks_();
  waiting[2].reject(new Error('late'));
  await late;
  assert.deepStrictEqual([shown, context.authAdminLinkingStatus.textContent], [['new'], '']);
  const lock = app.slice(app.indexOf('function showAuthenticationState'));
  assert(lock.slice(0, lock.indexOf('splash?.classList')).includes('clearPendingPaluruUserLinks_();'));
});
