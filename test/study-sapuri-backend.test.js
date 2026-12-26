'use strict';
// Invented fixtures only. No real student, Home, member, spreadsheet or row is used.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = name => fs.readFileSync(path.join(root, name), 'utf8');
const SHEET_ID = 'fixture_sheet_id_0000000000000000000000';

function snapshot(overrides = {}) {
  return {
    generated_for: 'SYNTHETIC SUBJECT FIELD', period: '2026-01-01〜2026-01-20',
    metrics: {'対象期間': '2026-01-01〜2026-01-20', '学習日数': 12, '経過日数': 20, '学習日数率(%)': 60,
      '連続学習日数（最新）': 0, '累計完了レッスン': 30, '累計回答数': 300, '総合正答率(%)': 80, '初回正答率(%)': 70,
      '解き直しレッスン数': 5, '解き直し全問正解レッスン数': 3, '挑戦済み単元数': 10, '定着・到達単元数': 4,
      '単元定着率(%)': 40, '獲得バッジ数': 2, '未知の指標': 999},
    daily: [
      {date: '2026-01-19', studied: '○', lessons: 1, questions: 1, correct: 0, pct: 0, retries: 0, duration_sec: 60, rule: '架空ルール', extra: 'drop-me'},
      {date: '2026-01-20', studied: '', lessons: 0, questions: 0, correct: 0, pct: 0, retries: 0, duration_sec: 0, rule: '架空ルール'},
    ],
    units: [{unit: '架空単元<b>', first_date: '2026-01-02', last_date: '2026-01-10', first_correct: 3, first_total: 5, first_pct: 60,
      lessons: 2, retried: 'あり', retry_cleared: 'なし', class: '架空分類', state: '架空状態', secret: 'drop-me'}],
    badges: [{date: '2026-01-05', badge: '架空バッジ'}],
    strengths: ['架空得意'], weaknesses: ['架空苦手'],
    ...overrides,
  };
}

function fixture(options = {}) {
  const state = {actor: {homeId: 'fixture-home-a', memberUserId: 'fixture-admin', role: 'admin'},
    configuredHome: 'fixture-home-a', sheetId: SHEET_ID, verified: 0, propertyReads: [], homeReads: [],
    opened: [], sheetNames: [], ranges: [], logs: [], capabilities: [], failure: '', ...options};
  const cell = () => state.rawCell !== undefined ? state.rawCell : JSON.stringify(state.snapshot || snapshot());
  const fail = code => { const e = new Error('private-sentinel-must-not-escape'); e.code = code; return e; };
  const context = vm.createContext({
    console: {log: (...a) => state.logs.push(a), error: (...a) => state.logs.push(a), info: (...a) => state.logs.push(a)},
    Logger: {log: (...a) => state.logs.push(a)},
    PropertiesService: {getScriptProperties: () => ({getProperty: key => {
      state.propertyReads.push(key);
      if (state.failure === 'property') throw fail('private');
      return key === 'STUDY_SAPURI_SNAPSHOT_SPREADSHEET_ID' ? state.sheetId : null;
    }})},
    SpreadsheetApp: {getActiveSpreadsheet: () => ({ getSheetByName: () => null }), openById: id => {
      state.opened.push(id);
      if (state.failure === 'open') throw fail('private');
      return {getSheetByName: name => {
        state.sheetNames.push(name);
        if (state.failure === 'nosheet') return null;
        return {getRange: a1 => { state.ranges.push(a1); return {getValue: () => cell()}; }};
      }};
    }},
    PALURU_CALENDAR_SERVICE_HOME_SECRET: 'KAZ_OS_PROGRESS_OWNER_HOME_ID',
    loadInternalCalendarSecret_: name => { state.homeReads.push(name); if (state.failure === 'home') throw fail('private'); return state.configuredHome; },
    verifyFirebaseIdToken_: token => {
      state.verified++;
      if (token !== 'fixture-token') throw fail('AUTH_TOKEN_INVALID');
      return {provider: 'firebase', providerSubject: 'fixture-subject', authTime: 1};
    },
    resolveHomeIdentity_: () => state.actor,
    getHomeMember_: () => ({...state.actor, status: 'active'}),
    isHomeMemberPolicyMatch_: () => true,
    isHomeMemberAccessRole_: () => true,
    getEffectiveMemberCapabilities_: () => ['home.read'],
    getEffectiveMemberAllowedViews_: () => ['home'],
    authorizeCapability_: (actor, capability) => { state.capabilities.push(capability); if (state.failure === 'capability') throw fail('FORBIDDEN'); },
    firebaseAuthError_: fail, homeMembershipError_: fail,
  });
  for (const name of ['gas/TransportDiagnostics.js', 'gas/Code.js', 'gas/FeatureAccessService.js', 'gas/AuthenticatedActorService.js', 'gas/StudySapuriLearningService.js']) vm.runInContext(source(name), context);
  context.firebaseAuthBindingKey_ = () => 'fixture-binding';
  context.json_ = value => JSON.parse(JSON.stringify(value));
  const request = (fields = {}, auth = {provider: 'firebase', idToken: 'fixture-token'}) =>
    context.doPost({postData: {contents: JSON.stringify({action: 'studySapuriLearning.get', auth, ...fields})}});
  return {state, context, request};
}

function denied(result, code) {
  assert.equal(result.success, false); assert.deepEqual(result.data, {});
  assert.equal(result.error.code, code); assert.equal(result.message, 'study request failed');
  assert.doesNotMatch(JSON.stringify(result), /private-sentinel|fixture-home|fixture-admin|fixture_sheet|架空/);
}

test('verified canonical-Home admin reads exactly Snapshot!A2 into an allowlisted DTO', () => {
  const {request, state} = fixture();
  const result = request();
  assert.equal(result.success, true);
  assert.equal(result.schemaVersion, 'study-sapuri-learning-1.0');
  assert.deepEqual(state.opened, [SHEET_ID]); assert.deepEqual(state.sheetNames, ['Snapshot']); assert.deepEqual(state.ranges, ['A2']);
  assert.deepEqual(state.capabilities, ['home.read']); assert.equal(state.verified, 1); assert.deepEqual(state.logs, []);
  const data = result.data;
  assert.deepEqual(Object.keys(data).sort(), ['badgeTotal', 'badges', 'daily', 'dailyTotal', 'generatedAt', 'metrics', 'period', 'strengths', 'unitTotal', 'units', 'weaknesses'].sort());
  assert.equal(data.generatedAt, null, 'no request-time or browser-time substitute for generation time');
  assert.equal('generatedFor' in data, false); assert.equal(data.period, '2026-01-01〜2026-01-20');
  assert.equal(data.metrics.studyDayRate, 60); assert.equal(data.metrics.streakDays, 0, 'zero stays zero');
  assert.equal(data.metrics.unitMasteryRate, 40); assert.equal(data.metrics.firstTryAccuracyRate, 70);
  assert.ok(!JSON.stringify(data.metrics).includes('999'), 'unknown metric names are dropped');
  assert.deepEqual(data.daily.map(d => d.date), ['2026-01-20', '2026-01-19'], 'newest first');
  assert.deepEqual(Object.keys(data.daily[0]).sort(), ['correct', 'date', 'durationSec', 'lessons', 'pct', 'questions', 'retries', 'rule', 'studied'].sort());
  assert.deepEqual(Object.keys(data.units[0]).sort(), ['className', 'firstCorrect', 'firstDate', 'firstPct', 'firstTotal', 'lastDate', 'lessons', 'retried', 'retryCleared', 'state', 'unit'].sort());
  assert.doesNotMatch(JSON.stringify(data), /drop-me|fixture-home|fixture-admin|fixture_sheet/);
});

test('missing metrics are null, never zero, and rows are bounded', () => {
  const daily = Array.from({length: 60}, (_, i) => ({date: `2025-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + i % 28).padStart(2, '0')}`, questions: 1}));
  const {request} = fixture({snapshot: snapshot({metrics: {'学習日数率(%)': null, '総合正答率(%)': '80'}, daily})});
  const data = request().data;
  assert.equal(data.metrics.studyDayRate, null); assert.equal(data.metrics.accuracyRate, null);
  assert.equal(data.metrics.badges, null); assert.equal(data.daily.length, 31); assert.equal(data.dailyTotal, 60);
  assert.equal(data.daily[0].lessons, null);
});

test('guardian, self_record and foreign-Home admins are denied before Spreadsheet or property access', () => {
  for (const actor of [
    {homeId: 'fixture-home-a', memberUserId: 'fixture-guardian', role: 'guardian'},
    {homeId: 'fixture-home-a', memberUserId: 'fixture-child', role: 'self_record'},
    {homeId: 'fixture-home-b', memberUserId: 'fixture-admin', role: 'admin'},
  ]) {
    const {request, state} = fixture({actor});
    denied(request(), 'FORBIDDEN');
    assert.deepEqual(state.opened, []); assert.deepEqual(state.propertyReads, []);
  }
});

test('invalid token and non-Firebase auth fail closed before any data access', () => {
  for (const auth of [{provider: 'firebase', idToken: 'wrong'}, {provider: 'device', idToken: 'fixture-token'}, {provider: 'firebase'}]) {
    const {request, state} = fixture();
    denied(request({}, auth), 'UNAUTHENTICATED');
    assert.deepEqual(state.opened, []); assert.deepEqual(state.propertyReads, []); assert.deepEqual(state.homeReads, []);
  }
});

test('client-supplied spreadsheet, sheet, range, member or Home overrides are rejected before auth', () => {
  for (const extra of [{spreadsheetId: 'x'}, {sheet: 'Other'}, {range: 'A1'}, {memberUserId: 'x'}, {homeId: 'x'}, {request_id: 'x'}]) {
    const {request, state} = fixture();
    denied(request(extra), 'INVALID_INPUT');
    assert.equal(state.verified, 0); assert.deepEqual(state.opened, []);
  }
});

test('there is no public GET variant', () => {
  const {context, state} = fixture();
  const result = context.doGet({parameter: {action: 'studySapuriLearning.get'}});
  assert.notEqual(result.success, true); assert.deepEqual(state.opened, []);
});

test('configuration, source and snapshot failures return bounded safe codes', () => {
  const cases = [
    [{sheetId: ''}, 'NOT_CONFIGURED'], [{sheetId: 'bad id'}, 'NOT_CONFIGURED'], [{failure: 'nosheet'}, 'NOT_CONFIGURED'],
    [{failure: 'open'}, 'SERVICE_UNAVAILABLE'], [{failure: 'home'}, 'SERVICE_UNAVAILABLE'], [{configuredHome: ''}, 'NOT_CONFIGURED'],
    [{rawCell: ''}, 'INVALID_SNAPSHOT'], [{rawCell: '{not json'}, 'INVALID_SNAPSHOT'], [{rawCell: 'x'.repeat(50001)}, 'INVALID_SNAPSHOT'],
    [{snapshot: snapshot({metrics: null})}, 'INVALID_SNAPSHOT'], [{snapshot: snapshot({daily: [{date: 'not-a-date'}]})}, 'INVALID_SNAPSHOT'],
    [{snapshot: snapshot({units: [{unit: ''}]})}, 'INVALID_SNAPSHOT'],
  ];
  for (const [options, code] of cases) {
    const {request, state} = fixture(options);
    denied(request(), code); assert.deepEqual(state.logs, []);
  }
});

test('scopes are not broadened and the route is single and POST-only', () => {
  const manifest = JSON.parse(source('gas/appsscript.json'));
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/spreadsheets'));
  assert.equal(manifest.oauthScopes.length, 7);
  const code = source('gas/Code.js');
  assert.equal((code.match(/studySapuriLearning\.get/g) || []).length, 1);
  const service = source('gas/StudySapuriLearningService.js');
  assert.doesNotMatch(service, /console\.|Logger\.|setValue|appendRow|CacheService|getActiveSpreadsheet/);
});
