// kaz-context#540: internal append-only API for the family video Sheet.
// Same shape as calendarContextInternal: POST only, dedicated token kept only in
// GCP Secret Manager (never in GAS properties or Git), no family/actor data echoed.
// Appends new videos, skips existing video IDs, never edits or deletes rows.
const HANDBALL_VIDEO_WRITE_SECRET = 'PALURU_HANDBALL_VIDEO_WRITE_TOKEN';
const HANDBALL_VIDEO_WRITE_SCHEMA = 'handball-video-append-1.0';
const HANDBALL_VIDEO_WRITE_MAX_ROWS = 100;
const HANDBALL_VIDEO_SHEET_TITLE = 'PALURU ハンドボール動画リスト';

function handballVideoAppendInternal_(body) {
  try {
    if (!handballVideoKeys_(body, ['action', 'internalToken', 'rows', 'createSheetIfMissing', 'dryRun'])
        || body.action !== 'handballVideoAppendInternal') throw handballVideoError_('INVALID_INPUT');
    handballVideoWriteAuthenticate_(body.internalToken);
    const cells = handballVideoWriteRows_(body.rows);
    const homeId = handballVideoWriteHome_();
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) throw handballVideoError_('SERVICE_UNAVAILABLE');
    try {
      const properties = PropertiesService.getScriptProperties();
      let sheetId = properties.getProperty(HANDBALL_VIDEO_SHEET_PROPERTY);
      let sheetCreated = false;
      if (!sheetId) {
        if (body.createSheetIfMissing !== true || body.dryRun === true) {
          if (body.dryRun === true) return handballVideoWriteResult_({ dryRun: true, sheetConfigured: false, wouldAppend: cells.length, skipped: [] });
          throw handballVideoError_('NOT_CONFIGURED');
        }
        sheetId = handballVideoCreateSheet_(properties);
        sheetCreated = true;
      }
      const sheet = handballVideoOpenSheet_(sheetId);
      const lastRow = sheet.getLastRow();
      const existing = Object.create(null);
      if (lastRow > 1) sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues().forEach(function(row) { existing[String(row[0]).trim()] = true; });
      const fresh = [], skipped = [];
      cells.forEach(function(row) {
        if (existing[row[0]]) { skipped.push(row[0]); return; }
        existing[row[0]] = true;
        fresh.push(row);
      });
      if (lastRow - 1 + fresh.length > HANDBALL_VIDEO_MAX_ITEMS) throw handballVideoError_('INVALID_INPUT');
      if (body.dryRun === true) {
        return handballVideoWriteResult_({ dryRun: true, sheetConfigured: true, wouldAppend: fresh.length, skipped: skipped });
      }
      if (fresh.length) {
        const range = sheet.getRange(lastRow + 1, 1, fresh.length, HANDBALL_VIDEO_SHEET_HEADERS.length);
        range.setNumberFormat('@');
        range.setValues(fresh);
        SpreadsheetApp.flush();
      }
      // Read back through the same loader the family UI uses.
      const catalog = handballVideoLoadSheetCatalog_(sheetId, homeId);
      return handballVideoWriteResult_({ dryRun: false, sheetCreated: sheetCreated, appended: fresh.length,
        skipped: skipped, total: catalog.items.length, catalogRevision: catalog.revision, warnings: catalog.warnings });
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    const safe = ['UNAUTHORIZED', 'INVALID_INPUT', 'NOT_CONFIGURED', 'CONFIGURATION_ERROR', 'SERVICE_UNAVAILABLE'];
    const code = safe.indexOf(error && error.code) >= 0 ? error.code : 'SERVICE_UNAVAILABLE';
    const errorBody = { code: code };
    if (code === 'INVALID_INPUT' && Number.isInteger(error.rowIndex)) errorBody.rowIndex = error.rowIndex;
    return json_({ success: false, schemaVersion: HANDBALL_VIDEO_WRITE_SCHEMA, data: {}, error: errorBody });
  }
}

function handballVideoWriteResult_(data) {
  return json_({ success: true, schemaVersion: HANDBALL_VIDEO_WRITE_SCHEMA, data: data, error: null });
}

function handballVideoWriteSecret_(name) {
  let response;
  try {
    response = UrlFetchApp.fetch('https://secretmanager.googleapis.com/v1/projects/paluru-bus/secrets/' + name + '/versions/latest:access', {
      method: 'get', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  } catch (_) { throw handballVideoError_('UNAUTHORIZED'); }
  if (response.getResponseCode() !== 200) throw handballVideoError_('UNAUTHORIZED');
  try {
    const encoded = JSON.parse(response.getContentText()).payload.data;
    return Utilities.newBlob(Utilities.base64Decode(encoded)).getDataAsString();
  } catch (_) { throw handballVideoError_('UNAUTHORIZED'); }
}

function handballVideoWriteAuthenticate_(providedToken) {
  // Fail before any secret fetch for malformed input; never reuse calendar/OS tokens.
  if (typeof providedToken !== 'string' || providedToken.length < 32 || providedToken.length > 256) throw handballVideoError_('UNAUTHORIZED');
  const expected = handballVideoWriteSecret_(HANDBALL_VIDEO_WRITE_SECRET);
  if (typeof expected !== 'string' || expected.length < 32 || !constantTimeEqualsCalendar_(expected, providedToken)) throw handballVideoError_('UNAUTHORIZED');
}

function handballVideoWriteHome_() {
  let homeId;
  try { homeId = loadInternalCalendarSecret_(PALURU_CALENDAR_SERVICE_HOME_SECRET); }
  catch (_) { throw handballVideoError_('SERVICE_UNAVAILABLE'); }
  if (typeof homeId !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(homeId)) throw handballVideoError_('CONFIGURATION_ERROR');
  return homeId;
}

// Request rows -> sheet cells. Any invalid row rejects the whole request (nothing written).
function handballVideoWriteRows_(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > HANDBALL_VIDEO_WRITE_MAX_ROWS) throw handballVideoError_('INVALID_INPUT');
  const seen = Object.create(null);
  return rows.map(function(row, index) {
    const invalid = function() { const error = handballVideoError_('INVALID_INPUT'); error.rowIndex = index; return error; };
    if (!handballVideoKeys_(row, ['videoId', 'title', 'playedOn', 'tournament', 'opponent', 'note', 'legacyId'])) throw invalid();
    const text = function(key) {
      const value = row[key];
      if (value === undefined || value === null) return '';
      if (typeof value !== 'string') throw invalid();
      return value.trim();
    };
    const cells = [text('videoId'), '', text('title'), text('playedOn'), text('tournament'), text('opponent'), text('note'), text('legacyId')];
    try {
      const item = handballVideoSheetItem_(cells);
      cells[1] = item.youtubeUrl;
      cells[3] = item.playedOn;
      handballVideoCatalog_({ schemaVersion: 1, revision: 'hc_' + '0'.repeat(32), homeBinding: 'configured_home', items: [item] }, 'validation-home');
    } catch (_) { throw invalid(); }
    if (seen[cells[0]]) throw invalid();
    seen[cells[0]] = true;
    return cells;
  });
}

// One-time bootstrap: create the private Sheet beside the legacy JSON (same family
// folder), owned by the deploying account. No sharing change, no public link.
function handballVideoCreateSheet_(properties) {
  const legacyId = properties.getProperty('HANDBALL_VIDEO_CATALOG_FILE_ID');
  if (typeof legacyId !== 'string' || !/^[A-Za-z0-9_-]{10,128}$/.test(legacyId)) throw handballVideoError_('NOT_CONFIGURED');
  const parents = DriveApp.getFileById(legacyId).getParents();
  if (!parents.hasNext()) throw handballVideoError_('NOT_CONFIGURED');
  const folder = parents.next();
  const spreadsheet = SpreadsheetApp.create(HANDBALL_VIDEO_SHEET_TITLE);
  const file = DriveApp.getFileById(spreadsheet.getId());
  file.moveTo(folder);
  const sheet = spreadsheet.getSheets()[0];
  sheet.setName(HANDBALL_VIDEO_SHEET_NAME);
  sheet.getRange(1, 1, HANDBALL_VIDEO_MAX_ITEMS + 1, HANDBALL_VIDEO_SHEET_HEADERS.length).setNumberFormat('@');
  sheet.getRange(1, 1, 1, HANDBALL_VIDEO_SHEET_HEADERS.length).setValues([HANDBALL_VIDEO_SHEET_HEADERS.slice()]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  SpreadsheetApp.flush();
  if (file.getSharingAccess() !== DriveApp.Access.PRIVATE) throw handballVideoError_('CONFIGURATION_ERROR');
  properties.setProperty(HANDBALL_VIDEO_SHEET_PROPERTY, spreadsheet.getId());
  return spreadsheet.getId();
}
