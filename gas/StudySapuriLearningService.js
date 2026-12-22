// Read-only スタサプ学習 snapshot for the canonical Home's verified admin.
// Never put real rows, identifiers or property values in Git, logs or traces.
const STUDY_SAPURI_ACTION = 'studySapuriLearning.get';
const STUDY_SAPURI_SCHEMA = 'study-sapuri-learning-1.0';
const STUDY_SAPURI_SPREADSHEET_PROPERTY = 'STUDY_SAPURI_SNAPSHOT_SPREADSHEET_ID';
const STUDY_SAPURI_SHEET_NAME = 'Snapshot';
const STUDY_SAPURI_CELL = 'A2';
const STUDY_SAPURI_MAX_CELL_CHARS = 50000;
const STUDY_SAPURI_MAX_SOURCE_ROWS = 2000;
const STUDY_SAPURI_LIMITS = Object.freeze({ daily: 31, units: 300, badges: 100, strengths: 20, weaknesses: 20 });
// Observed snapshot metric names → fixed DTO keys. Unknown metric names are dropped.
const STUDY_SAPURI_METRICS = Object.freeze([
  ['学習日数', 'studyDays'],
  ['経過日数', 'elapsedDays'],
  ['学習日数率(%)', 'studyDayRate'],
  ['連続学習日数（最新）', 'streakDays'],
  ['累計完了レッスン', 'completedLessons'],
  ['累計回答数', 'answers'],
  ['総合正答率(%)', 'accuracyRate'],
  ['初回正答率(%)', 'firstTryAccuracyRate'],
  ['解き直しレッスン数', 'retryLessons'],
  ['解き直し全問正解レッスン数', 'retryPerfectLessons'],
  ['挑戦済み単元数', 'attemptedUnits'],
  ['定着・到達単元数', 'masteredUnits'],
  ['単元定着率(%)', 'unitMasteryRate'],
  ['獲得バッジ数', 'badges'],
]);
const STUDY_SAPURI_RATE_KEYS = Object.freeze(['studyDayRate', 'accuracyRate', 'firstTryAccuracyRate', 'unitMasteryRate']);

function studySapuriLearning_(body, dependencies) {
  try {
    studySapuriInput_(body);
    const deps = dependencies || {};
    // Authorization completes before any Spreadsheet or property access.
    const actor = resolveStudySapuriActor_(body, deps);
    studySapuriCanonicalHome_(actor, deps);
    const snapshot = studySapuriReadSnapshot_(deps);
    let data;
    try { data = studySapuriSanitize_(snapshot); }
    catch (_) { throw studySapuriError_('INVALID_SNAPSHOT'); }
    return json_({ success: true, schemaVersion: STUDY_SAPURI_SCHEMA, data: data, error: null, message: 'ok' });
  } catch (error) {
    // Never echo exceptions, property values, sheet text, actor IDs or request data.
    const safe = ['FORBIDDEN', 'UNAUTHENTICATED', 'INVALID_INPUT', 'NOT_CONFIGURED', 'INVALID_SNAPSHOT', 'SERVICE_UNAVAILABLE'];
    const code = safe.indexOf(error && error.code) >= 0 ? error.code : 'FORBIDDEN';
    return json_({ success: false, schemaVersion: STUDY_SAPURI_SCHEMA, data: {}, error: { code: code }, message: 'study request failed' });
  }
}

function studySapuriError_(code) { const error = new Error(code); error.code = code; return error; }
function studySapuriObject_(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }

function studySapuriInput_(body) {
  // Exactly one read shape. No spreadsheet, sheet, range, member or Home override.
  if (!studySapuriObject_(body) || body.action !== STUDY_SAPURI_ACTION
      || !Object.keys(body).every(function(key) { return key === 'action' || key === 'auth'; })) throw studySapuriError_('INVALID_INPUT');
}

function resolveStudySapuriActor_(body, deps) {
  let actor;
  try {
    // Fresh verification each time; the short-lived Home read cache is not used for child data.
    actor = typeof deps.resolveActor === 'function' ? deps.resolveActor(body) : resolveFirebaseAuthenticatedActor_(body);
  } catch (error) {
    const code = String(error && error.code || '');
    if (/^AUTH_/.test(code)) throw studySapuriError_('UNAUTHENTICATED');
    throw studySapuriError_('FORBIDDEN');
  }
  try { authorizeCapability_(actor, 'home.read'); } catch (_) { throw studySapuriError_('FORBIDDEN'); }
  // Broad Home membership (guardian/self_record) is not enough for this student data.
  if (!actor || actor.role !== 'admin' || typeof actor.homeId !== 'string' || !actor.homeId
      || typeof actor.memberUserId !== 'string' || !actor.memberUserId) throw studySapuriError_('FORBIDDEN');
  return actor;
}

function studySapuriCanonicalHome_(actor, deps) {
  let homeId;
  // Same existing canonical Home source as the private match-video catalog.
  try {
    homeId = typeof deps.loadCanonicalHome === 'function'
      ? deps.loadCanonicalHome() : loadInternalCalendarSecret_(PALURU_CALENDAR_SERVICE_HOME_SECRET);
  } catch (_) { throw studySapuriError_('SERVICE_UNAVAILABLE'); }
  if (typeof homeId !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(homeId.trim())) throw studySapuriError_('NOT_CONFIGURED');
  if (actor.homeId !== homeId.trim()) throw studySapuriError_('FORBIDDEN');
}

function studySapuriReadSnapshot_(deps) {
  let spreadsheetId;
  try { spreadsheetId = PropertiesService.getScriptProperties().getProperty(STUDY_SAPURI_SPREADSHEET_PROPERTY); }
  catch (_) { throw studySapuriError_('SERVICE_UNAVAILABLE'); }
  if (typeof spreadsheetId !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(spreadsheetId)) throw studySapuriError_('NOT_CONFIGURED');
  let raw;
  try {
    const spreadsheets = deps.spreadsheetApp || SpreadsheetApp;
    // Exactly one server-configured sheet and cell. No search, write or ACL access.
    const sheet = spreadsheets.openById(spreadsheetId).getSheetByName(STUDY_SAPURI_SHEET_NAME);
    if (!sheet) throw studySapuriError_('NOT_CONFIGURED');
    raw = sheet.getRange(STUDY_SAPURI_CELL).getValue();
  } catch (error) {
    if (error && error.code === 'NOT_CONFIGURED') throw error;
    throw studySapuriError_('SERVICE_UNAVAILABLE');
  }
  if (typeof raw !== 'string' || !raw.trim() || raw.length > STUDY_SAPURI_MAX_CELL_CHARS) throw studySapuriError_('INVALID_SNAPSHOT');
  try { return JSON.parse(raw); } catch (_) { throw studySapuriError_('INVALID_SNAPSHOT'); }
}

function studySapuriText_(value, maxLength) {
  // Plain bounded text; the UI still renders with textContent only.
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\x00-\x1f\x7f‪-‮⁦-⁩]/g, ' ').trim();
  if (!text) return null;
  const chars = Array.from(text);
  return chars.length > maxLength ? chars.slice(0, maxLength).join('') : text;
}

function studySapuriInt_(value, max) {
  // null means "not present"; it is never converted to zero.
  return Number.isInteger(value) && value >= 0 && value <= max ? value : null;
}

function studySapuriDate_(value, required) {
  if (typeof value === 'string') {
    const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value.trim());
    if (match) {
      const iso = match[1] + '-' + ('0' + match[2]).slice(-2) + '-' + ('0' + match[3]).slice(-2);
      const parsed = new Date(iso + 'T00:00:00Z');
      if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso) return iso;
    }
  }
  if (required) throw studySapuriError_('INVALID_SNAPSHOT');
  return null;
}

function studySapuriArray_(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > STUDY_SAPURI_MAX_SOURCE_ROWS) throw studySapuriError_('INVALID_SNAPSHOT');
  return value;
}

function studySapuriSanitize_(snapshot) {
  if (!studySapuriObject_(snapshot) || !studySapuriObject_(snapshot.metrics)) throw studySapuriError_('INVALID_SNAPSHOT');
  const source = snapshot.metrics;
  const metrics = { periodLabel: studySapuriText_(source['対象期間'], 80) };
  STUDY_SAPURI_METRICS.forEach(function(pair) {
    const rate = STUDY_SAPURI_RATE_KEYS.indexOf(pair[1]) >= 0;
    metrics[pair[1]] = studySapuriInt_(source[pair[0]], rate ? 100 : 10000000);
  });
  const daily = studySapuriArray_(snapshot.daily).map(function(row) {
    if (!studySapuriObject_(row)) throw studySapuriError_('INVALID_SNAPSHOT');
    return { date: studySapuriDate_(row.date, true), studied: studySapuriText_(row.studied, 20),
      lessons: studySapuriInt_(row.lessons, 100000), questions: studySapuriInt_(row.questions, 100000),
      correct: studySapuriInt_(row.correct, 100000), pct: studySapuriInt_(row.pct, 100),
      retries: studySapuriInt_(row.retries, 100000), durationSec: studySapuriInt_(row.duration_sec, 86400),
      rule: studySapuriText_(row.rule, 120) };
  }).sort(function(a, b) { return b.date.localeCompare(a.date); });
  const units = studySapuriArray_(snapshot.units).map(function(row) {
    if (!studySapuriObject_(row)) throw studySapuriError_('INVALID_SNAPSHOT');
    const unit = studySapuriText_(row.unit, 120);
    if (!unit) throw studySapuriError_('INVALID_SNAPSHOT');
    return { unit: unit, firstDate: studySapuriDate_(row.first_date, false), lastDate: studySapuriDate_(row.last_date, false),
      firstCorrect: studySapuriInt_(row.first_correct, 100000), firstTotal: studySapuriInt_(row.first_total, 100000),
      firstPct: studySapuriInt_(row.first_pct, 100), lessons: studySapuriInt_(row.lessons, 100000),
      retried: studySapuriText_(row.retried, 20), retryCleared: studySapuriText_(row.retry_cleared, 20),
      className: studySapuriText_(row['class'], 40), state: studySapuriText_(row.state, 40) };
  }).sort(function(a, b) { return String(b.lastDate || '').localeCompare(String(a.lastDate || '')); });
  const badges = studySapuriArray_(snapshot.badges).map(function(row) {
    if (!studySapuriObject_(row)) throw studySapuriError_('INVALID_SNAPSHOT');
    return { date: studySapuriDate_(row.date, false), badge: studySapuriText_(row.badge, 80) };
  }).filter(function(row) { return row.badge; })
    .sort(function(a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
  const labels = function(value, limit) {
    return studySapuriArray_(value).map(function(item) { return studySapuriText_(item, 100); })
      .filter(Boolean).slice(0, limit);
  };
  return {
    // generated_for is free text, not a timestamp; it is intentionally excluded.
    period: studySapuriText_(snapshot.period, 80),
    // The snapshot carries no generation timestamp; never substitute a request/browser time.
    generatedAt: null,
    metrics: metrics,
    daily: daily.slice(0, STUDY_SAPURI_LIMITS.daily), dailyTotal: daily.length,
    units: units.slice(0, STUDY_SAPURI_LIMITS.units), unitTotal: units.length,
    badges: badges.slice(0, STUDY_SAPURI_LIMITS.badges), badgeTotal: badges.length,
    strengths: labels(snapshot.strengths, STUDY_SAPURI_LIMITS.strengths),
    weaknesses: labels(snapshot.weaknesses, STUDY_SAPURI_LIMITS.weaknesses),
  };
}
