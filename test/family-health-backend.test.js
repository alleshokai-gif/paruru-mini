'use strict';
// Invented fixtures only. No real person, medicine, result, Home or spreadsheet is used.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const MED = ['対象者名', '診療年月', '調剤薬局名', '医薬品名', 'お薬代(円)', 'ジェネリック切替例', '切替例のお薬代(円)', '削減可能額(円)', '明細のお薬代合計(円)'];
const LAB = ['対象者名', 'date', 'item', 'value', 'value_num', 'facility'];
const ITEM = ['item', 'display_name', 'category', 'unit', 'lower', 'upper', 'type', 'direction'];
const tabs = () => ({
  '薬RAW': [MED,
    ['架空一', '2026-01', '架空薬局', '架空錠A', '1,200', '架空後発A', '200', '1,000', '1,500'],
    ['架空一', '2026/3', '架空薬局', '架空錠B', '0', '', '', '', ''],
    ['架空二', '2026年2月', '', '架空錠C', '', '', '', '', ''],
    ['', '', '', '', '', '', '', '', ''],
    ['架空二', '不明', '架空薬局', '架空錠D', '1', '', '', '', '']],
  '検査RAW': [LAB,
    ['架空一', '2026/3/9', '架空値mg', '12', '12', '架空病院'],
    ['架空一', '2025/12/1', '架空値mg', 'GT 100', '', ''],
    ['架空一', '2026/2/30', '架空値mg', '5', '5', ''],
    ['架空一', '2026/3/9', '架空定性', '#ERROR!', '', ''],
    ['架空三', '2026/3/9', '未登録項目', '-', '', '架空病院'],
    ['架空三', '2026/3/10', '未登録項目', '7.5', '', '架空病院'], ['#ERROR!', '2026/3/9', '未登録項目', '1', '1', '']],
  '項目マスタ': [ITEM, ['架空値mg', '架空値\u00a0', '血糖', 'mg', '1', '10', '数値', ''], ['架空定性', '架空定性', '尿', '', '', '', '定性', '']],
});
function fixture(options = {}) {
  const state = {role: 'guardian', actorHome: 'fixture-home', home: 'fixture-home', tabs: tabs(), files: null, drive: 0, cache: {}, ...options};
  const file = (over = {}) => ({getId: () => over.id || 'fixture-sheet', isTrashed: () => !!over.trashed, getMimeType: () => over.mime || 'application/vnd.google-apps.spreadsheet',
    getName: () => over.name || '家族の健康データ', getSharingAccess: () => over.access || 'PRIVATE', getLastUpdated: () => new Date('2026-03-10T00:00:00Z')});
  const files = (state.files || [{}]).map(file);
  const fail = code => Object.assign(new Error('private-sentinel'), {code});
  const context = vm.createContext({
    json_: value => value,
    DriveApp: {Access: {PRIVATE: 'PRIVATE'}, getFilesByName: () => { state.drive++; let i = 0; return {hasNext: () => i < files.length, next: () => files[i++]}; },
      getFileById: id => { state.byId = id; const f = files.find(x => x.getId() === id); if (!f) throw fail('x'); return f; }},
    SpreadsheetApp: {openById: () => { if (state.openFails) throw fail('x'); return {getSheetByName: name => state.tabs[name] ? {getLastRow: () => state.tabs[name].length, getLastColumn: () => state.tabs[name][0].length,
      getRange: () => ({getDisplayValues: () => state.tabs[name]})} : null}; }},
    CacheService: {getScriptCache: () => ({get: k => state.cache[k] || null, put: (k, v) => { state.cache[k] = v; }})},
    PALURU_CALENDAR_SERVICE_HOME_SECRET: 'x', loadInternalCalendarSecret_: () => state.home,
    resolveFirebaseAuthenticatedActor_: () => { if (state.authError) throw fail(state.authError); return {role: state.role, homeId: state.actorHome, memberUserId: 'fixture-member'}; },
    authorizeCapability_: () => {}, homeMembershipError_: fail,
  });
  const actor = read('gas/AuthenticatedActorService.js');
  vm.runInContext(read('gas/FeatureAccessService.js'), context);
  vm.runInContext(actor.slice(actor.indexOf('function resolveHandballVideoReadActor_'), actor.indexOf('function resolveFirebaseAuthenticatedActor_')), context);
  vm.runInContext(read('gas/HandballMatchVideoService.js') + '\n' + read('gas/FamilyHealthService.js'), context);
  return {state, call: (body = {action: 'familyHealth.get', auth: {}}) => JSON.parse(JSON.stringify(context.familyHealth_(body)))};
}

test('every family role gets every person; months, numbers and dates are normalized', () => {
  for (const role of ['admin', 'guardian', 'self_record']) {
    const {data, success} = fixture({role}).call();
    assert.equal(success, true);
    assert.deepEqual(data.persons.map(p => p.name), ['架空一', '架空二', '架空三']);
    assert.deepEqual(data.persons[0].meds.map(m => m[0]), ['2026-03', '2026-01'], 'newest month first');
    assert.deepEqual(data.persons[0].meds[1], ['2026-01', 0, '架空錠A', 1200, '架空後発A', 200, 1000]);
    assert.equal(data.persons[0].meds[0][3], 0, 'zero yen stays zero');
    assert.deepEqual(data.persons[1].meds[0], ['2026-02', -1, '架空錠C', null, '', null, null], 'blank is null, not zero');
    assert.deepEqual(data.persons[0].labs.map(l => l.slice(1, 4)), [['2025-12-01', 'GT 100', null], ['2026-03-09', '12', 12]]);
    assert.equal(data.items[0].name, '架空値');
    assert.equal(data.persons[2].labs[1][3], 7.5, 'a plain number is used even without value_num');
    assert.equal(data.items.at(-1).key, '未登録項目');
    assert.equal(data.sourceUpdatedAt, '2026-03-10T00:00:00.000Z');
  }
});
test('unreadable rows are counted: bad month, impossible date and spreadsheet error cells', () => {
  assert.deepEqual(fixture().call().data.skipped, {meds: 1, labs: 3, items: 0});
});
test('columns are found by header name, in any order and with extras', () => {
  const t = tabs(); t['薬RAW'] = t['薬RAW'].map(r => ['余分', ...r].reverse());
  assert.equal(fixture({tabs: t}).call().data.persons[0].meds[1][3], 1200);
  const missing = tabs(); missing['薬RAW'][0] = missing['薬RAW'][0].map(h => h === '医薬品名' ? '薬' : h);
  assert.deepEqual(fixture({tabs: missing}).call().error, {code: 'INVALID_SOURCE'});
});
test('no sheet access before authorization; other roles, homes and extra fields are refused', () => {
  for (const [options, code] of [[{role: 'viewer'}, 'FORBIDDEN'], [{actorHome: 'fixture-other'}, 'FORBIDDEN'], [{authError: 'AUTH_TOKEN_INVALID'}, 'UNAUTHENTICATED']]) {
    const f = fixture(options), result = f.call();
    assert.deepEqual([result.success, result.error.code, f.state.drive], [false, code, 0]);
  }
  const f = fixture();
  assert.equal(f.call({action: 'familyHealth.get', auth: {}, person: 'x'}).error.code, 'INVALID_INPUT');
  assert.equal(f.state.drive, 0);
});
test('only one private live Sheet is accepted; failures never leak details', () => {
  for (const files of [[], [{}, {id: 'second'}], [{access: 'ANYONE_WITH_LINK'}], [{trashed: true}], [{mime: 'text/csv'}]]) assert.equal(fixture({files}).call().error.code, 'NOT_CONFIGURED');
  const broken = fixture({openFails: true}).call();
  assert.equal(broken.error.code, 'SERVICE_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(broken), /sentinel|fixture-sheet/);
});
test('the located file is reused, and re-checked, on the next read', () => {
  const f = fixture(); f.call(); f.call();
  assert.equal(f.state.drive, 1); assert.equal(f.state.byId, 'fixture-sheet');
  f.state.cache['family-health-sheet-id-v1'] = 'gone';
  assert.equal(f.call().success, true); assert.equal(f.state.drive, 2);
});
test('route is POST only', () => {
  const code = read('gas/Code.js');
  assert.equal(code.split("'familyHealth.get'").length, 2);
  assert(code.indexOf("'familyHealth.get'") > code.indexOf('function doPost('));
});
