'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const HEADERS = {
  Lessons: ['date', 'time', 'course', 'unit', 'lesson', 'attempt', 'correct', 'total'],
  Daily: ['date', 'studied', 'questions'],
  Sessions: ['header_date', 'streak_days'],
  Badges: ['date', 'badge'],
};
const LEDGER = 'Study_Reward_Events';
const EVENT_HEADERS = ['eventKey', 'homeId', 'type', 'occurredOn', 'amount', 'detail', 'actor', 'recordedAt'];
const SOURCE_ID = 'synthetic_study_fixture_01';
const HOME = 'fixture-home';
const SECOND_HOME = 'fixture-other-home';
const START = '2026-12-28';
const FIRST = '10倍した数と10でわった数';
const SECOND = '小数のたし算';
const learner = { homeId: HOME, memberUserId: 'youngest_daughter', role: 'self_record' };
const parent = { homeId: HOME, memberUserId: 'father', role: 'admin' };

function setup(date = START) {
  const tables = Object.fromEntries(Object.entries(HEADERS).map(([name, columns]) => [name, [columns.slice()]]));
  const env = { tables, date, actor: learner, canonicalHome: HOME, rows: null, maxRows: 1000,
    authCalls: 0, propertyReads: 0, sourceReads: 0, ledgerReads: 0, writes: [], flushes: 0, locked: false };
  const source = {
    getSheetByName(name) {
      assert.equal(env.locked, false);
      if (!tables[name]) return null;
      return { getDataRange: () => ({ getDisplayValues: () => {
        assert.equal(env.locked, false);
        env.sourceReads++;
        return tables[name].map(row => row.slice());
      } }) };
    },
  };
  const sheet = {
    getLastRow: () => env.rows.length,
    getMaxRows: () => env.maxRows,
    insertRowsAfter(after, count) {
      assert.ok(env.locked);
      assert.equal(after, env.maxRows);
      env.maxRows += count;
    },
    getDataRange: () => ({ getDisplayValues() {
      assert.ok(env.locked);
      env.ledgerReads++;
      const result = env.rows.map(row => row.slice());
      if (env.badReadback && env.flushes) result[result.length - 1][5] = 'readback mismatch';
      return result;
    } }),
    getRange(row, column, height, width) {
      assert.ok(env.locked);
      assert.equal(column, 1);
      assert.ok(row + height - 1 <= env.maxRows);
      let formatted = false;
      return {
        setNumberFormat(format) { assert.equal(format, '@'); formatted = true; return this; },
        setValues(values) {
          assert.ok(env.locked);
          assert.ok(formatted);
          assert.equal(values.length, height);
          assert.equal(row, env.rows.length + 1);
          env.writes.push(JSON.parse(JSON.stringify(values)));
          values.forEach(cells => {
            assert.equal(cells.length, width);
            env.rows.push(Array.from(cells, cell => {
              assert.equal(typeof cell, 'string');
              assert.doesNotMatch(cell, /^[=+\-@']/, 'ledger cells must have no formula or escape prefix');
              return cell;
            }));
          });
        },
      };
    },
  };
  const ledger = {
    getId: () => env.activeId || 'synthetic_active_fixture',
    getSheetByName(name) { assert.ok(env.locked); assert.equal(name, LEDGER); return env.rows ? sheet : null; },
    insertSheet(name) { assert.ok(env.locked); assert.equal(name, LEDGER); assert.equal(env.rows, null); env.rows = []; return sheet; },
  };
  class FixedDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [env.date + 'T00:00:00+09:00']));
    }
  }
  const context = vm.createContext({
    Date: FixedDate,
    authorizeCapability_(actor, capability) {
      assert.equal(capability, 'home.read');
      if (!actor.homeId || actor.denyHome) throw new Error('forbidden fixture');
    },
    resolveFirebaseAuthenticatedActor_() {
      env.authCalls++;
      if (!env.actor) throw Object.assign(new Error('private fixture text'), { code: 'AUTH_TOKEN_INVALID' });
      return env.actor;
    },
    PALURU_CALENDAR_SERVICE_HOME_SECRET: 'fixture-canonical-home-secret',
    loadInternalCalendarSecret_: () => env.canonicalHome,
    json_: value => JSON.parse(JSON.stringify(value)),
    Utilities: { formatDate(value, zone, format) {
      assert.equal(zone, 'Asia/Tokyo');
      assert.equal(format, 'yyyy-MM-dd');
      assert.ok(value instanceof Date);
      return value.toLocaleDateString('sv-SE', { timeZone: zone });
    } },
    PropertiesService: { getScriptProperties: () => ({ getProperty(key) {
      assert.equal(env.locked, false);
      assert.equal(key, 'STUDY_SAPURI_SNAPSHOT_SPREADSHEET_ID');
      env.propertyReads++;
      return SOURCE_ID;
    } }) },
    SpreadsheetApp: {
      getActiveSpreadsheet() { assert.ok(env.locked); return ledger; },
      openById(id) {
        assert.equal(env.locked, false, 'source must be opened before the script lock');
        assert.equal(id, SOURCE_ID);
        if (env.unavailable) throw new Error('private fixture payload');
        return source;
      },
      flush() { assert.ok(env.locked); env.flushes++; },
    },
    LockService: { getScriptLock: () => ({
      waitLock(ms) {
        assert.equal(ms, 10000);
        assert.equal(env.locked, false);
        const onWait = env.onWait;
        env.onWait = null;
        onWait?.();
        env.locked = true;
      },
      releaseLock() { assert.ok(env.locked); env.locked = false; },
    }) },
  });
  for (const path of ['gas/StudySapuriLearningService.js', 'gas/StudyRewardService.js']) {
    vm.runInContext(fs.readFileSync(path, 'utf8'), context, { filename: path });
  }
  env.call = (action = 'get', fields = {}) => context.studyReward_({ action: 'studyReward.' + action, auth: {}, ...fields });
  env.http = () => {
    const json = context.json_;
    vm.runInContext(fs.readFileSync('gas/Code.js', 'utf8'), context, { filename: 'gas/Code.js' });
    context.json_ = json;
    return {
      get: action => context.doGet({ parameter: { action } }),
      post: body => context.doPost({ postData: { contents: JSON.stringify(body) } }),
    };
  };
  env.ok = (action, fields) => {
    const result = env.call(action, fields);
    assert.equal(result.success, true, result.error?.code);
    assert.equal(result.schemaVersion, 'study-reward-1.0');
    assert.equal(result.error, null);
    return result.data;
  };
  env.keys = prefix => (env.rows || []).slice(1).map(row => row[0]).filter(key => key.startsWith(prefix || ''));
  env.add = (table, row) => tables[table].push(tables[table][0].map(field => String(row[field] ?? '')));
  env.lesson = (on, unit, correct, total, extra = {}) => env.add('Lessons', {
    date: on, course: '架空教科', unit: '非採用の列', lesson: unit + ' 道場①', time: '8:05',
    attempt: '初回', correct, total, ...extra,
  });
  env.badge = (date, badge) => env.add('Badges', { date, badge });
  env.coins = () => env.keys('coin:').filter(key => {
    const row = env.rows.find(entry => entry[0] === key);
    return row[1] === HOME;
  });
  return env;
}

test('normal Mini POST dispatches reward requests; GET and invalid action shapes cannot reach the ledger', () => {
  const w = setup();
  const { get, post } = w.http();
  assert.equal(get('studyReward.get').success, false);
  assert.equal(post({ action: 'studyReward.unlisted' }).error.code, 'INVALID_INPUT');
  assert.equal(post({ action: ['studyReward.get'] }).error.code, 'INVALID_INPUT');
  assert.equal(w.authCalls, 0);
  assert.equal(w.propertyReads, 0);
  assert.equal(post({ action: 'studyReward.get', auth: {} }).data.role, 'learner');
});

test('startup, named columns, Daily, streak, and Lessons produce distinct JST stamps; re-sync is append-free', () => {
  const w = setup('2026-12-30');
  w.lesson('2026-12-27', '架空単元', 3, 5);
  w.lesson('2026-02-30', '無効な日', 4, 5);
  w.lesson('2026-12-31', '未来の日', 4, 5);
  w.add('Daily', { date: '2026-12-27', studied: 'あり' });
  const initial = w.ok();
  assert.equal(initial.sourceOk, true);
  assert.equal(initial.stamps.confirmed, 0);
  assert.deepEqual(w.keys(), ['start', 'unit:' + FIRST, 'unit:' + SECOND]);
  assert.deepEqual(JSON.parse(w.rows[1][5]), {
    baselineBadges: 9, stampsPerCoin: 3, coinYen: 100, challengeGapDays: 7, challengePassPct: 80, challengePerMonth: 1,
  });
  w.tables.Daily[0].reverse();
  w.add('Daily', { date: '2026/12/28', questions: 1 });
  w.lesson('2026-12-30', '別教科', 0, 1);
  w.add('Sessions', { header_date: '2026-12-30', streak_days: 2 });
  const data = w.ok();
  assert.equal(data.sourceLatest, '2026-12-30');
  assert.deepEqual(data.stamps, { confirmed: 3, card: 0, toNext: 3, pending: 0, todayState: 'confirmed' });
  assert.deepEqual(data.week.map(day => day.state), ['confirmed', 'confirmed', 'confirmed', 'future', 'future', 'future', 'future']);
  assert.deepEqual(w.coins(), ['coin:stamp:1']);
  assert.deepEqual(w.rows[0], EVENT_HEADERS);
  assert.deepEqual(w.rows.filter(row => row[2] === 'stamp').map(row => row[5]), ['mail', 'mail', 'mail']);
  assert.equal(w.writes.length, 3);
  assert.equal(w.flushes, 2);
  w.ok();
  assert.equal(w.writes.length, 3);
});

test('late rows and vanished imports cannot take away stamps or duplicate stamp coins', () => {
  const w = setup('2026-12-31');
  w.add('Daily', { date: '2026-12-31', studied: '○' });
  w.add('Daily', { date: '2026-12-30', studied: 'なし', questions: 1 });
  assert.equal(w.ok().stamps.confirmed, 2);
  w.add('Daily', { date: START, studied: 'あり' });
  assert.equal(w.ok().coins.unpaidYen, 100);
  w.tables.Daily.length = 1;
  const result = w.ok();
  assert.equal(result.sourceLatest, null);
  assert.equal(result.stamps.confirmed, 3);
  assert.deepEqual(w.coins(), ['coin:stamp:1']);
});

test('streak backfill is capped and neither future nor before-start dates create stamps', () => {
  const w = setup('2028-03-01');
  w.add('Sessions', { header_date: '2028-03-01', streak_days: 1000 });
  w.add('Sessions', { header_date: '2028-03-02', streak_days: 1000 });
  assert.equal(w.ok().stamps.confirmed, 400);
  assert.ok(!w.keys().includes('stamp:2028-03-02'));
  const v = setup('2026-12-30');
  v.add('Sessions', { header_date: '2026-12-30', streak_days: 1000 });
  assert.equal(v.ok().stamps.confirmed, 3);
  const before = setup('2026-12-27');
  assert.deepEqual(before.ok('tap').week.map(day => day.state), Array(7).fill('before'));
  assert.deepEqual(before.keys('tap:'), []);
});

test('overlapping tablet taps and mail produce one tap and one stamp', () => {
  const w = setup();
  w.onWait = () => w.ok('tap');
  assert.equal(w.ok('tap').stamps.todayState, 'pending');
  assert.equal(w.keys('tap:').length, 1);
  w.add('Daily', { date: START, questions: 1 });
  assert.equal(w.ok('tap').stamps.todayState, 'confirmed');
  assert.equal(w.keys('stamp:').length, 1);
  assert.equal(w.keys('tap:').length, 1);
});

test('manual confirmations grant stamp coins; cancellation is idempotent and mail can supersede it', () => {
  const w = setup('2026-12-30');
  w.add('Sessions', { header_date: '2026-12-29', streak_days: 2 });
  w.ok('tap');
  w.actor = parent;
  assert.equal(w.ok('confirmTap', { date: w.date }).coins.unpaidYen, 100);
  w.ok('confirmTap', { date: w.date });
  assert.equal(w.rows.find(row => row[0] === 'stamp:' + w.date)[5], 'parent');
  assert.equal(w.call('cancelTap', { date: w.date }).error.code, 'CONFLICT');
  assert.equal(w.call('confirmTap', { date: START }).error.code, 'INVALID_INPUT');
  w.date = '2026-12-31';
  w.actor = learner;
  w.ok('tap');
  w.actor = parent;
  assert.equal(w.ok('cancelTap', { date: w.date }).stamps.todayState, 'cancelled');
  w.ok('cancelTap', { date: w.date });
  assert.equal(w.keys('cancel:').length, 1);
  assert.equal(w.call('confirmTap', { date: w.date }).error.code, 'CONFLICT');
  w.lesson(w.date, '架空単元', 1, 1);
  assert.equal(w.ok().stamps.todayState, 'confirmed');
  assert.deepEqual(w.ok().pendingTaps, []);
});

test('normalized badges exclude baseline names, deduplicate, and keep literal text in the ledger', () => {
  const w = setup();
  for (let i = 1; i <= 9; i++) w.badge('2026-12-20', '基準 ' + i);
  w.badge(START, '基準１');
  for (const name of ['＝試験', '+試験', '-試験', '@試験', "'試験"]) w.badge(START, name);
  w.badge(START, "　= + - @ ' 試験");
  w.badge(START, " = + - @ ' ");
  const child = w.ok();
  assert.equal(child.coins.unpaid, 1);
  assert.equal(child.badges.total, 16);
  assert.deepEqual(child.badges.latest, { date: START, badge: '試験' });
  assert.ok(!Object.hasOwn(child.badges, 'baselineMismatch'));
  w.actor = parent;
  assert.equal(w.ok().badges.baselineMismatch, undefined);
  w.tables.Badges.splice(2, 1);
  assert.equal(w.ok().badges.baselineMismatch, true);
  assert.deepEqual(w.coins(), ['coin:badge:試験']);
  assert.deepEqual(w.rows.find(row => row[0] === 'coin:badge:試験').slice(4, 6), ['100', '試験']);
});

test('challenge enforces first attempts, ignored partial retries, 6/7 days, 79/80%, and calendar-month queue order', () => {
  const w = setup('2027-02-08');
  w.lesson('2026-12-22', FIRST, 2, 10);
  w.lesson(START, FIRST, 5, 5);
  w.lesson('2027-01-04', FIRST, 79, 100);
  w.lesson('2027-01-04', FIRST, 100, 100, { time: '10:05', attempt: '解き直し' });
  w.lesson('2027-01-04', FIRST, 100, 100, { time: '8:05', attempt: '解き直し' });
  w.lesson('2027-01-11', FIRST, 4, 5, { attempt: '解き直し', time: '07:59' });
  w.lesson('2027-01-11', FIRST, 1, 5, { lesson: FIRST + ' 道場②' });
  w.lesson('2027-01-18', FIRST, 4, 5);
  w.lesson('2027-01-04', SECOND, 1, 5);
  w.lesson('2027-01-11', SECOND, 5, 5); // before the first unit's coin
  w.lesson('2027-01-18', SECOND, 5, 5);
  w.lesson('2027-01-25', SECOND, 5, 5);
  w.lesson('2027-02-01', SECOND, 4, 5);
  w.date = '2027-01-04';
  assert.equal(w.ok().challenge.lastPct, 79);
  assert.equal(w.keys('coin:challenge:').length, 0);
  w.date = '2027-01-11';
  assert.equal(w.ok().challenge.lastPct, 20);
  assert.equal(w.keys('coin:challenge:').length, 0);
  w.date = '2027-01-18';
  let data = w.ok();
  assert.deepEqual(w.keys('coin:challenge:'), ['coin:challenge:' + FIRST]);
  assert.equal(w.rows.find(row => row[0] === 'coin:challenge:' + FIRST)[3], '2027-01-18');
  assert.equal(data.challenge.unit, SECOND);
  assert.equal(data.challenge.doneThisMonth, true);
  assert.equal(data.challenge.nextDate, '2027-02-01');
  w.date = '2027-01-31';
  assert.equal(w.ok().challenge.nextDate, '2027-02-01');
  assert.equal(w.keys('coin:challenge:').length, 1);
  w.date = '2027-02-08';
  data = w.ok();
  assert.deepEqual(w.keys('coin:challenge:'), ['coin:challenge:' + FIRST, 'coin:challenge:' + SECOND]);
  assert.equal(w.rows.find(row => row[0] === 'coin:challenge:' + SECOND)[3], '2027-02-01');
  assert.equal(data.challenge.doneThisMonth, true);
  w.ok();
  assert.equal(w.keys('coin:challenge:').length, 2);
});

test('parent can queue only offered weak units scored from sorted first-ever full attempts', () => {
  const w = setup('2027-01-15');
  w.lesson('2027-01-02', '=架空単元', 10, 10, { time: '10:05' });
  w.lesson('2027-01-02', "　= + - @ ' 架空単元", 2, 10, { time: '8:05' });
  w.lesson('2027-01-09', '＠架空単元', 10, 10);
  w.lesson('2027-01-10', '', 1, 5, { lesson: " = + - @ ' " });
  w.lesson('2027-01-10', '合格単元', 4, 5);
  w.lesson('2027-01-10', '少数問題', 1, 4);
  w.actor = parent;
  assert.deepEqual(w.ok().weakUnits, [
    { unit: '架空単元', questions: 10, lastDate: '2027-01-09', recheckOn: '2027-01-16', queued: false, pct: 20 },
  ]);
  assert.equal(w.call('addChallenge', { unit: '合格単元' }).error.code, 'INVALID_INPUT');
  const result = w.ok('addChallenge', { unit: '架空単元' });
  assert.deepEqual(result.challengeQueue, [FIRST, SECOND, '架空単元']);
  assert.equal(result.weakUnits[0].queued, true);
  assert.equal(w.call('addChallenge', { unit: '架空単元' }).error.code, 'INVALID_INPUT');
  assert.equal(w.rows.find(row => row[0] === 'unit:架空単元')[5], '架空単元');
});

test('two devices can create only one open request; later coins survive repeat payment', () => {
  const w = setup();
  w.badge(START, '架空バッジ一');
  w.onWait = () => w.ok('request');
  assert.deepEqual(w.ok('request').openRequest, { number: 1, count: 1, yen: 100, on: START });
  assert.deepEqual(w.keys('request:'), ['request:1']);
  w.badge(START, '架空バッジ二');
  let result = w.ok('request');
  assert.deepEqual(result.coins, { unpaid: 2, unpaidYen: 200, requested: 1, requestable: 1, paidYen: 0 });
  assert.equal(result.openRequest.count, 1);
  w.actor = parent;
  assert.equal(w.call('pay', { request: 3 }).error.code, 'INVALID_INPUT');
  w.ok('pay', { request: 1 });
  result = w.ok('pay', { request: 1 });
  assert.equal(result.openRequest, null);
  assert.deepEqual(result.coins, { unpaid: 1, unpaidYen: 100, requested: 0, requestable: 1, paidYen: 100 });
  assert.deepEqual(w.keys('paid:'), ['paid:1']);
  assert.deepEqual(result.history.map(event => event.kind), ['paid', 'badge', 'request', 'badge']);
  const first = { kind: 'badge', occurredOn: START, detail: '架空バッジ一', amount: 100 };
  assert.deepEqual(result.requests, [{ number: 1, on: START, yen: 100, paid: true, paidOn: START, coins: [first] }]);
  assert.deepEqual(result.coinLedger, [{ ...first, detail: '架空バッジ二' }, first]);
  w.actor = learner;
  const learnerState = w.ok('request');
  assert.equal(learnerState.openRequest.number, 2);
  assert.equal('requests' in learnerState || 'coinLedger' in learnerState, false, 'the lists are for parents only');
});

test('parent request lists use the ledger, not record times or the 50-row history', () => {
  const w = setup();
  w.badge(START, '架空バッジ一');
  w.ok('request');
  w.badge(START, '架空バッジ二');
  w.ok();
  // Overlapping calls stamp their time before the lock, so times can disagree with the ledger order.
  const time = w.rows[0].indexOf('recordedAt');
  w.rows.find(row => row[0].endsWith('架空バッジ一'))[time] = '2027-01-01T00:00:09.000Z';
  w.rows.find(row => row[0].endsWith('架空バッジ二'))[time] = '2027-01-01T00:00:01.000Z';
  w.rows.find(row => row[0] === 'request:1')[time] = '2027-01-01T00:00:05.000Z';
  // A damaged amount or date must not contradict the balance.
  w.rows.find(row => row[0] === 'request:1')[w.rows[0].indexOf('amount')] = '999';
  w.actor = parent;
  w.ok('pay', { request: 1 });
  w.rows.find(row => row[0] === 'paid:1')[w.rows[0].indexOf('occurredOn')] = '';
  for (let index = 0; index < 60; index += 1) w.badge(START, '架空の追加' + index);
  w.actor = parent;
  const result = w.ok();
  assert.equal(result.history.length, 50);
  assert.deepEqual(result.requests[0].coins.map(coin => coin.detail), ['架空バッジ一']);
  assert.deepEqual([result.requests[0].yen, result.requests[0].paid, result.requests[0].paidOn], [100, true, null]);
  assert.equal(result.coinLedger.length, 62);
  assert.equal(result.coinLedger.reduce((total, coin) => total + coin.amount, 0), result.coins.unpaidYen + result.coins.paidYen);
});

test('all actions enforce the matrix and reject client routing fields before authentication', () => {
  const actions = {
    get: {}, tap: {}, request: {}, confirmTap: { date: START }, cancelTap: { date: START },
    pay: { request: 1 }, addChallenge: { unit: '架空単元' },
  };
  const member = (memberUserId, role, extra) => ({ homeId: HOME, memberUserId, role, ...extra });
  const actors = [
    [learner, 'learner'], [member('youngest_daughter', ''), 'learner'], [parent, 'parent'],
    [member('mother', 'self_record'), 'parent'], [member('father', 'guardian'), 'parent'],
    [member('eldest_son', 'admin'), 'parent'], [member('youngest_daughter', 'guardian'), null],
    [member('second_son', 'self_record'), null], [member('eldest_son', 'self_record'), null],
    [member('eldest_daughter', 'guardian'), null], [member('father', 'admin', { denyHome: true }), null],
    [member('father', 'admin', { homeId: SECOND_HOME }), null], [null, null],
  ];
  for (const [actor, role] of actors) {
    for (const [action, fields] of Object.entries(actions)) {
      const w = setup();
      w.actor = actor;
      const result = w.call(action, fields);
      const allowed = role && (action === 'get' || (['tap', 'request'].includes(action) ? role === 'learner' : role === 'parent'));
      if (!allowed) {
        assert.equal(result.error.code, actor ? 'FORBIDDEN' : 'UNAUTHENTICATED', action);
        assert.equal(w.propertyReads + w.sourceReads + w.ledgerReads, 0, action);
        assert.ok(!JSON.stringify(result).includes('private fixture text'));
      } else {
        assert.equal(w.propertyReads, 1, action);
        if (result.success) assert.equal(result.data.role, role, action);
        else assert.equal(result.error.code, 'INVALID_INPUT', action); // fixture has no matching parent target yet
      }
      const calls = w.authCalls;
      assert.equal(w.call(action, { ...fields, homeId: HOME }).error.code, 'INVALID_INPUT');
      assert.equal(w.authCalls, calls);
    }
  }
  const w = setup();
  for (const fields of [{ request: '1' }, { request: 1.5 }, { request: 0 }, {}]) {
    assert.equal(w.call('pay', fields).error.code, 'INVALID_INPUT');
  }
  assert.equal(w.call('confirmTap', { date: '2026-12-99' }).error.code, 'INVALID_INPUT');
  assert.equal(w.authCalls, 0);
});

test('source errors allow ledger actions but block addChallenge; source spreadsheet cannot also be the ledger', () => {
  const w = setup('2026-12-30');
  w.badge(START, '架空バッジ');
  w.add('Sessions', { header_date: '2026-12-29', streak_days: 2 });
  w.ok();
  delete w.tables.Badges;
  let data = w.ok();
  assert.equal(data.sourceOk, false);
  assert.equal(data.sourceLatest, null);
  assert.deepEqual(data.badges, { total: null, latest: null });
  assert.equal(data.coins.unpaidYen, 100);
  w.actor = parent;
  const challenge = { unit: '架空単元' };
  assert.equal(w.call('addChallenge', challenge).error.code, 'INVALID_SOURCE');
  w.tables.Badges = [['date', 'incorrect_header']];
  assert.equal(w.call('addChallenge', challenge).error.code, 'INVALID_SOURCE');
  w.unavailable = true;
  assert.equal(w.call('addChallenge', challenge).error.code, 'SERVICE_UNAVAILABLE');

  w.actor = learner;
  data = w.ok('tap');
  assert.equal(data.sourceOk, false);
  assert.equal(data.stamps.todayState, 'pending');
  w.actor = parent;
  data = w.ok('confirmTap', { date: w.date });
  assert.equal(data.sourceOk, false);
  assert.equal(data.stamps.todayState, 'confirmed');
  assert.equal(data.coins.unpaidYen, 200);

  w.date = '2026-12-31';
  w.actor = learner;
  w.ok('tap');
  w.actor = parent;
  data = w.ok('cancelTap', { date: w.date });
  assert.equal(data.sourceOk, false);
  assert.equal(data.stamps.todayState, 'cancelled');

  w.actor = learner;
  data = w.ok('request');
  assert.equal(data.sourceOk, false);
  assert.deepEqual(data.openRequest, { number: 1, count: 2, yen: 200, on: w.date });
  assert.deepEqual(JSON.parse(w.rows.find(row => row[0] === 'request:1')[5]), ['coin:badge:架空バッジ', 'coin:stamp:1']);
  w.actor = parent;
  data = w.ok('pay', { request: 1 });
  assert.equal(data.sourceOk, false);
  assert.equal(data.openRequest, null);
  assert.equal(data.coins.paidYen, 200);
  w.activeId = SOURCE_ID;
  assert.equal(w.call('get').error.code, 'NOT_CONFIGURED');
});

test('ledger isolates homes, handles duplicate keys first-wins, grows as needed and verifies readback', () => {
  const w = setup();
  w.maxRows = 2;
  w.rows = [EVENT_HEADERS.slice(), ['coin:stamp:1', SECOND_HOME, 'coin', START, '100', '', 'system', 't']];
  w.add('Sessions', { header_date: '2026-12-30', streak_days: 3 });
  w.date = '2026-12-30';
  assert.equal(w.ok().coins.unpaid, 1);
  assert.equal(w.rows.filter(row => row[0] === 'coin:stamp:1').length, 2);
  w.rows.push(['coin:stamp:1', HOME, 'coin', START, '999', '', 'system', 't']);
  w.actor = parent;
  assert.equal(w.ok().history[0].amount, 100);
  const v = setup();
  v.badReadback = true;
  assert.equal(v.call('tap').error.code, 'CONFLICT');
  v.badReadback = false;
  assert.equal(v.ok('tap').stamps.todayState, 'pending');
  assert.equal(v.keys('tap:').length, 1);
  assert.ok(v.ledgerReads >= 3);
});


test('rows without study evidence give no stamp', () => {
  const w = setup('2026-12-30');
  w.add('Lessons', { date: START });
  w.add('Sessions', { header_date: '2026-12-29', streak_days: 0 });
  w.add('Sessions', { header_date: '2026-12-30' });
  w.add('Daily', { date: '2026-12-30', studied: 'なし', questions: 0 });
  assert.equal(w.ok().stamps.confirmed, 0);
  w.lesson('2026-12-30', '架空単元', 1, 1);
  assert.equal(w.ok().stamps.confirmed, 1);
});

test('a badge renamed on its date is not paid again, while another new badge on that date is', () => {
  const w = setup('2026-12-29');
  w.badge(START, '架空バッジ');
  assert.equal(w.ok().coins.unpaid, 1);
  w.tables.Badges[1][1] = '架空バッジ（訂正）';
  assert.equal(w.ok().coins.unpaid, 1);
  assert.equal(w.ok().coins.unpaid, 1);
  w.badge(START, '別の架空バッジ');
  assert.equal(w.ok().coins.unpaid, 2);
  assert.equal(w.ok().coins.unpaid, 2);
  w.badge('2026-12-29', '翌日の架空バッジ');
  assert.equal(w.ok().coins.unpaid, 3);
});

test('a challenge has no minimum question count', () => {
  const w = setup('2027-01-04');
  w.lesson(START, FIRST, 1, 4);
  w.lesson('2027-01-04', FIRST, 4, 4);
  assert.equal(w.ok().coins.unpaid, 1);
});
