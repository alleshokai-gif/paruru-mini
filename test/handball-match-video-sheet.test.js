'use strict';
// kaz-context#540 Sheet canonical source. Invented fixtures only: no real video,
// school, family, sheet or LINE data. Provider IDs are syntax-only and never fetched.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = name => fs.readFileSync(path.join(root, name), 'utf8');
const HEADERS = ['動画ID', 'URL', 'タイトル', '試合日', '大会', '対戦相手', '注記', '既存ID'];
const TOKEN = 'fixture-write-token-0123456789abcdef-0123';
const vid = n => ('Fx' + String(n).padStart(9, '0')).slice(0, 11);
const legacy = 'hv_' + 'a'.repeat(32);

function makeSheet(values) {
  const state = {values: values.map(r => r.slice()), formats: [], writes: 0};
  const sheet = {
    getLastRow: () => state.values.length,
    getRange: (row, col, rows, cols) => {
      const range = {
        getDisplayValues: () => state.values.slice(row - 1, row - 1 + rows).map(r => Array.from({length: cols}, (_, i) => r[col - 1 + i] === undefined ? '' : String(r[col - 1 + i]))),
        setValues: v => { state.writes++; v.forEach((r, i) => { state.values[row - 1 + i] = r.slice(); }); return range; },
        setNumberFormat: f => { state.formats.push([row, rows, f]); return range; },
        setFontWeight: () => range,
      };
      return range;
    },
    setName: name => { state.name = name; }, setFrozenRows: n => { state.frozen = n; },
  };
  return {sheet, state};
}

function fixture(options = {}) {
  const state = {props: {HANDBALL_VIDEO_CATALOG_FILE_ID: 'fixture_legacy_json_file', ...(options.props || {})},
    sharing: 'PRIVATE', mime: 'application/vnd.google-apps.spreadsheet', secretFetches: [], driveReads: [], created: [],
    moved: [], setProps: [], token: TOKEN, home: 'fixture-home-a', ...options};
  const sheets = {};
  if (options.sheetValues) sheets.fixture_sheet_id_000000001 = makeSheet(options.sheetValues);
  state.sheets = sheets;
  const fail = code => { const e = new Error('private-sentinel'); e.code = code; return e; };
  const context = vm.createContext({
    console: {log: () => {}, error: () => {}},
    PropertiesService: {getScriptProperties: () => ({
      getProperty: key => Object.prototype.hasOwnProperty.call(state.props, key) ? state.props[key] : null,
      setProperty: (key, value) => { state.setProps.push(key); state.props[key] = value; },
    })},
    LockService: {getScriptLock: () => ({tryLock: () => true, releaseLock: () => {}})},
    DriveApp: {Access: {PRIVATE: 'PRIVATE'}, getFileById: id => {
      state.driveReads.push(id);
      if (id === 'fixture_legacy_json_file') return {getParents: () => { let done = false; return {hasNext: () => !done, next: () => { done = true; return {fixtureFolder: true}; }}; }};
      if (!sheets[id]) throw fail('missing');
      return {isTrashed: () => false, getSharingAccess: () => state.sharing, getMimeType: () => state.mime, moveTo: f => state.moved.push([id, !!f.fixtureFolder])};
    }},
    SpreadsheetApp: {
      openById: id => ({getSheetByName: name => name === '動画' && sheets[id] ? sheets[id].sheet : null}),
      create: title => { const id = 'fixture_sheet_id_000000001'; sheets[id] = makeSheet([]); state.created.push(title);
        return {getId: () => id, getSheets: () => [sheets[id].sheet]}; },
      flush: () => {},
    },
    Utilities: {
      DigestAlgorithm: {MD5: 'md5'}, Charset: {UTF_8: 'utf8'},
      computeDigest: (alg, text) => [...crypto.createHash('md5').update(text, 'utf8').digest()].map(b => (b > 127 ? b - 256 : b)),
      base64Decode: value => [...Buffer.from(value, 'base64')],
      newBlob: bytes => ({getDataAsString: () => Buffer.from(bytes).toString('utf8')}),
    },
    ScriptApp: {getOAuthToken: () => 'synthetic-oauth'},
    UrlFetchApp: {fetch: url => {
      state.secretFetches.push(url.replace(/^.*secrets\/([^/]+)\/.*$/, '$1'));
      return {getResponseCode: () => 200, getContentText: () => JSON.stringify({payload: {data: Buffer.from(state.token).toString('base64')}})};
    }},
    PALURU_CALENDAR_SERVICE_HOME_SECRET: 'KAZ_OS_PROGRESS_OWNER_HOME_ID',
    loadInternalCalendarSecret_: () => state.home,
    resolveHandballVideoReadActor_: () => ({homeId: 'fixture-home-a', memberUserId: 'fixture-member'}),
    json_: value => JSON.parse(JSON.stringify(value)),
  });
  vm.runInContext(source('gas/InternalCalendarApi.js'), context);
  context.loadInternalCalendarSecret_ = () => state.home;
  for (const name of ['gas/HandballMatchVideoService.js', 'gas/HandballMatchVideoSheet.js', 'gas/HandballMatchVideoSheetWriter.js']) vm.runInContext(source(name), context);
  const list = () => context.handballMatchVideos_({action: 'listHandballMatchVideos', auth: {}});
  const append = (fields = {}) => context.handballVideoAppendInternal_({action: 'handballVideoAppendInternal', internalToken: TOKEN, ...fields});
  return {state, context, list, append};
}

const sampleSheet = () => [HEADERS,
  [vid(1), '', '架空チーム 練習試合 前半', '2026-03-01', '練習試合', '架空東高', '', legacy],
  [vid(2), 'https://youtu.be/' + vid(2), '架空チーム 練習試合 後半', '2026/3/1', '練習試合', '架空東高', '', ''],
  [vid(3), '', '架空チーム 紅白戦', '2026-04-02', '紅白戦', '紅白戦', '', ''],
  [vid(4), '', '架空チーム 表彰式', '2026-02-10', '架空大会', '', '表彰式', ''],
  [vid(5), '', '架空チーム 練習試合', '2026-04-02', '練習試合', '架空西高', '学校名要確認', ''],
  [vid(6), '', '架空チーム 未分類', '', '', '', '', ''],
  [vid(7), '', '架空チーム 大会なし', '2026-01-05', '', '架空北高', '', ''],
];

test('configured Sheet is the only catalog source and maps into the existing UI payload', () => {
  const {list, state} = fixture({props: {HANDBALL_VIDEO_SHEET_ID: 'fixture_sheet_id_000000001'}, sheetValues: sampleSheet()});
  const result = list();
  assert.equal(result.success, true);
  assert.deepEqual(state.driveReads, ['fixture_sheet_id_000000001']); // legacy JSON never read
  const items = result.data.linkCatalog.items;
  assert.equal(items.length, 7);
  assert.equal(result.data.total, 7);
  assert.match(result.data.catalogRevision, /^hc_[0-9a-f]{32}$/);
  // Newest first, stable within a day (sheet order), undated last.
  assert.deepEqual(items.map(i => i.playedOn), ['2026-04-02', '2026-04-02', '2026-03-01', '2026-03-01', '2026-02-10', '2026-01-05', '']);
  assert.deepEqual(items.map(i => i.title.replace('架空チーム ', '')), ['紅白戦', '練習試合', '練習試合 前半', '練習試合 後半', '表彰式', '大会なし', '未分類']);
  const byTitle = Object.fromEntries(items.map(i => [i.title, i]));
  assert.equal(byTitle['架空チーム 練習試合 前半'].id, legacy); // existing ID kept for compatibility
  assert.equal(byTitle['架空チーム 紅白戦'].matchLabel, '紅白戦');
  assert.equal(byTitle['架空チーム 練習試合'].matchLabel, 'vs架空西高（学校名要確認）');
  assert.equal(byTitle['架空チーム 表彰式'].matchLabel, null);
  assert.equal(byTitle['架空チーム 表彰式'].classificationStatus, 'tournament_only');
  assert.equal(byTitle['架空チーム 未分類'].classificationStatus, 'unclassified');
  assert.equal(byTitle['架空チーム 大会なし'].tournamentLabel, '大会未設定');
  assert.equal(byTitle['架空チーム 練習試合 前半'].matchId, byTitle['架空チーム 練習試合 後半'].matchId);
  assert.equal(byTitle['架空チーム 練習試合 後半'].watchUrl, 'https://www.youtube.com/watch?v=' + vid(2));
  assert.equal(result.data.linkCatalog.diagnostics.sheetInvalidRows, 0);
});

test('bad or duplicate rows are isolated and counted instead of hiding the whole list', () => {
  const values = sampleSheet();
  values.push([vid(8), '', '=IMPORTXML("x")', '2026-05-01', '練習試合', '架空南高', '', '']);
  values.push([vid(9), '', 'see https://example.invalid', '2026-05-01', '練習試合', '架空南高', '', '']);
  values.push([vid(10), '', '日付不正', '2026-02-30', '練習試合', '架空南高', '', '']);
  values.push(['short', '', 'ID不正', '2026-05-01', '', '', '', '']);
  values.push([vid(11), 'https://youtu.be/' + vid(12), 'URL不一致', '2026-05-01', '', '', '', '']);
  values.push([vid(1), '', '重複', '2026-05-01', '', '', '', '']);
  values.push(['', '', '', '', '', '', '', '']);
  const {list} = fixture({props: {HANDBALL_VIDEO_SHEET_ID: 'fixture_sheet_id_000000001'}, sheetValues: values});
  const result = list();
  assert.equal(result.success, true);
  assert.equal(result.data.linkCatalog.items.length, 7);
  assert.equal(result.data.linkCatalog.diagnostics.sheetInvalidRows, 5);
  assert.equal(result.data.linkCatalog.diagnostics.sheetDuplicateRows, 1);
  assert.doesNotMatch(JSON.stringify(result), /IMPORTXML|example\.invalid/);
});

test('wrong header, shared link, wrong file type or bad sheet ID fail closed', () => {
  for (const options of [
    {sheetValues: [['動画', 'URL'], [vid(1)]]},
    {sheetValues: sampleSheet(), sharing: 'ANYONE_WITH_LINK'},
    {sheetValues: sampleSheet(), mime: 'application/json'},
    {sheetValues: sampleSheet(), props: {HANDBALL_VIDEO_SHEET_ID: 'bad id'}},
  ]) {
    const f = fixture({props: {HANDBALL_VIDEO_SHEET_ID: 'fixture_sheet_id_000000001', ...(options.props || {})}, ...options});
    const result = f.list();
    assert.equal(result.success, false);
    assert.equal(result.error.code, 'CONFIGURATION_ERROR');
  }
});

test('append API rejects missing, short or wrong tokens before any sheet access', () => {
  for (const internalToken of [undefined, '', 'short', 'x'.repeat(40)]) {
    const f = fixture({props: {HANDBALL_VIDEO_SHEET_ID: 'fixture_sheet_id_000000001'}, sheetValues: [HEADERS]});
    const result = f.context.handballVideoAppendInternal_({action: 'handballVideoAppendInternal', internalToken, rows: [{videoId: vid(1), title: '架空'}]});
    assert.equal(result.success, false); assert.equal(result.error.code, 'UNAUTHORIZED');
    assert.deepEqual(f.state.driveReads, []);
    assert.ok(f.state.secretFetches.every(name => name === 'PALURU_HANDBALL_VIDEO_WRITE_TOKEN'));
  }
  const f = fixture();
  assert.equal(f.context.handballVideoAppendInternal_({action: 'handballVideoAppendInternal', internalToken: TOKEN, rows: [], extra: 1}).error.code, 'INVALID_INPUT');
});

test('one invalid row rejects the whole request with its index and writes nothing', () => {
  const f = fixture({props: {HANDBALL_VIDEO_SHEET_ID: 'fixture_sheet_id_000000001'}, sheetValues: [HEADERS]});
  for (const bad of [{videoId: 'short', title: 'a'}, {videoId: vid(2), title: '=1+1'}, {videoId: vid(2), title: 'x', playedOn: '2026-13-01'},
    {videoId: vid(2), title: 'x', extra: 'y'}, {videoId: vid(2), title: 'x', legacyId: 'hv_bad'}, {videoId: vid(1), title: 'dup'}]) {
    const result = f.append({rows: [{videoId: vid(1), title: '架空 正常'}, bad]});
    assert.equal(result.success, false); assert.equal(result.error.code, 'INVALID_INPUT'); assert.equal(result.error.rowIndex, 1);
  }
  assert.equal(f.state.sheets.fixture_sheet_id_000000001.state.writes, 0);
});

test('append skips existing video IDs, writes plain text cells and reads back through the UI loader', () => {
  const f = fixture({props: {HANDBALL_VIDEO_SHEET_ID: 'fixture_sheet_id_000000001'}, sheetValues: sampleSheet()});
  const result = f.append({rows: [
    {videoId: vid(1), title: '既存と同じID'},
    {videoId: vid(20), title: '架空チーム 新規①', playedOn: '2026-06-01', tournament: '練習試合', opponent: '架空中央高', note: '学校名要確認'},
    {videoId: vid(21), title: '架空チーム 新規②', playedOn: '2026/6/1', tournament: '練習試合', opponent: '架空中央高', note: '学校名要確認'},
  ]});
  assert.equal(result.success, true);
  assert.equal(result.data.appended, 2);
  assert.deepEqual(result.data.skipped, [vid(1)]);
  assert.equal(result.data.total, 9);
  const sheet = f.state.sheets.fixture_sheet_id_000000001.state;
  assert.deepEqual([...sheet.values[9]], [vid(21), 'https://www.youtube.com/watch?v=' + vid(21), '架空チーム 新規②', '2026-06-01', '練習試合', '架空中央高', '学校名要確認', '']);
  assert.ok(sheet.formats.some(([, , format]) => format === '@'));
  const again = f.append({rows: [{videoId: vid(20), title: '架空チーム 新規①'}]});
  assert.equal(again.data.appended, 0); assert.equal(again.data.total, 9);
  const listed = f.list().data.linkCatalog.items;
  assert.equal(listed[0].title, '架空チーム 新規①');
  assert.equal(listed[0].matchLabel, 'vs架空中央高（学校名要確認）');
});

test('dryRun validates and counts without writing or creating anything', () => {
  const f = fixture({props: {HANDBALL_VIDEO_SHEET_ID: 'fixture_sheet_id_000000001'}, sheetValues: sampleSheet()});
  const result = f.append({dryRun: true, rows: [{videoId: vid(1), title: 'a'}, {videoId: vid(30), title: '架空'}]});
  assert.deepEqual(result.data, {dryRun: true, sheetConfigured: true, wouldAppend: 1, skipped: [vid(1)]});
  assert.equal(f.state.sheets.fixture_sheet_id_000000001.state.writes, 0);
  const empty = fixture();
  assert.deepEqual(empty.append({dryRun: true, createSheetIfMissing: true, rows: [{videoId: vid(30), title: '架空'}]}).data,
    {dryRun: true, sheetConfigured: false, wouldAppend: 1, skipped: []});
  assert.deepEqual(empty.state.created, []); assert.deepEqual(empty.state.setProps, []);
});

test('first append creates the private Sheet beside the legacy JSON only when asked', () => {
  const none = fixture();
  assert.equal(none.append({rows: [{videoId: vid(40), title: '架空'}]}).error.code, 'NOT_CONFIGURED');
  assert.deepEqual(none.state.created, []);
  const f = fixture();
  const result = f.append({createSheetIfMissing: true, rows: [{videoId: vid(40), title: '架空 初回', playedOn: '2026-07-01', tournament: '練習試合', opponent: '架空東高'}]});
  assert.equal(result.success, true);
  assert.equal(result.data.sheetCreated, true); assert.equal(result.data.appended, 1); assert.equal(result.data.total, 1);
  assert.deepEqual(f.state.created, ['PALURU ハンドボール動画リスト']);
  assert.deepEqual(f.state.moved, [['fixture_sheet_id_000000001', true]]);
  assert.deepEqual(f.state.setProps, ['HANDBALL_VIDEO_SHEET_ID']);
  const sheet = f.state.sheets.fixture_sheet_id_000000001.state;
  assert.deepEqual([...sheet.values[0]], HEADERS); assert.equal(sheet.name, '動画'); assert.equal(sheet.frozen, 1);
  // Later reads go to the Sheet; the legacy JSON is not written by anyone here.
  assert.equal(f.list().data.linkCatalog.items.length, 1);
  assert.doesNotMatch(source('gas/HandballMatchVideoSheetWriter.js'), /setContent|setSharing|addEditor|addViewer|removeFile|setTrashed/);
});

test('append action is POST-only routed and the read-only service still never writes', () => {
  const code = source('gas/Code.js');
  const doGet = code.slice(code.indexOf('function doGet('), code.indexOf('function doPost('));
  assert.doesNotMatch(doGet, /handballVideoAppendInternal/);
  assert.match(code, /action === 'handballVideoAppendInternal'\) \{\s*return handballVideoAppendInternal_\(body\);/);
  for (const name of ['gas/HandballMatchVideoService.js', 'gas/HandballMatchVideoSheet.js']) {
    assert.doesNotMatch(source(name), /setValues|setProperty|setContent|appendRow|deleteRow|CacheService|Logger\./);
  }
});
