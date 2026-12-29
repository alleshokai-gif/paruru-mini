// The source is read-only; all rewards and redemptions are derived from the Home ledger.
const STUDY_REWARD_SCHEMA = 'study-reward-1.0';
const STUDY_REWARD_START = '2026-12-28';
const STUDY_REWARD_RULES = Object.freeze({
  baselineBadges: 9, stampsPerCoin: 3, coinYen: 100, challengeGapDays: 7,
  challengePassPct: 80, challengePerMonth: 1,
});
const STUDY_REWARD_INITIAL_UNITS = Object.freeze(['10倍した数と10でわった数', '小数のたし算']);
const STUDY_REWARD_ACTIONS = Object.freeze({
  'studyReward.get': [],
  'studyReward.tap': ['learner'],
  'studyReward.request': ['learner'],
  'studyReward.confirmTap': ['parent', 'date'],
  'studyReward.cancelTap': ['parent', 'date'],
  'studyReward.pay': ['parent', 'request'],
  'studyReward.addChallenge': ['parent', 'unit'],
});
const STUDY_REWARD_SHEET = 'Study_Reward_Events';
const STUDY_REWARD_HEADERS = ['eventKey', 'homeId', 'type', 'occurredOn', 'amount', 'detail', 'actor', 'recordedAt'];
const STUDY_REWARD_SOURCE_HEADERS = Object.freeze({
  Lessons: ['date', 'time', 'course', 'unit', 'lesson', 'attempt', 'correct', 'total'],
  Daily: ['date', 'studied', 'questions'],
  Sessions: ['header_date', 'streak_days'],
  Badges: ['date', 'badge'],
});
const STUDY_REWARD_ERRORS = [
  'FORBIDDEN', 'UNAUTHENTICATED', 'INVALID_INPUT', 'NOT_CONFIGURED',
  'INVALID_SOURCE', 'SERVICE_UNAVAILABLE', 'CONFLICT',
];

function studyReward_(body) {
  try {
    const action = studyRewardInput_(body);
    const actor = studyRewardActor_(body);
    const role = actor.role === 'admin' || ['father', 'mother'].includes(actor.memberUserId) ? 'parent'
      : actor.memberUserId === 'youngest_daughter' && ['', 'self_record'].includes(actor.role) ? 'learner' : '';
    if (!role || (action[0] && action[0] !== role)) throw studySapuriError_('FORBIDDEN');
    studySapuriCanonicalHome_(actor, {});

    const now = new Date();
    const today = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyy-MM-dd');
    // Calendar days are JST; the persisted absolute audit timestamp is ISO UTC.
    const recordedAt = now.toISOString();
    const source = studyRewardReadSource_(today);
    if (!source.data && body.action === 'studyReward.addChallenge') throw studySapuriError_(source.code);
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const book = SpreadsheetApp.getActiveSpreadsheet();
      if (!book || book.getId() === source.spreadsheetId) throw studySapuriError_('NOT_CONFIGURED');
      const sheet = studyRewardLedgerSheet_(book);
      const ledger = studyRewardReadLedger_(sheet, actor.homeId);
      const events = new Map(ledger.events);
      const issued = [];
      function add(event) {
        if (events.has(event.eventKey)) return;
        const row = { ...event, homeId: actor.homeId, recordedAt: recordedAt };
        events.set(row.eventKey, row);
        issued.push(row);
      }
      studyRewardSync_(events, source.data, today).forEach(add);
      const memberEvent = studyRewardActionEvent_(body, events, source.data, today, actor.memberUserId);
      if (memberEvent) {
        add(memberEvent);
        if (memberEvent.type === 'stamp' || memberEvent.type === 'unit') studyRewardSync_(events, source.data, today).forEach(add);
      }
      const fresh = studyRewardAppend_(sheet, actor.homeId, ledger, issued);
      return json_({ success: true, schemaVersion: STUDY_REWARD_SCHEMA,
        data: studyRewardState_(fresh, source.data, today, role), error: null, message: 'ok' });
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    const code = STUDY_REWARD_ERRORS.includes(error && error.code) ? error.code : 'SERVICE_UNAVAILABLE';
    return json_({ success: false, schemaVersion: STUDY_REWARD_SCHEMA, data: {}, error: { code: code }, message: 'study reward request failed' });
  }
}

function studyRewardInput_(body) {
  const spec = studySapuriObject_(body) && typeof body.action === 'string'
    && Object.prototype.hasOwnProperty.call(STUDY_REWARD_ACTIONS, body.action)
    ? STUDY_REWARD_ACTIONS[body.action] : null;
  if (!spec || !Object.keys(body).every(key => key === 'action' || key === 'auth' || key === spec[1])) {
    throw studySapuriError_('INVALID_INPUT');
  }
  if ((spec[1] === 'date' && (!body.date || studySapuriDate_(body.date, false) !== body.date))
      || (spec[1] === 'request' && !(Number.isSafeInteger(body.request) && body.request > 0))
      || (spec[1] === 'unit' && !(typeof body.unit === 'string' && body.unit.trim()))) {
    throw studySapuriError_('INVALID_INPUT');
  }
  return spec;
}

function studyRewardActor_(body) {
  let actor;
  try { actor = resolveFirebaseAuthenticatedActor_(body); }
  catch (error) {
    throw studySapuriError_(/^AUTH_/.test(String(error && error.code || '')) ? 'UNAUTHENTICATED' : 'FORBIDDEN');
  }
  try { authorizeCapability_(actor, 'home.read'); }
  catch (_) { throw studySapuriError_('FORBIDDEN'); }
  return actor;
}

function studyRewardColumns_(headers, expected, code) {
  return Object.fromEntries(expected.map(function(header) {
    const index = headers.indexOf(header);
    if (index < 0 || headers.lastIndexOf(header) !== index) throw studySapuriError_(code);
    return [header, index];
  }));
}

function studyRewardReadSource_(today) {
  let spreadsheetId;
  try {
    spreadsheetId = PropertiesService.getScriptProperties().getProperty(STUDY_SAPURI_SPREADSHEET_PROPERTY);
    if (typeof spreadsheetId !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(spreadsheetId)) {
      throw studySapuriError_('NOT_CONFIGURED');
    }
    const book = SpreadsheetApp.openById(spreadsheetId);
    const tables = Object.fromEntries(Object.entries(STUDY_REWARD_SOURCE_HEADERS).map(function([name, headers]) {
      const sheet = book.getSheetByName(name);
      if (!sheet) throw studySapuriError_('INVALID_SOURCE');
      const [head, ...rows] = sheet.getDataRange().getDisplayValues();
      const columns = studyRewardColumns_(head || [], headers, 'INVALID_SOURCE');
      return [name, rows.map(row => Object.fromEntries(headers.map(key => [key, row[columns[key]]])))];
    }));
    return { data: studyRewardSource_(tables, today), spreadsheetId: spreadsheetId };
  } catch (error) {
    const code = ['INVALID_SOURCE', 'NOT_CONFIGURED'].includes(error && error.code) ? error.code : 'SERVICE_UNAVAILABLE';
    return { data: null, code: code, spreadsheetId: spreadsheetId };
  }
}

function studyRewardDateOffset_(date, days) {
  // UTC is used here only as a calendar-date arithmetic axis, with no local-time conversion.
  const day = new Date(date + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

function studyRewardNormalize_(text) {
  return String(text || '').normalize('NFKC').replace(/\s+/g, '');
}

function studyRewardSourceName_(text) {
  return String(text || '').trim().replace(/^[\s=+\-@'＝＋－＠＇]+/u, '');
}

function studyRewardCount_(value) {
  const text = studyRewardNormalize_(value);
  return /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null;
}

function studyRewardClock_(text) {
  const value = studyRewardNormalize_(text);
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  return match ? match[1].padStart(2, '0') + ':' + match[2] + ':' + (match[3] || '00') : value;
}

function studyRewardSource_(tables, today) {
  const confirmed = new Set();
  function note(date) {
    if (date && date >= STUDY_REWARD_START && date <= today) confirmed.add(date);
  }
  const lessons = [];
  tables.Lessons.forEach(function(row) {
    const date = studySapuriDate_(row.date, false);
    const name = studyRewardSourceName_(row.lesson);
    if (!date || date > today || !name) return;
    note(date);
    const unit = name.replace(/\s+道場(?:\s*[\d０-９①-⑳㉑-㉟㊱-㊿]+)?$/u, '');
    const lesson = studyRewardNormalize_(name);
    const correct = studyRewardCount_(row.correct);
    const total = studyRewardCount_(row.total);
    lessons.push({ date: date, time: studyRewardClock_(row.time), unit: unit, lesson: lesson,
      retry: studyRewardNormalize_(row.attempt) === '解き直し', correct: correct, total: total });
  });
  tables.Daily.forEach(function(row) {
    if (['あり', '○'].includes(studyRewardNormalize_(row.studied)) || studyRewardCount_(row.questions) >= 1) {
      note(studySapuriDate_(row.date, false));
    }
  });
  tables.Sessions.forEach(function(row) {
    const date = studySapuriDate_(row.header_date, false);
    if (!date || date > today) return;
    const days = Math.min(400, studyRewardCount_(row.streak_days) || 0);
    for (let offset = 0; offset < days; offset += 1) {
      const day = studyRewardDateOffset_(date, -offset);
      if (day < STUDY_REWARD_START) break;
      note(day);
    }
  });
  const badges = tables.Badges.map(row => ({ date: studySapuriDate_(row.date, false), badge: studyRewardSourceName_(row.badge) }))
    .filter(row => row.date && row.date <= today && row.badge).sort((a, b) => a.date.localeCompare(b.date));
  const baseline = new Set(badges.filter(row => row.date < STUDY_REWARD_START).map(row => studyRewardNormalize_(row.badge)));
  const units = new Map();
  lessons.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  lessons.forEach(function(row) {
    const key = studyRewardNormalize_(row.unit);
    if (!key) return;
    if (!units.has(key)) units.set(key, { name: row.unit, days: new Map(), first: new Map(), firstFull: new Map() });
    const unit = units.get(key);
    if (!unit.first.has(row.lesson)) unit.first.set(row.lesson, row);
    const firstTotal = unit.first.get(row.lesson).total;
    row.full = row.total > 0 && row.correct !== null && row.correct <= row.total
      && (!row.retry || (firstTotal !== null && row.total >= firstTotal));
    if (row.full && !unit.firstFull.has(row.lesson)) unit.firstFull.set(row.lesson, row);
    if (!unit.days.has(row.date)) unit.days.set(row.date, []);
    unit.days.get(row.date).push(row);
  });
  return { days: Array.from(confirmed).sort(), badges: badges, baseline: baseline, units: units };
}

function studyRewardLedgerSheet_(book) {
  let sheet = book.getSheetByName(STUDY_REWARD_SHEET);
  if (!sheet) sheet = book.insertSheet(STUDY_REWARD_SHEET);
  if (sheet.getLastRow() === 0) {
    // Recover if creation succeeded but the initial header write did not.
    sheet.getRange(1, 1, 1, STUDY_REWARD_HEADERS.length).setNumberFormat('@').setValues([STUDY_REWARD_HEADERS]);
  }
  return sheet;
}

function studyRewardReadLedger_(sheet, homeId) {
  const [headers, ...rows] = sheet.getDataRange().getDisplayValues();
  const columns = studyRewardColumns_(headers || [], STUDY_REWARD_HEADERS, 'CONFLICT');
  const events = new Map();
  rows.forEach(function(row) {
    const key = row[columns.eventKey];
    if (row[columns.homeId] !== homeId || !key || events.has(key)) return;
    events.set(key, Object.fromEntries(STUDY_REWARD_HEADERS.map(header => [header, row[columns[header]]])));
  });
  return { events: events, columns: columns, width: headers.length, nextRow: rows.length + 2 };
}

function studyRewardAppend_(sheet, homeId, ledger, issued) {
  // The ledger read and this entire compare/append/readback sequence run under the same script lock.
  const pending = issued.filter(event => !ledger.events.has(event.eventKey));
  if (!pending.length) return ledger.events;
  const existingRows = sheet.getMaxRows();
  const requiredRows = ledger.nextRow + pending.length - 1;
  if (requiredRows > existingRows) sheet.insertRowsAfter(existingRows, requiredRows - existingRows);
  const values = pending.map(function(event) {
    const row = Array(ledger.width).fill('');
    STUDY_REWARD_HEADERS.forEach(header => { row[ledger.columns[header]] = String(event[header]); });
    return row;
  });
  sheet.getRange(ledger.nextRow, 1, values.length, ledger.width).setNumberFormat('@').setValues(values);
  SpreadsheetApp.flush();
  const fresh = studyRewardReadLedger_(sheet, homeId).events;
  if (!pending.every(event => STUDY_REWARD_HEADERS.every(header => fresh.get(event.eventKey)?.[header] === String(event[header])))) {
    throw studySapuriError_('CONFLICT');
  }
  return fresh;
}

function studyRewardEvent_(key, date, amount, detail, actor) {
  return { eventKey: key, type: key.split(':')[0], occurredOn: date, amount: amount || 0, detail: detail || '', actor: actor || 'system' };
}

function studyRewardQueue_(events) {
  return Array.from(events.values()).filter(event => event.type === 'unit');
}

function studyRewardChallengeKey_(unit) { return 'coin:challenge:' + unit; }

function studyRewardTotals_(rows) {
  return rows.reduce((sum, row) => ({ correct: sum.correct + row.correct, total: sum.total + row.total }), { correct: 0, total: 0 });
}

function studyRewardDayAttempts_(rows, firstFull) {
  const attempts = new Map();
  rows.forEach(function(row) {
    if ((!firstFull || row.full) && !attempts.has(row.lesson)) attempts.set(row.lesson, row);
  });
  return Array.from(attempts.values()).filter(row => row.full);
}

function studyRewardSync_(existing, source, today) {
  const events = new Map(existing);
  const missing = [];
  function add(event) {
    if (events.has(event.eventKey)) return;
    events.set(event.eventKey, event);
    missing.push(event);
  }
  if (!events.has('start')) {
    add(studyRewardEvent_('start', STUDY_REWARD_START, 0, JSON.stringify(STUDY_REWARD_RULES)));
    STUDY_REWARD_INITIAL_UNITS.forEach(unit => add(studyRewardEvent_('unit:' + unit, STUDY_REWARD_START, 0, unit)));
  }
  if (source) source.days.forEach(date => add(studyRewardEvent_('stamp:' + date, date, 0, 'mail')));
  const stamps = Array.from(events.values()).filter(event => event.type === 'stamp').map(event => event.occurredOn).sort();
  const { stampsPerCoin, coinYen, challengeGapDays, challengePassPct } = STUDY_REWARD_RULES;
  for (let number = 1; number <= Math.floor(stamps.length / stampsPerCoin); number += 1) {
    add(studyRewardEvent_('coin:stamp:' + number, stamps[number * stampsPerCoin - 1], coinYen));
  }
  if (!source) return missing;
  // A paid badge that vanished while a new name appears on the same date is a renamed badge, not a new one.
  const badgeKeys = new Set(source.badges.map(row => 'coin:badge:' + studyRewardNormalize_(row.badge)));
  const renamed = Array.from(events.values())
    .filter(event => event.eventKey.startsWith('coin:badge:') && !badgeKeys.has(event.eventKey)).map(event => event.occurredOn);
  source.badges.forEach(function(row) {
    const key = studyRewardNormalize_(row.badge);
    if (row.date < STUDY_REWARD_START || source.baseline.has(key) || events.has('coin:badge:' + key)) return;
    const match = renamed.indexOf(row.date);
    if (match >= 0) renamed.splice(match, 1);
    else add(studyRewardEvent_('coin:badge:' + key, row.date, coinYen, row.badge));
  });
  const paidMonths = new Set(Array.from(events.values()).filter(event => event.eventKey.startsWith('coin:challenge:'))
    .map(event => event.occurredOn.slice(0, 7)));
  let previousCoinDay = STUDY_REWARD_START;
  for (const entry of studyRewardQueue_(events)) {
    const key = studyRewardChallengeKey_(entry.detail);
    if (!events.has(key)) {
      const unit = source.units.get(studyRewardNormalize_(entry.detail));
      if (!unit) break;
      let previousStudyDay = null;
      for (const [day, rows] of unit.days) {
        const prior = previousStudyDay;
        previousStudyDay = day;
        const month = day.slice(0, 7);
        if (!prior || day < previousCoinDay || day > today || paidMonths.has(month)
            || day < studyRewardDateOffset_(prior, challengeGapDays)) continue;
        const score = studyRewardTotals_(studyRewardDayAttempts_(rows, false));
        if (score.total > 0 && score.correct * 100 >= score.total * challengePassPct) {
          add(studyRewardEvent_(key, day, coinYen, entry.detail));
          paidMonths.add(month);
          break;
        }
      }
    }
    if (!events.has(key)) break;
    previousCoinDay = events.get(key).occurredOn;
  }
  return missing;
}

function studyRewardRequests_(events) {
  const coins = Array.from(events.values()).filter(event => event.type === 'coin');
  const requested = new Set();
  let paidYen = 0;
  let open = null;
  let next = 1;
  for (const event of events.values()) {
    if (event.type !== 'request') continue;
    const number = Number(event.eventKey.slice('request:'.length));
    const keys = JSON.parse(event.detail);
    if (!Number.isSafeInteger(number) || number < 1 || !Array.isArray(keys)
        || !keys.length || !keys.every(key => events.get(key)?.type === 'coin' && !requested.has(key))
        || new Set(keys).size !== keys.length) throw studySapuriError_('CONFLICT');
    keys.forEach(key => requested.add(key));
    const yen = keys.length * STUDY_REWARD_RULES.coinYen;
    if (events.has('paid:' + number)) paidYen += yen;
    else {
      if (open) throw studySapuriError_('CONFLICT');
      open = { number: number, count: keys.length, yen: yen, on: event.occurredOn };
    }
    next = Math.max(next, number + 1);
  }
  return { open: open, next: next, paidYen: paidYen, available: coins.filter(event => !requested.has(event.eventKey)) };
}

// Read-only parent lists straight from the ledger; unlike history they are not cut to recent rows.
function studyRewardParentLedger_(events) {
  function coin(event) {
    return { kind: event.eventKey.split(':')[1], occurredOn: event.occurredOn, detail: event.detail, amount: Number(event.amount) };
  }
  const rows = Array.from(events.values());
  return {
    coinLedger: rows.filter(event => event.type === 'coin').map(coin).reverse(),
    requests: rows.filter(event => event.type === 'request').map(function(event) {
      const number = Number(event.eventKey.slice('request:'.length));
      const coins = JSON.parse(event.detail).map(key => coin(events.get(key)));
      return { number: number, on: event.occurredOn, yen: coins.length * STUDY_REWARD_RULES.coinYen,
        paid: events.has('paid:' + number), paidOn: events.get('paid:' + number)?.occurredOn || null, coins: coins };
    }).reverse(),
  };
}

function studyRewardWeakUnits_(events, source) {
  if (!source) return [];
  const queued = new Set(studyRewardQueue_(events).map(entry => studyRewardNormalize_(entry.detail)));
  return Array.from(source.units, function([key, unit]) {
    const score = studyRewardTotals_(Array.from(unit.firstFull.values()));
    const lastDate = Array.from(unit.days.keys()).pop();
    return { unit: unit.name, rate: score.correct * 100 / score.total, questions: score.total, lastDate: lastDate,
      recheckOn: studyRewardDateOffset_(lastDate, STUDY_REWARD_RULES.challengeGapDays), queued: queued.has(key) };
  }).filter(unit => unit.questions >= 5 && unit.rate < STUDY_REWARD_RULES.challengePassPct)
    .sort((a, b) => a.rate - b.rate || a.unit.localeCompare(b.unit)).slice(0, 10)
    .map(({ rate, ...unit }) => ({ ...unit, pct: Math.floor(rate) }));
}

function studyRewardActionEvent_(body, events, source, today, actor) {
  switch (body.action) {
    case 'studyReward.tap':
      if (today >= STUDY_REWARD_START && !events.has('stamp:' + today)) return studyRewardEvent_('tap:' + today, today, 0, '', actor);
      break;
    case 'studyReward.confirmTap':
    case 'studyReward.cancelTap': {
      const date = body.date;
      if (date < STUDY_REWARD_START || date > today || !events.has('tap:' + date)) throw studySapuriError_('INVALID_INPUT');
      if (body.action === 'studyReward.confirmTap') {
        if (events.has('cancel:' + date)) throw studySapuriError_('CONFLICT');
        return studyRewardEvent_('stamp:' + date, date, 0, 'parent', actor);
      }
      if (events.has('stamp:' + date)) throw studySapuriError_('CONFLICT');
      return studyRewardEvent_('cancel:' + date, date, 0, '', actor);
    }
    case 'studyReward.request': {
      const { open, available, next } = studyRewardRequests_(events);
      if (!open && available.length) return studyRewardEvent_('request:' + next, today,
        available.length * STUDY_REWARD_RULES.coinYen, JSON.stringify(available.map(coin => coin.eventKey)), actor);
      break;
    }
    case 'studyReward.pay': {
      const request = events.get('request:' + body.request);
      if (!request) throw studySapuriError_('INVALID_INPUT');
      studyRewardRequests_(events);
      return studyRewardEvent_('paid:' + body.request, today, request.amount, '', actor);
    }
    case 'studyReward.addChallenge': {
      const offered = studyRewardWeakUnits_(events, source).find(unit => unit.unit === body.unit && !unit.queued);
      if (!offered) throw studySapuriError_('INVALID_INPUT');
      return studyRewardEvent_('unit:' + offered.unit, today, 0, offered.unit, actor);
    }
  }
  return null;
}

function studyRewardChallenge_(events, source, queue, today) {
  const month = today.slice(0, 7);
  const clear = Array.from(events.values()).find(event => event.eventKey.startsWith('coin:challenge:')
    && event.occurredOn.slice(0, 7) === month);
  const name = queue[0] || clear?.detail;
  if (!name) return null;
  const unit = source?.units.get(studyRewardNormalize_(name));
  const lastDate = unit ? Array.from(unit.days.keys()).pop() : null;
  const last = lastDate ? studyRewardTotals_(studyRewardDayAttempts_(unit.days.get(lastDate), true)) : null;
  const nextMonth = studyRewardDateOffset_(month + '-28', 4).slice(0, 7) + '-01';
  const nextDate = queue.length && lastDate ? [STUDY_REWARD_START,
    studyRewardDateOffset_(lastDate, STUDY_REWARD_RULES.challengeGapDays), clear ? nextMonth : ''].sort().pop() : null;
  return { unit: name, nextDate: nextDate, ready: Boolean(nextDate && today >= nextDate),
    lastPct: last?.total ? Math.floor(last.correct * 100 / last.total) : null, lastDate: lastDate,
    doneThisMonth: Boolean(clear) };
}

function studyRewardState_(events, source, today, role) {
  const rows = Array.from(events.values());
  const confirmed = rows.filter(event => event.type === 'stamp').length;
  const card = confirmed % STUDY_REWARD_RULES.stampsPerCoin;
  const pending = rows.filter(event => event.type === 'tap' && !events.has('stamp:' + event.occurredOn)
    && !events.has('cancel:' + event.occurredOn)).map(event => event.occurredOn).sort();
  const monday = studyRewardDateOffset_(today, -((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const week = Array.from({ length: 7 }, function(_, index) {
    const date = studyRewardDateOffset_(monday, index);
    return { date: date, state: date < STUDY_REWARD_START ? 'before' : date > today ? 'future'
      : events.has('stamp:' + date) ? 'confirmed' : pending.includes(date) ? 'pending' : 'none' };
  });
  const requests = studyRewardRequests_(events);
  const requested = requests.open?.count || 0;
  const unpaid = requested + requests.available.length;
  const latest = source?.badges[source.badges.length - 1] || null;
  const badges = { total: source ? source.badges.length : null, latest: latest };
  const queue = studyRewardQueue_(events).map(entry => entry.detail).filter(unit => !events.has(studyRewardChallengeKey_(unit)));
  const data = { role: role, today: today, startDate: STUDY_REWARD_START, sourceOk: Boolean(source),
    sourceLatest: source?.days[source.days.length - 1] || null,
    stamps: { confirmed: confirmed, card: card, toNext: STUDY_REWARD_RULES.stampsPerCoin - card, pending: pending.length,
      todayState: events.has('stamp:' + today) ? 'confirmed' : pending.includes(today) ? 'pending'
        : events.has('cancel:' + today) ? 'cancelled' : 'none' },
    week: week, coins: { unpaid: unpaid, unpaidYen: unpaid * STUDY_REWARD_RULES.coinYen,
      requested: requested, requestable: requests.available.length, paidYen: requests.paidYen },
    openRequest: requests.open, badges: badges, challenge: studyRewardChallenge_(events, source, queue, today) };
  if (role === 'parent') {
    if (source && source.baseline.size !== STUDY_REWARD_RULES.baselineBadges) badges.baselineMismatch = true;
    data.pendingTaps = pending.map(date => ({ date: date }));
    data.history = rows.filter(event => ['coin', 'request', 'paid'].includes(event.type)).reverse()
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)).slice(0, 50).map(function(event) {
        const parts = event.eventKey.split(':');
        return { occurredOn: event.occurredOn, recordedAt: event.recordedAt,
          kind: event.type === 'coin' ? parts[1] : event.type,
          detail: event.type === 'coin' ? event.detail : '', amount: Number(event.amount),
          number: event.type === 'coin' && parts[1] !== 'stamp' ? null : Number(parts[parts.length - 1]) };
      });
    data.weakUnits = studyRewardWeakUnits_(events, source);
    data.challengeQueue = queue;
    Object.assign(data, studyRewardParentLedger_(events));
  }
  return data;
}

