'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const ACCESS_TAB = 'Member_Feature_Access';
const ACCESS_HEADERS = ['changedAt', 'homeId', 'memberUserId', 'featureId', 'access', 'changedBy'];
const HOME = 'fixture-home';

function createWorld() {
  const tabs = {
    Home_Members: [['displayName', 'status', 'role', 'homeId', 'memberUserId', 'updatedAt', 'createdAt']],
    Home_Identities: [['homeId', 'memberUserId', 'provider', 'providerSubject', 'status', 'createdAt', 'updatedAt']],
  };
  function addMember(home, member, name, role, uid, status = 'active') {
    tabs.Home_Members.push([name, status, role, home, member, '', '']);
    tabs.Home_Identities.push([home, member, 'firebase:fixture', uid, status, '', '']);
  }
  addMember(HOME, 'father', '父', 'admin', 'owner');
  addMember(HOME, 'mother', '母', 'guardian', 'parent');
  addMember(HOME, 'second_son', '次男', 'self_record', 'learner');
  addMember(HOME, 'eldest_son', '長男', '', 'member');
  addMember(HOME, 'eldest_daughter', '長女', 'self_record', 'disabled', 'disabled');
  addMember('fixture-other', 'second_son', '次男', 'self_record', 'other');
  addMember('fixture-other', 'youngest_daughter', '次女', '', 'outsider');
  const control = { failRead: false, failWrite: false, locked: false, reads: 0, writes: 0, privateReads: 0, clock: 1_900_000_000 };
  const cacheValues = new Map();
  const cache = {
    get: key => cacheValues.get(key),
    put: (key, value) => cacheValues.set(key, value),
    remove: key => cacheValues.delete(key),
  };

  function sheet(name) {
    const rows = tabs[name];
    return {
      name,
      getLastRow: () => rows.length,
      getLastColumn: () => rows[0]?.length || 0,
      getMaxRows: () => 1000,
      appendRow(row) { assert(control.locked); rows.push(Array.from(row)); },
      setFrozenRows() {},
      getDataRange: () => ({
        getValues() {
          if (name === ACCESS_TAB) {
            control.reads++;
            if (control.failRead) throw new Error('fixture read error');
          }
          return (rows.length ? rows : [['']]).map(row => row.slice());
        },
      }),
      getRange: (start, column, height, width) => ({
        getValues: () => rows.slice(start - 1, start - 1 + height).map(row => row.slice(column - 1, column - 1 + width)),
        setValues(values) {
          assert.equal(name, ACCESS_TAB);
          assert.equal(control.locked, true);
          assert.equal(start, rows.length + 1);
          assert.equal(column, 1);
          assert.equal(height, values.length);
          assert(values.every(row => row.length === width));
          control.writes++;
          if (control.failWrite) throw new Error('fixture write error');
          rows.push(...Array.from(values, row => Array.from(row)));
        },
      }),
    };
  }

  const spreadsheet = {
    getSheetByName: name => tabs[name] ? sheet(name) : null,
    insertSheet(name) { assert(!tabs[name]); tabs[name] = []; return sheet(name); },
    deleteSheet(tab) { assert.equal(tabs[tab.name].length, 0); delete tabs[tab.name]; },
  };
  const context = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, flush() {} },
    DriveApp: { searchFolders() { control.privateReads++; return { hasNext: () => false }; } },
    LockService: { getScriptLock: () => ({
      waitLock() { assert.equal(control.locked, false); control.locked = true; },
      releaseLock() { assert.equal(control.locked, true); control.locked = false; },
    }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
    CacheService: { getScriptCache: () => cache },
    Utilities: {
      computeDigest: (_algorithm, value) => Array.from(createHash('sha256').update(String(value)).digest()),
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      base64DecodeWebSafe: value => Array.from(Buffer.from(value, 'base64url')),
      base64Decode: value => Array.from(Buffer.from(value, 'base64url')),
      newBlob: bytes => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') }),
      formatDate: () => '2026-12-26T12:00:00+09:00',
    },
    createMiniAgentTrace_: () => ({}),
    logMiniAgentTrace_() {},
    persistAgentTrace_() {},
    loadInternalCalendarSecret_: () => HOME,
    PALURU_CALENDAR_SERVICE_HOME_SECRET: 'fixture-alias',
    fixturePrivateRead: () => { control.privateReads++; },
    fixtureVerify: token => ({ provider: 'firebase:fixture', providerSubject: decodeToken(token).uid, authTime: 1 }),
  });
  const files = [
    'HomeMemberPolicy', 'HomeMembershipService', 'FirebaseAuthVerifier', 'HomeIdentityService', 'FeatureAccessService', 'FinanceAccessService',
    'AuthenticatedActorService', 'PaluruUserAccountService', 'Code', 'HomePinsService', 'HandballMatchVideoService', 'FamilyHealthService', 'FamilyWorksService',
    'HealthGatewayService', 'NurseOkanCommentService', 'PetHealthGatewayService', 'FamilyInboxGatewayService',
  ];
  for (const name of files) vm.runInContext(fs.readFileSync(path.join(root, 'gas', name + '.js'), 'utf8'), context, { filename: name });
  vm.runInContext(`
    verifyFirebaseIdToken_ = fixtureVerify;
    json_ = value => value;
    handballVideoLoadCatalog_ = () => { fixturePrivateRead(); return {items: [], revision: 'fixture-revision'}; };
    familyHealthReadSheet_ = () => { fixturePrivateRead(); return {tabs: {meds: [], labs: [], items: []}, updatedAt: ''}; };
  `, context);

  function token(uid, device = 1) {
    const payload = Buffer.from(JSON.stringify({ uid, device, exp: control.clock + 3600 })).toString('base64url');
    return 'fixture.' + payload + '.signature';
  }
  function decodeToken(value) {
    return JSON.parse(Buffer.from(String(value).split('.')[1], 'base64url').toString());
  }
  const auth = (uid, device) => ({ provider: 'firebase', idToken: token(uid, device) });
  const serial = value => JSON.parse(JSON.stringify(value));
  const post = body => serial(context.doPost({ postData: { contents: JSON.stringify(body) } }));
  const call = (uid, action, payload, device) => post({ action, auth: auth(uid, device), ...payload });
  const actor = (uid, device) => serial(context.resolveFirebaseAuthenticatedActor_({ auth: auth(uid, device) }));
  return { tabs, control, context, cache, cacheValues, auth, token, post, call, actor };
}

module.exports = { ACCESS_TAB, ACCESS_HEADERS, HOME, createWorld };
