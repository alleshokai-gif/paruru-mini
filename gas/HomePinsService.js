const HOME_PINS_SHEET = 'Member_Home_Pins';
const HOME_PINS_HEADERS = ['homeId', 'memberUserId', 'pins', 'updatedAt'];
const HOME_PINS_CUTOFF = '2026-12-26T18:00:00+09:00';
const HOME_PIN_ID = /^[a-z0-9-]{1,40}$/;
const HOME_PINS_LIMIT = 24;

function homePinsProfile_(createdAt) {
  let timestamp = createdAt;
  // Sheet text written by nowTokyoString_ has no offset. It represents JST.
  if (typeof timestamp === 'string') {
    timestamp = timestamp.trim().replace(' ', 'T');
    if (/^\d{4}-\d{2}-\d{2}$/.test(timestamp)) timestamp += 'T00:00:00';
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(timestamp)) timestamp += '+09:00';
  }
  return new Date(timestamp).getTime() >= Date.parse(HOME_PINS_CUTOFF) ? 'new' : 'existing';
}

function areValidHomePins_(pins) {
  return Array.isArray(pins) && pins.length <= HOME_PINS_LIMIT
    && pins.every(function(id) { return typeof id === 'string' && HOME_PIN_ID.test(id); })
    && new Set(pins).size === pins.length;
}

function findHomePinsRow_(sheet, actor) {
  const empty = { pins: null, revision: '', rowNumber: 0 };
  if (!sheet) return empty;

  const rows = sheet.getDataRange().getValues();
  const headers = rows[0] || [];
  const columns = {};
  HOME_PINS_HEADERS.forEach(function(name) {
    columns[name] = headers.indexOf(name);
    if (columns[name] < 0 || columns[name] !== headers.lastIndexOf(name)) throw new Error('PINS_UNAVAILABLE');
  });
  let result = empty;
  rows.slice(1).forEach(function(row, offset) {
    if (row.every(function(value) { return value === ''; })) return;
    if (!row[columns.homeId] || !row[columns.memberUserId]) throw new Error('PINS_UNAVAILABLE');
    if (row[columns.homeId] !== actor.homeId || row[columns.memberUserId] !== actor.memberUserId) return;
    if (result.rowNumber) throw new Error('PINS_UNAVAILABLE');
    const pins = JSON.parse(row[columns.pins]);
    const updatedAt = row[columns.updatedAt];
    const date = new Date(updatedAt);
    if (!areValidHomePins_(pins) || !Number.isFinite(date.getTime())
        || (Object.prototype.toString.call(updatedAt) !== '[object Date]' && updatedAt !== date.toISOString())) {
      throw new Error('PINS_UNAVAILABLE');
    }
    result = { pins: pins, revision: date.toISOString(), rowNumber: offset + 2 };
  });
  result.columns = columns;
  result.width = headers.length;
  return result;
}

function readHomePins_(actor) {
  const profile = homePinsProfile_(actor.identityCreatedAt);
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOME_PINS_SHEET);
    const current = findHomePinsRow_(sheet, actor);
    return { pins: current.pins, revision: current.revision, profile: profile };
  } catch (_) {
    return { pins: null, revision: '', profile: profile, available: false };
  }
}

function homePinsFailure_(code, data) {
  return json_({ success: false, data: data || {}, error: { code: code }, message: code });
}

function homePinsSave_(body) {
  if (Object.keys(body).some(function(key) { return ['action', 'auth', 'pins', 'revision'].indexOf(key) < 0; })
      || Object.keys(body.auth || {}).some(function(key) { return key !== 'provider' && key !== 'idToken'; })
      || !areValidHomePins_(body.pins) || typeof body.revision !== 'string' || body.revision.length > 80) {
    return homePinsFailure_('INVALID_HOME_PINS');
  }

  let actor;
  try {
    actor = resolveFirebaseAuthenticatedActor_(body);
    authorizeCapability_(actor, 'home.read');
  } catch (error) {
    return homePinsFailure_(normalizeAuthRegistrationErrorCode_(error && error.code));
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(5000);
  } catch (_) {
    return homePinsFailure_('PINS_UNAVAILABLE');
  }
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = spreadsheet.getSheetByName(HOME_PINS_SHEET);
    const current = findHomePinsRow_(sheet, actor);
    const snapshot = { pins: current.pins, revision: current.revision, profile: homePinsProfile_(actor.identityCreatedAt) };
    if (body.revision !== current.revision) return homePinsFailure_('PINS_CONFLICT', snapshot);

    const pins = JSON.stringify(body.pins);
    if (pins === JSON.stringify(current.pins)) return json_({ success: true, data: snapshot });
    const added = body.pins.filter(function(id) { return !(current.pins || []).includes(id); });
    if (added.length && actor.role !== 'admin') {
      // Access saves use the same lock and may have finished after actor resolution.
      const latestActor = Object.assign({}, actor, { featureAccess: resolveMemberFeatureAccess_(actor) });
      if (added.some(function(id) { return !isActorFeatureAllowed_(latestActor, id); })) return homePinsFailure_('FORBIDDEN');
    }

    // UTC ISO text is the revision. Advance even for two writes in the same
    // millisecond or a backwards clock, so clients can reject stale reads.
    const previousTime = current.revision ? Date.parse(current.revision) : 0;
    const revision = new Date(Math.max(Date.now(), previousTime + 1)).toISOString();
    if (!sheet) {
      sheet = spreadsheet.insertSheet(HOME_PINS_SHEET);
      sheet.appendRow(HOME_PINS_HEADERS);
      sheet.setFrozenRows(1);
    }
    if (current.rowNumber) {
      const first = Math.min(current.columns.pins, current.columns.updatedAt);
      const last = Math.max(current.columns.pins, current.columns.updatedAt);
      const range = sheet.getRange(current.rowNumber, first + 1, 1, last - first + 1);
      // Keep both values in one write. Preserve any intervening cells if an
      // existing tab has the two columns in a different order or position.
      const values = last - first === 1 ? ['', ''] : range.getValues()[0].map(function(value, index) {
        return typeof value === 'string' && value.startsWith('=') ? "'" + value : value;
      });
      if (last - first > 1) {
        range.getFormulas()[0].forEach(function(formula, index) { if (formula) values[index] = formula; });
      }
      values[current.columns.pins - first] = pins;
      values[current.columns.updatedAt - first] = revision;
      range.setValues([values]);
    } else {
      const headers = current.columns || Object.fromEntries(HOME_PINS_HEADERS.map(function(name, index) { return [name, index]; }));
      const row = Array(current.width || HOME_PINS_HEADERS.length).fill('');
      row[headers.homeId] = actor.homeId;
      row[headers.memberUserId] = actor.memberUserId;
      row[headers.pins] = pins;
      row[headers.updatedAt] = revision;
      sheet.appendRow(row);
    }
    SpreadsheetApp.flush();
    return json_({ success: true, data: { pins: body.pins, revision: revision, profile: snapshot.profile } });
  } catch (_) {
    return homePinsFailure_('PINS_UNAVAILABLE');
  } finally {
    lock.releaseLock();
  }
}
