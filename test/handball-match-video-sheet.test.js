'use strict';
// kaz-context#540 Sheet canonical source (read-only in PALURU). Invented fixtures only:
// no real video, school, family, sheet or LINE data. Provider IDs are syntax-only.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = name => fs.readFileSync(path.join(root, name), 'utf8');
const HEADERS = ['動画ID', 'URL', 'タイトル', '試合日', '大会', '対戦相手', '注記', '既存ID'];
const TITLE = 'PALURU ハンドボール動画リスト';
const vid = n => ('Fx' + String(n).padStart(9, '0')).slice(0, 11);
const legacy = 'hv_' + 'a'.repeat(32);
const iter = list => { let i = 0; return {hasNext: () => i < list.length, next: () => list[i++]}; };

function fixture(options = {}) {
  const state = {driveReads: [], byName: [], sharing: 'PRIVATE', mime: 'application/vnd.google-apps.spreadsheet',
    legacyItems: [], ...options};
  const sheetFile = id => ({getId: () => id, isTrashed: () => false, getMimeType: () => state.mime,
    getSharingAccess: () => state.sharing});
  const sheets = {};
  (options.sheets || (options.values ? [options.values] : [])).forEach((values, i) => { sheets['fixture_sheet_id_00000000' + i] = values; });
  const folder = {getFilesByName: name => { state.byName.push(name); return iter(name === TITLE ? Object.keys(sheets).map(sheetFile) : []); }};
  const legacyJson = JSON.stringify({schemaVersion: 1, revision: 'hc_' + 'b'.repeat(32), homeBinding: 'configured_home', items: state.legacyItems});
  const context = vm.createContext({
    PropertiesService: {getScriptProperties: () => ({getProperty: key => key === 'HANDBALL_VIDEO_CATALOG_FILE_ID' ? 'fixture_legacy_json_file' : null})},
    DriveApp: {Access: {PRIVATE: 'PRIVATE'}, getFileById: id => {
      state.driveReads.push(id);
      if (id === 'fixture_legacy_json_file') return {getParents: () => iter(options.noParent ? [] : [folder]),
        isTrashed: () => false, getSharingAccess: () => 'PRIVATE', getMimeType: () => 'application/json',
        getSize: () => Buffer.byteLength(legacyJson), getBlob: () => ({getBytes: () => [...Buffer.from(legacyJson)], getDataAsString: () => legacyJson})};
      if (!sheets[id]) throw new Error('missing');
      return sheetFile(id);
    }},
    SpreadsheetApp: {openById: id => ({getSheetByName: name => {
      const tab = name === '動画' ? sheets[id] : name === '対戦相手よみ' ? options.readingTab : undefined;
      return !tab ? null : {
        getLastRow: () => tab.length,
        getLastColumn: () => Math.max(...tab.map(r => r.length)),
        getRange: (r, c, rows, cols) => ({getDisplayValues: () => tab.slice(r - 1, r - 1 + rows)
          .map(row => Array.from({length: cols}, (_, i) => row[c - 1 + i] === undefined ? '' : String(row[c - 1 + i])))}),
      };
    }})},
    Utilities: {DigestAlgorithm: {MD5: 'md5'}, Charset: {UTF_8: 'utf8'},
      computeDigest: (alg, text) => [...crypto.createHash('md5').update(text, 'utf8').digest()].map(b => (b > 127 ? b - 256 : b))},
    loadInternalCalendarSecret_: () => 'fixture-home-a',
    PALURU_CALENDAR_SERVICE_HOME_SECRET: 'KAZ_OS_PROGRESS_OWNER_HOME_ID',
    resolveHandballVideoReadActor_: () => ({homeId: 'fixture-home-a', memberUserId: 'fixture-member'}),
    json_: value => JSON.parse(JSON.stringify(value)),
  });
  for (const name of ['gas/HandballMatchVideoService.js', 'gas/HandballMatchVideoSheet.js']) vm.runInContext(source(name), context);
  const list = () => context.handballMatchVideos_({action: 'listHandballMatchVideos', auth: {}});
  return {state, list};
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

test('Sheet beside the legacy JSON is the only source and maps into the existing UI payload', () => {
  const {list, state} = fixture({values: sampleSheet()});
  const result = list();
  assert.equal(result.success, true);
  assert.deepEqual(state.byName, [TITLE]);
  assert.deepEqual(state.driveReads, ['fixture_legacy_json_file', 'fixture_sheet_id_000000000']);
  const items = result.data.linkCatalog.items;
  assert.equal(items.length, 7);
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

test('columns are read by header name: reordered, missing optional and extra columns work', () => {
  const values = [['メモ', 'タイトル', '動画ID', '試合日', '大会'],
    ['自由記述', '架空 A', vid(1), '2026-05-01', '練習試合'],
    ['', '架空 B', vid(2), '2026-05-02', '']];
  const {list} = fixture({values});
  const items = list().data.linkCatalog.items;
  assert.deepEqual(items.map(i => [i.title, i.tournamentLabel, i.matchLabel]), [['架空 B', null, null], ['架空 A', '練習試合', null]]);
  for (const bad of [[['動画ID', 'URL'], [vid(1), '']], [['タイトル', '動画ID', '動画ID'], ['a', vid(1), vid(1)]]]) {
    const result = fixture({values: bad}).list();
    assert.equal(result.success, false); assert.equal(result.error.code, 'CONFIGURATION_ERROR');
  }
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
  const result = fixture({values}).list();
  assert.equal(result.success, true);
  assert.equal(result.data.linkCatalog.items.length, 7);
  assert.equal(result.data.linkCatalog.diagnostics.sheetInvalidRows, 5);
  assert.equal(result.data.linkCatalog.diagnostics.sheetDuplicateRows, 1);
  assert.doesNotMatch(JSON.stringify(result), /IMPORTXML|example\.invalid/);
});

test('shared link or two same-name Sheets fail closed; a same-name non-Sheet file is ignored', () => {
  assert.equal(fixture({values: sampleSheet(), mime: 'application/json'}).list().success, true); // legacy JSON (empty) served
  for (const options of [{values: sampleSheet(), sharing: 'ANYONE_WITH_LINK'}, {sheets: [sampleSheet(), sampleSheet()]}]) {
    const result = fixture(options).list();
    assert.equal(result.success, false); assert.equal(result.error.code, 'CONFIGURATION_ERROR');
  }
});

test('until the Sheet exists the legacy JSON backup is still served unchanged', () => {
  const item = {id: legacy, tournamentId: null, tournamentLabel: null, matchId: null, matchLabel: null,
    title: '架空 旧カタログ', playedOn: '2026-01-01', publishedOn: '', youtubeUrl: 'https://www.youtube.com/watch?v=' + vid(1)};
  for (const options of [{legacyItems: [item]}, {legacyItems: [item], noParent: true}]) {
    const {list, state} = fixture(options);
    const result = list();
    assert.equal(result.success, true);
    assert.deepEqual(result.data.linkCatalog.items.map(i => i.title), ['架空 旧カタログ']);
    assert.equal(result.data.catalogRevision, 'hc_' + 'b'.repeat(32));
    assert.deepEqual(state.driveReads, ['fixture_legacy_json_file']);
  }
});

test('optional 対戦相手よみ tab attaches confirmed readings by opponent; others stay null and are counted', () => {
  // Synthetic opponents and readings only.
  const readingTab = [['よみ', '対戦相手', '備考'],
    ['かくうひがし', '架空東高', ''],
    ['かくうにし', '架空西高', ''], ['べつのよみ', '架空西高', ''],   // conflicting -> dropped
    ['カクウキタ', '架空北高', ''],                                     // not hiragana -> invalid
    ['', '', ''],
  ];
  const {list} = fixture({values: sampleSheet(), readingTab});
  const data = list().data;
  const byTitle = Object.fromEntries(data.linkCatalog.items.map(i => [i.title.replace('架空チーム ', ''), i.opponentReading]));
  assert.equal(byTitle['練習試合 前半'], 'かくうひがし');
  assert.equal(byTitle['練習試合 後半'], 'かくうひがし');
  assert.equal(byTitle['練習試合'], null, 'conflicting readings are not guessed');
  assert.equal(byTitle['大会なし'], null, 'invalid reading is not used');
  assert.equal(byTitle['紅白戦'], null);
  const d = data.linkCatalog.diagnostics;
  assert.deepEqual([d.readingInvalidRows, d.readingConflicts, d.opponentsWithoutReading], [1, 1, 2]);
  const without = fixture({values: sampleSheet()}).list().data;
  assert.equal(without.linkCatalog.items.length, 7);
  assert.ok(without.linkCatalog.items.every(i => i.opponentReading === null), 'no tab = no readings, list unchanged');
  assert.notEqual(without.catalogRevision, data.catalogRevision, 'reading changes refresh the revision');
});

test('PALURU stays read-only: no writer, internal write route or new credential', () => {
  assert.equal(fs.existsSync(path.join(root, 'gas/HandballMatchVideoSheetWriter.js')), false);
  assert.doesNotMatch(source('gas/Code.js'), /handballVideoAppendInternal|HANDBALL_VIDEO_WRITE/);
  for (const name of ['gas/HandballMatchVideoService.js', 'gas/HandballMatchVideoSheet.js']) {
    assert.doesNotMatch(source(name), /setValues|setValue\(|appendRow|deleteRow|insertSheet|setProperty|setContent|setSharing|addEditor|SpreadsheetApp\.create|searchFiles|getFoldersByName|CacheService|Logger\.|secretmanager/);
  }
});
