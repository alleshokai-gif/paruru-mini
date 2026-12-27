// kaz-context#633: read-only family health page (medicines and lab results).
// The private family Google Sheet is the only canonical source; family agents append rows
// there and PALURU reads it on every open, so there is no snapshot file to regenerate.
// Every authenticated family member may see every person (owner decision 2026-12-22).
// Never put real rows, person names, medicine names or the sheet ID in Git, logs or traces.
const FAMILY_HEALTH_ACTION = 'familyHealth.get';
const FAMILY_HEALTH_SCHEMA = 'family-health-1.0';
const FAMILY_HEALTH_SHEET_TITLE = '家族の健康データ';
const FAMILY_HEALTH_SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const FAMILY_HEALTH_ID_CACHE_KEY = 'family-health-sheet-id-v1';
const FAMILY_HEALTH_ID_CACHE_SECONDS = 21600;
const FAMILY_HEALTH_MAX_ROWS = 20000;
const FAMILY_HEALTH_MAX_COLUMNS = 40;
const FAMILY_HEALTH_MAX_PERSONS = 20;
// Tabs are read by header name: order-independent, extra columns ignored.
const FAMILY_HEALTH_TABS = Object.freeze({
  meds: Object.freeze({ name: '薬RAW', required: Object.freeze(['対象者名', '診療年月', '医薬品名']),
    optional: Object.freeze(['調剤薬局名', 'お薬代(円)', 'ジェネリック切替例', '切替例のお薬代(円)', '削減可能額(円)']) }),
  labs: Object.freeze({ name: '検査RAW', required: Object.freeze(['対象者名', 'date', 'item', 'value']),
    optional: Object.freeze(['value_num', 'facility']) }),
  items: Object.freeze({ name: '項目マスタ', required: Object.freeze(['item']),
    optional: Object.freeze(['display_name', 'category', 'unit', 'lower', 'upper', 'type', 'direction']) }),
});

function familyHealth_(body, dependencies) {
  try {
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.action !== FAMILY_HEALTH_ACTION
        || !Object.keys(body).every(function(key) { return key === 'action' || key === 'auth'; })) throw familyHealthError_('INVALID_INPUT');
    const deps = dependencies || {};
    // Authorization completes before any Drive or Spreadsheet access. Same family/Home
    // boundary as the match-video page; the short-lived Home read cache is not used.
    familyHealthAuthorize_(body, deps);
    const source = familyHealthReadSheet_();
    const data = familyHealthBuild_(source.tabs);
    data.sourceUpdatedAt = source.updatedAt;
    data.readAt = new Date().toISOString();
    return json_({ success: true, schemaVersion: FAMILY_HEALTH_SCHEMA, data: data, error: null, message: 'ok' });
  } catch (error) {
    // Never echo exceptions, sheet text, IDs or request data.
    const safe = ['FORBIDDEN', 'UNAUTHENTICATED', 'INVALID_INPUT', 'NOT_CONFIGURED', 'INVALID_SOURCE', 'SERVICE_UNAVAILABLE'];
    const code = safe.indexOf(error && error.code) >= 0 ? error.code : 'SERVICE_UNAVAILABLE';
    return json_({ success: false, schemaVersion: FAMILY_HEALTH_SCHEMA, data: {}, error: { code: code }, message: 'family health request failed' });
  }
}

function familyHealthError_(code) { const error = new Error(code); error.code = code; return error; }

function familyHealthAuthorize_(body, deps) {
  let actor;
  try {
    actor = typeof deps.resolveActor === 'function' ? deps.resolveActor(body) : resolveHandballVideoReadActor_(body, 'family-health');
  } catch (error) {
    throw familyHealthError_(/^AUTH_/.test(String(error && error.code || '')) ? 'UNAUTHENTICATED' : 'FORBIDDEN');
  }
  try { handballVideoHome_(actor); }
  catch (error) {
    const code = error && error.code;
    throw familyHealthError_(code === 'SERVICE_UNAVAILABLE' ? code : code === 'CONFIGURATION_ERROR' ? 'NOT_CONFIGURED' : 'FORBIDDEN');
  }
}

// null when the file is not the expected private, live, native Sheet.
function familyHealthUsableFile_(file) {
  return !file.isTrashed() && file.getMimeType() === FAMILY_HEALTH_SHEET_MIME
    && file.getName() === FAMILY_HEALTH_SHEET_TITLE
    && file.getSharingAccess() === DriveApp.Access.PRIVATE ? file : null;
}

// Exact title only. Zero matches = not configured; two or more = ambiguous, fails closed.
function familyHealthFindFile_() {
  let cache = null;
  try { cache = CacheService.getScriptCache(); } catch (_) { cache = null; }
  const cachedId = cache ? cache.get(FAMILY_HEALTH_ID_CACHE_KEY) : null;
  if (cachedId) {
    try {
      const cached = familyHealthUsableFile_(DriveApp.getFileById(cachedId));
      if (cached) return cached;
    } catch (_) { /* fall through to a fresh lookup */ }
  }
  const files = DriveApp.getFilesByName(FAMILY_HEALTH_SHEET_TITLE);
  let found = null;
  while (files.hasNext()) {
    const file = familyHealthUsableFile_(files.next());
    if (!file) continue;
    if (found) throw familyHealthError_('NOT_CONFIGURED');
    found = file;
  }
  if (!found) throw familyHealthError_('NOT_CONFIGURED');
  if (cache) { try { cache.put(FAMILY_HEALTH_ID_CACHE_KEY, found.getId(), FAMILY_HEALTH_ID_CACHE_SECONDS); } catch (_) { /* optional */ } }
  return found;
}

function familyHealthReadSheet_() {
  try {
    const file = familyHealthFindFile_();
    const spreadsheet = SpreadsheetApp.openById(file.getId());
    const tabs = {};
    Object.keys(FAMILY_HEALTH_TABS).forEach(function(key) {
      const sheet = spreadsheet.getSheetByName(FAMILY_HEALTH_TABS[key].name);
      if (!sheet) throw familyHealthError_('INVALID_SOURCE');
      const rows = sheet.getLastRow(), columns = sheet.getLastColumn();
      if (rows < 1 || rows > FAMILY_HEALTH_MAX_ROWS || columns < 1 || columns > FAMILY_HEALTH_MAX_COLUMNS) throw familyHealthError_('INVALID_SOURCE');
      tabs[key] = sheet.getRange(1, 1, rows, columns).getDisplayValues();
    });
    return { tabs: tabs, updatedAt: file.getLastUpdated().toISOString() };
  } catch (error) {
    if (error && (error.code === 'NOT_CONFIGURED' || error.code === 'INVALID_SOURCE')) throw error;
    throw familyHealthError_('SERVICE_UNAVAILABLE');
  }
}

function familyHealthText_(value, maxLength) {
  const text = String(value === undefined || value === null ? '' : value)
    .replace(/[\x00-\x1f\x7f\u00a0\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
  // A spreadsheet error cell is never a name or a result.
  if (/^#(?:ERROR!|REF!|N\/A|NAME\?|VALUE!|DIV\/0!|NUM!|NULL!)$/.test(text)) return '';
  const chars = Array.from(text);
  return chars.length > maxLength ? chars.slice(0, maxLength).join('') : text;
}

// null = absent or not a plain number; never turned into zero.
function familyHealthNumber_(value) {
  const text = String(value === undefined || value === null ? '' : value).normalize('NFKC').replace(/[,¥\s]/g, '');
  return /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : null;
}

function familyHealthMonth_(value) {
  const match = /^(\d{4})(?:[-\/.]|年)(\d{1,2})(?:月|[-\/.]\d{1,2})?$/.exec(familyHealthText_(value, 20).normalize('NFKC'));
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) return null;
  return match[1] + '-' + ('0' + match[2]).slice(-2);
}

function familyHealthDate_(value) {
  const match = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/.exec(familyHealthText_(value, 20).normalize('NFKC'));
  if (!match) return null;
  const iso = match[1] + '-' + ('0' + match[2]).slice(-2) + '-' + ('0' + match[3]).slice(-2);
  const parsed = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

// Pure: tab values -> array of {column: cell}; blank rows are dropped.
function familyHealthRows_(values, tab) {
  if (!Array.isArray(values) || !values.length) throw familyHealthError_('INVALID_SOURCE');
  const header = values[0].map(function(cell) { return familyHealthText_(cell, 60); });
  const columns = tab.required.concat(tab.optional).map(function(name) {
    const first = header.indexOf(name);
    if ((first < 0 && tab.required.indexOf(name) >= 0)
        || (first >= 0 && header.indexOf(name, first + 1) >= 0)) throw familyHealthError_('INVALID_SOURCE');
    return { name: name, index: first };
  });
  return values.slice(1).map(function(cells) {
    const row = {};
    columns.forEach(function(column) { row[column.name] = column.index < 0 ? '' : cells[column.index]; });
    return row;
  }).filter(function(row) {
    return columns.some(function(column) { return String(row[column.name] === undefined || row[column.name] === null ? '' : row[column.name]).trim() !== ''; });
  });
}

// Pure: three tabs -> compact DTO. A bad row is skipped and counted, never hidden.
function familyHealthBuild_(tabs) {
  const skipped = { meds: 0, labs: 0, items: 0 };
  const persons = [], personIndex = Object.create(null);
  function person(value) {
    const name = familyHealthText_(value, 40);
    if (!name) return null;
    if (personIndex[name] === undefined) {
      if (persons.length >= FAMILY_HEALTH_MAX_PERSONS) return null;
      personIndex[name] = persons.length;
      persons.push({ name: name, meds: [], labs: [] });
    }
    return persons[personIndex[name]];
  }
  const items = [], itemIndex = Object.create(null);
  familyHealthRows_(tabs.items, FAMILY_HEALTH_TABS.items).forEach(function(row) {
    const key = familyHealthText_(row.item, 80);
    if (!key || itemIndex[key] !== undefined) { skipped.items++; return; }
    itemIndex[key] = items.length;
    items.push({ key: key, name: familyHealthText_(row.display_name, 60) || key, category: familyHealthText_(row.category, 30),
      unit: familyHealthText_(row.unit, 30), lower: familyHealthNumber_(row.lower), upper: familyHealthNumber_(row.upper),
      qualitative: familyHealthText_(row.type, 10) === '定性' });
  });
  const facilities = [], facilityIndex = Object.create(null);
  function facility(value) {
    const name = familyHealthText_(value, 60);
    if (!name) return -1;
    if (facilityIndex[name] === undefined) { facilityIndex[name] = facilities.length; facilities.push(name); }
    return facilityIndex[name];
  }
  // meds row: [month, facility, name, cost, genericName, genericCost, saving]
  familyHealthRows_(tabs.meds, FAMILY_HEALTH_TABS.meds).forEach(function(row) {
    const month = familyHealthMonth_(row['診療年月']), name = familyHealthText_(row['医薬品名'], 120);
    const owner = month && name ? person(row['対象者名']) : null;
    if (!owner) { skipped.meds++; return; }
    owner.meds.push([month, facility(row['調剤薬局名']), name, familyHealthNumber_(row['お薬代(円)']),
      familyHealthText_(row['ジェネリック切替例'], 120), familyHealthNumber_(row['切替例のお薬代(円)']), familyHealthNumber_(row['削減可能額(円)'])]);
  });
  // labs row: [item, date, value, number, facility]
  familyHealthRows_(tabs.labs, FAMILY_HEALTH_TABS.labs).forEach(function(row) {
    const key = familyHealthText_(row.item, 80), date = familyHealthDate_(row.date), value = familyHealthText_(row.value, 200);
    const owner = key && date && value ? person(row['対象者名']) : null;
    if (!owner) { skipped.labs++; return; }
    if (itemIndex[key] === undefined) {
      itemIndex[key] = items.length;
      items.push({ key: key, name: key, category: '', unit: '', lower: null, upper: null, qualitative: false });
    }
    const number = familyHealthNumber_(row.value_num);
    owner.labs.push([itemIndex[key], date, value, number === null ? familyHealthNumber_(value) : number, facility(row.facility)]);
  });
  // Stable sorts: medicines newest month first, labs oldest first (chart order).
  persons.forEach(function(entry) {
    entry.meds = familyHealthSort_(entry.meds, 0, -1);
    entry.labs = familyHealthSort_(entry.labs, 1, 1);
  });
  return { persons: persons, items: items, facilities: facilities, skipped: skipped };
}

function familyHealthSort_(rows, column, direction) {
  return rows.map(function(row, index) { return { row: row, index: index }; }).sort(function(a, b) {
    if (a.row[column] !== b.row[column]) return (a.row[column] < b.row[column] ? -1 : 1) * direction;
    return a.index - b.index;
  }).map(function(entry) { return entry.row; });
}
