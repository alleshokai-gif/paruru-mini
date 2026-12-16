// kaz-context#540: the private family Google Sheet is the single canonical video list.
// PALURU only reads it; family agents (くろべー/ぷるる) edit the Sheet directly with their
// existing Sheets access. Rows are mapped into the existing catalog schema and validated by
// handballVideoCatalog_, so the UI and its three views keep the same payload.
// Columns are read by header name (order-independent, extra columns ignored).
// Never put real rows, sheet IDs or video IDs in Git.
const HANDBALL_VIDEO_SHEET_TITLE = 'PALURU ハンドボール動画リスト';
const HANDBALL_VIDEO_SHEET_NAME = '動画';
const HANDBALL_VIDEO_SHEET_HEADERS = Object.freeze(['動画ID', 'URL', 'タイトル', '試合日', '大会', '対戦相手', '注記', '既存ID']);
const HANDBALL_VIDEO_SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const HANDBALL_VIDEO_UNSET_TOURNAMENT = '大会未設定';
const HANDBALL_VIDEO_INTRA_SQUAD = '紅白戦';
// Optional tab in the same private Sheet: confirmed hiragana readings of opponents, so the
// opponent list follows あいうえお order. One row per opponent (header 対戦相手 / よみ),
// written by family agents like the video rows. Opponents without a confirmed reading are
// never guessed; the UI lists them after the read ones.
const HANDBALL_VIDEO_READING_SHEET_NAME = '対戦相手よみ';
const HANDBALL_VIDEO_READING_HEADERS = Object.freeze(['対戦相手', 'よみ']);

function handballVideoOpponentKey_(value) {
  return String(value === undefined || value === null ? '' : value).normalize('NFKC').replace(/\s+/g, '');
}

// Pure: reading tab values -> { key: reading }. Invalid rows and conflicting duplicates
// are dropped and counted; a missing or malformed tab only means "no readings".
function handballVideoReadingMap_(values) {
  const readings = Object.create(null), conflicts = Object.create(null);
  const warnings = { readingInvalidRows: 0, readingConflicts: 0 };
  if (!Array.isArray(values) || !values.length || !Array.isArray(values[0])) return { readings: readings, warnings: warnings };
  const header = values[0].map(function(cell) { return String(cell === undefined || cell === null ? '' : cell).trim(); });
  const positions = HANDBALL_VIDEO_READING_HEADERS.map(function(name) {
    const first = header.indexOf(name);
    return first >= 0 && header.indexOf(name, first + 1) < 0 ? first : -1;
  });
  if (positions[0] < 0 || positions[1] < 0) return { readings: readings, warnings: warnings };
  values.slice(1, HANDBALL_VIDEO_MAX_ITEMS + 1).forEach(function(cells) {
    const rawName = String(cells[positions[0]] === undefined || cells[positions[0]] === null ? '' : cells[positions[0]]).trim();
    const reading = String(cells[positions[1]] === undefined || cells[positions[1]] === null ? '' : cells[positions[1]]).trim();
    if (!rawName && !reading) return;
    const key = handballVideoOpponentKey_(rawName);
    if (!key || /^[=+@]/.test(rawName) || key.length > 60 || !/^[ぁ-ゖー]{1,40}$/.test(reading)) { warnings.readingInvalidRows++; return; }
    if (conflicts[key]) return;
    if (readings[key] !== undefined && readings[key] !== reading) {
      delete readings[key]; conflicts[key] = true; warnings.readingConflicts++; return;
    }
    readings[key] = reading;
  });
  return { readings: readings, warnings: warnings };
}

function handballVideoMd5Hex_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text, Utilities.Charset.UTF_8)
    .map(function(value) { return ('0' + (value & 255).toString(16)).slice(-2); }).join('');
}

function handballVideoSheetId_(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(value)) throw handballVideoError_('CONFIGURATION_ERROR');
  return value;
}

// Plain cell text: trimmed, no formula prefix (formula injection), bounded.
function handballVideoCell_(value, maxLength) {
  const text = String(value === undefined || value === null ? '' : value).trim();
  if (!text) return '';
  if (/^[=+@]/.test(text) || Array.from(text).length > maxLength) throw handballVideoError_('CONFIGURATION_ERROR');
  return handballVideoText_(text, maxLength);
}

function handballVideoSheetDate_(value) {
  const text = String(value === undefined || value === null ? '' : value).trim();
  if (!text) return '';
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text);
  if (!match) throw handballVideoError_('CONFIGURATION_ERROR');
  return handballVideoDate_(match[1] + '-' + ('0' + match[2]).slice(-2) + '-' + ('0' + match[3]).slice(-2));
}

// One sheet row (8 cells, header order) -> one catalog item. Throws CONFIGURATION_ERROR.
function handballVideoSheetItem_(cells) {
  if (!Array.isArray(cells) || cells.length < HANDBALL_VIDEO_SHEET_HEADERS.length) throw handballVideoError_('CONFIGURATION_ERROR');
  const videoId = String(cells[0] === undefined || cells[0] === null ? '' : cells[0]).trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw handballVideoError_('CONFIGURATION_ERROR');
  const youtubeUrl = 'https://www.youtube.com/watch?v=' + videoId;
  const url = String(cells[1] === undefined || cells[1] === null ? '' : cells[1]).trim();
  if (url && handballVideoUrl_(url) !== youtubeUrl) throw handballVideoError_('CONFIGURATION_ERROR');
  const title = handballVideoCell_(cells[2], 120);
  if (!title) throw handballVideoError_('CONFIGURATION_ERROR');
  const playedOn = handballVideoSheetDate_(cells[3]);
  const opponent = handballVideoCell_(cells[5], 60);
  const note = handballVideoCell_(cells[6], 40);
  let tournamentLabel = handballVideoCell_(cells[4], 60) || null;
  if (!tournamentLabel && opponent) tournamentLabel = HANDBALL_VIDEO_UNSET_TOURNAMENT;
  const matchLabel = !opponent ? null
    : (opponent === HANDBALL_VIDEO_INTRA_SQUAD ? opponent : 'vs' + opponent) + (note ? '（' + note + '）' : '');
  const legacyId = String(cells[7] === undefined || cells[7] === null ? '' : cells[7]).trim();
  if (legacyId && !handballVideoIdentifier_(legacyId, 'hv')) throw handballVideoError_('CONFIGURATION_ERROR');
  return {
    id: legacyId || 'hv_' + handballVideoMd5Hex_('mv540|v|' + videoId),
    tournamentId: tournamentLabel === null ? null : 'ht_' + handballVideoMd5Hex_('mv540|t|' + tournamentLabel),
    tournamentLabel: tournamentLabel,
    matchId: matchLabel === null ? null : 'hm_' + handballVideoMd5Hex_('mv540|m|' + tournamentLabel + '|' + playedOn + '|' + matchLabel),
    matchLabel: matchLabel, title: title, playedOn: playedOn, publishedOn: '', youtubeUrl: youtubeUrl,
  };
}

// Pure: sheet values (header + rows) -> validated config. Bad or duplicate rows are
// isolated and counted, never silently turning the whole list into an error or empty.
function handballVideoSheetConfig_(values, homeId, readingValues) {
  if (!Array.isArray(values) || !values.length || !Array.isArray(values[0])) throw handballVideoError_('CONFIGURATION_ERROR');
  // Header-name based: 動画ID and タイトル are required, other known columns optional,
  // duplicate known headers are ambiguous; unknown extra columns are ignored.
  const header = values[0].map(function(cell) { return String(cell === undefined || cell === null ? '' : cell).trim(); });
  const positions = HANDBALL_VIDEO_SHEET_HEADERS.map(function(name) {
    const first = header.indexOf(name);
    if (first >= 0 && header.indexOf(name, first + 1) >= 0) throw handballVideoError_('CONFIGURATION_ERROR');
    return first;
  });
  if (positions[0] < 0 || positions[2] < 0) throw handballVideoError_('CONFIGURATION_ERROR');
  const rows = values.slice(1).map(function(cells) {
    return positions.map(function(position) { return position < 0 ? '' : cells[position]; });
  }).filter(function(cells) {
    return cells.some(function(cell) { return String(cell === undefined || cell === null ? '' : cell).trim() !== ''; });
  });
  if (rows.length > HANDBALL_VIDEO_MAX_ITEMS) throw handballVideoError_('CONFIGURATION_ERROR');
  const seenVideo = Object.create(null), seenId = Object.create(null);
  const readingMap = handballVideoReadingMap_(readingValues);
  const warnings = { invalidRows: 0, duplicateRows: 0,
    readingInvalidRows: readingMap.warnings.readingInvalidRows, readingConflicts: readingMap.warnings.readingConflicts,
    opponentsWithoutReading: 0 };
  const items = [], opponentReadings = Object.create(null), unread = Object.create(null);
  rows.forEach(function(cells) {
    let item;
    try {
      item = handballVideoSheetItem_(cells);
      handballVideoCatalog_({ schemaVersion: 1, revision: 'hc_' + '0'.repeat(32), homeBinding: 'configured_home', items: [item] }, homeId);
    } catch (_) { warnings.invalidRows++; return; }
    const videoId = item.youtubeUrl.slice(-11);
    if (seenVideo[videoId] || seenId[item.id]) { warnings.duplicateRows++; return; }
    seenVideo[videoId] = true; seenId[item.id] = true;
    items.push(item);
    const opponentKey = handballVideoOpponentKey_(cells[5]);
    if (!opponentKey || opponentKey === HANDBALL_VIDEO_INTRA_SQUAD) return;
    if (readingMap.readings[opponentKey] !== undefined) opponentReadings[item.id] = readingMap.readings[opponentKey];
    else unread[opponentKey] = true;
  });
  warnings.opponentsWithoutReading = Object.keys(unread).length;
  // Newest match first; stable for equal dates (sheet order = video number order).
  const ordered = items.map(function(item, index) { return { item: item, index: index }; }).sort(function(a, b) {
    if (a.item.playedOn !== b.item.playedOn) return a.item.playedOn < b.item.playedOn ? 1 : -1;
    return a.index - b.index;
  }).map(function(entry) { return entry.item; });
  const readingList = ordered.map(function(item) { return opponentReadings[item.id] || null; });
  const config = { schemaVersion: 1,
    revision: 'hc_' + handballVideoMd5Hex_(JSON.stringify(ordered) + JSON.stringify(readingList)),
    homeBinding: 'configured_home', items: ordered };
  return { config: config, warnings: warnings, opponentReadings: opponentReadings };
}

function handballVideoOpenSpreadsheet_(sheetId) {
  // Private, non-trashed native Sheet only; no shortcut resolution or ACL writes.
  const file = DriveApp.getFileById(handballVideoSheetId_(sheetId));
  if (file.isTrashed() || file.getSharingAccess() !== DriveApp.Access.PRIVATE
      || file.getMimeType() !== HANDBALL_VIDEO_SHEET_MIME) throw handballVideoError_('CONFIGURATION_ERROR');
  const spreadsheet = SpreadsheetApp.openById(sheetId);
  if (!spreadsheet.getSheetByName(HANDBALL_VIDEO_SHEET_NAME)) throw handballVideoError_('CONFIGURATION_ERROR');
  return spreadsheet;
}

// The Sheet lives in the same private family folder as the legacy JSON, whose ID is the
// existing Script Property (no new property to set). Exact title only, no recursion or
// Drive-wide search; more than one candidate is ambiguous and fails closed.
// null = the Sheet has not been created yet (legacy JSON stays the source until then).
function handballVideoFindSheetId_(legacyFile) {
  const parents = legacyFile.getParents();
  if (!parents.hasNext()) return null;
  const folder = parents.next();
  if (parents.hasNext()) throw handballVideoError_('CONFIGURATION_ERROR');
  const files = folder.getFilesByName(HANDBALL_VIDEO_SHEET_TITLE);
  const ids = [];
  while (files.hasNext()) {
    const file = files.next();
    if (!file.isTrashed() && file.getMimeType() === HANDBALL_VIDEO_SHEET_MIME) ids.push(file.getId());
    if (ids.length > 1) throw handballVideoError_('CONFIGURATION_ERROR');
  }
  return ids.length ? ids[0] : null;
}

function handballVideoLoadSheetCatalog_(sheetId, homeId) {
  let result;
  try {
    const spreadsheet = handballVideoOpenSpreadsheet_(sheetId);
    const sheet = spreadsheet.getSheetByName(HANDBALL_VIDEO_SHEET_NAME);
    const lastRow = sheet.getLastRow(), lastColumn = sheet.getLastColumn();
    if (lastRow < 1 || lastRow > HANDBALL_VIDEO_MAX_ITEMS + 1 || lastColumn < 1 || lastColumn > 30) throw handballVideoError_('CONFIGURATION_ERROR');
    const readingSheet = spreadsheet.getSheetByName(HANDBALL_VIDEO_READING_SHEET_NAME);
    let readingValues = null;
    if (readingSheet) {
      const readingRows = readingSheet.getLastRow(), readingColumns = readingSheet.getLastColumn();
      if (readingRows >= 1 && readingRows <= HANDBALL_VIDEO_MAX_ITEMS + 1 && readingColumns >= 1 && readingColumns <= 10) {
        readingValues = readingSheet.getRange(1, 1, readingRows, readingColumns).getDisplayValues();
      }
    }
    result = handballVideoSheetConfig_(sheet.getRange(1, 1, lastRow, lastColumn).getDisplayValues(), homeId, readingValues);
  } catch (error) {
    if (error && error.code === 'CONFIGURATION_ERROR') throw error;
    throw handballVideoError_('SERVICE_UNAVAILABLE');
  }
  return { revision: result.config.revision, items: handballVideoCatalog_(result.config, homeId), warnings: result.warnings,
    opponentReadings: result.opponentReadings };
}
