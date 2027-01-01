'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const elements = new Map();
const documentHandlers = {};
const windowHandlers = {};
const requests = [];
const scheduled = [];
const clearedTimers = [];
function memoRequestDate(url, options) {
  if (options && options.body) return JSON.parse(options.body).date;
  return new URL(String(url)).searchParams.get('date');
}
let fetchImpl = async (url, options) => {
  requests.push(JSON.stringify({ url: String(url), body: options && options.body || '' }));
  return { ok: true, status: 200, json: async () => ({ success: true, items: [], count: 0, warnings: [] }) };
};

function classList() {
  const values = new Set();
  return {
    add: (...names) => names.forEach((name) => values.add(name)),
    remove: (...names) => names.forEach((name) => values.delete(name)),
    contains: (name) => values.has(name),
    toggle: (name, force) => force === undefined ? !values.has(name) : force,
  };
}

function element(selector) {
  if (elements.has(selector)) return elements.get(selector);
  const value = {
    value: '', textContent: '', innerHTML: '', dataset: {}, checked: false, disabled: false, options: [],
    classList: classList(),
    addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    closest() { return null; }, setAttribute() {}, getAttribute() { return ''; },
    insertAdjacentHTML(position, html) { this.innerHTML += html; },
    focus() {}, reset() {}, showModal() {}, close() {}, scrollIntoView() {},
    getBoundingClientRect() { return { top: 0, bottom: 100, height: 100 }; },
  };
  elements.set(selector, value);
  return value;
}

const storage = new Map();
const context = {
  console, Date, Intl, JSON, Math, Number, Object, Array, String, RegExp, Error,
  Uint8Array, URL, URLSearchParams, Promise, AbortController, setTimeout, clearTimeout,
  crypto: { randomUUID: () => '11111111-1111-4111-8111-111111111111', getRandomValues: (bytes) => bytes.fill(1) },
  localStorage: {
    getItem: (key) => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, String(value)),
  },
  navigator: {},
  location: { reload() {} },
  window: {
    innerHeight: 800,
    addEventListener: (type, handler) => { windowHandlers[type] = handler; },
    setTimeout: (handler, delay) => { scheduled.push({ handler, delay }); return scheduled.length; },
    clearTimeout: (id) => { clearedTimers.push(id); },
  },
  document: {
    visibilityState: 'hidden',
    body: { classList: classList() },
    documentElement: { clientHeight: 800 },
    querySelector: element,
    querySelectorAll: () => [],
    addEventListener: (type, handler) => { documentHandlers[type] = handler; },
    dispatchEvent: event => documentHandlers[event.type]?.(event),
  },
  CustomEvent: class CustomEvent { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } },
  requestAnimationFrame: (handler) => handler(),
  FormData: function() { return { get: () => 'Normal' }; },
  fetch: (...args) => fetchImpl(...args),
};
vm.createContext(context);
new vm.Script(appSource, { filename: 'app.js' }).runInContext(context);
context.refreshBuildVersion_ = () => {};
vm.runInContext('appAuthenticationState = \"active_member\"; activeMembershipContext = { capabilities: [\"home.read\", \"health.self.read\"] }; firebaseAuthService = { getAuthEnvelope: async () => ({ provider: \"firebase\", idToken: \"test-firebase-token\" }) };', context);

function at(value) { return Date.parse(value); }
function call(name, ...args) { return context[name](...args); }
function assert(condition, message) { if (!condition) throw new Error(message); }
function timed(id, start, end) {
  return { id, sourceType: 'google_calendar', allDay: false, startAt: start, endAt: end, eventStartTime: start.slice(11, 16), reasons: ['calendar_event_today_timed'] };
}
function allDay(id, start, exclusiveEnd) {
  return { id, sourceType: 'google_calendar', allDay: true, eventStart: start, eventEnd: exclusiveEnd, startAt: start, endAt: exclusiveEnd, reasons: ['calendar_event_today'] };
}
function result(items) { return { success: true, items, count: items.length, warnings: [] }; }
function response(body) { return { ok: true, status: 200, json: async () => body }; }
function useAlwaysTomorrowProfile() {
  vm.runInContext('userProfile = {...DEFAULT_PROFILE, tomorrowScheduleStartTime: "00:00"}', context);
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('17:59 shows only unfinished today calendar and keeps non-calendar candidates', () => {
  const now = at('2026-07-18T17:59:00+09:00');
  const plan = call('getRollingCalendarRequestPlan', now, '18:00');
  const output = call('buildRollingNotificationResult', result([
    { id: 'task', sourceType: 'paluru', endAt: '2026-07-18 10:00' },
    timed('ended', '2026-07-18 16:00', '2026-07-18 17:59'),
    timed('active', '2026-07-18 17:30', '2026-07-18 18:30'),
  ]), result([timed('tomorrow', '2026-07-19 09:00', '2026-07-19 10:00')]), plan, now);
  assert(!plan.includeTomorrow, 'tomorrow enabled before threshold');
  assert(output.items.some((item) => item.id === 'task'), 'non-calendar candidate was filtered');
  assert(!output.items.some((item) => item.id === 'ended'), 'endDateTime=now remained visible');
  assert(output.items.some((item) => item.id === 'active'), 'active event disappeared');
  assert(!output.items.some((item) => item.id === 'tomorrow'), 'tomorrow event appeared early');
});

test('18:00 and 23:59 include tomorrow; 20:00 filters only ended calendar', () => {
  ['2026-07-18T18:00:00+09:00', '2026-07-18T23:59:00+09:00'].forEach((value) => {
    assert(call('getRollingCalendarRequestPlan', at(value), '18:00').includeTomorrow, 'tomorrow missing at ' + value);
  });
  const now = at('2026-07-18T20:00:00+09:00');
  const plan = call('getRollingCalendarRequestPlan', now, '18:00');
  const output = call('buildRollingNotificationResult', result([
    timed('past', '2026-07-18 18:00', '2026-07-18 19:00'),
    timed('current', '2026-07-18 19:30', '2026-07-18 20:30'),
  ]), result([timed('next', '2026-07-19 08:00', '2026-07-19 09:00')]), plan, now);
  assert(!output.items.some((item) => item.id === 'past'), 'finished event remained');
  assert(output.items.some((item) => item.id === 'current'), 'current event missing');
  assert(output.items.some((item) => item.id === 'next'), 'tomorrow event missing');
});

test('midnight rolls former tomorrow into today and hides the new tomorrow until threshold', () => {
  const plan = call('getRollingCalendarRequestPlan', at('2026-07-19T00:00:00+09:00'), '18:00');
  assert(plan.today === '2026-07-19' && plan.tomorrow === '2026-07-20', 'date did not roll');
  assert(plan.includeTomorrow === false, 'new tomorrow remained visible at midnight');
});

test('all-day exclusive end and multi-day end are respected; missing end stays with warning', () => {
  const now = at('2026-07-18T20:00:00+09:00');
  const plan = call('getRollingCalendarRequestPlan', now, '18:00');
  const missing = { id: 'missing', sourceType: 'google_calendar', allDay: false, startAt: '2026-07-18 10:00' };
  const output = call('buildRollingNotificationResult', result([
    allDay('today', '2026-07-18', '2026-07-19'),
    allDay('expired-all-day', '2026-07-17', '2026-07-18'),
    timed('multi', '2026-07-17 09:00', '2026-07-19 09:00'),
    missing,
  ]), null, plan, now);
  assert(output.items.some((item) => item.id === 'today'), 'all-day event disappeared before 24:00');
  assert(!output.items.some((item) => item.id === 'expired-all-day'), 'exclusive all-day end ignored');
  assert(output.items.some((item) => item.id === 'multi'), 'multi-day event disappeared early');
  assert(output.items.some((item) => item.id === 'missing'), 'missing-end event was silently hidden');
  assert(output.warnings.includes('calendar_end_missing'), 'missing-end warning absent');
});

test('multi-day and all-day occurrences returned by both days are shown once in today', () => {
  const now = at('2026-07-18T20:00:00+09:00');
  const plan = call('getRollingCalendarRequestPlan', now, '18:00');
  const multi = { ...timed('gcal:multi', '2026-07-18 10:00', '2026-07-19 10:00'), sourceId: 'stable-multi' };
  const wholeDay = { ...allDay('gcal:all', '2026-07-18', '2026-07-20'), sourceId: 'stable-all' };
  const output = call('buildRollingNotificationResult', result([multi, wholeDay]), result([multi, wholeDay]), plan, now);
  assert(output.items.filter((item) => item.sourceId === 'stable-multi').length === 1, 'multi-day event duplicated');
  assert(output.items.filter((item) => item.sourceId === 'stable-all').length === 1, 'all-day event duplicated');
  assert(output.items.every((item) => item.rollingDay === 'today'), 'continued event was not kept in today');
});

test('different recurring instances sharing a stable ID remain separate', () => {
  const now = at('2026-07-18T20:00:00+09:00');
  const plan = call('getRollingCalendarRequestPlan', now, '18:00');
  const current = { ...timed('series', '2026-07-18 19:00', '2026-07-19 10:00'), sourceId: 'recurring-series' };
  const next = { ...timed('series', '2026-07-19 19:00', '2026-07-19 20:00'), sourceId: 'recurring-series' };
  const output = call('buildRollingNotificationResult', result([current]), result([current, next]), plan, now);
  assert(output.items.filter((item) => item.sourceId === 'recurring-series').length === 2, 'separate recurrence instance was collapsed');
  assert(output.items.some((item) => item.rollingDay === 'today') && output.items.some((item) => item.rollingDay === 'tomorrow'), 'recurrence groups wrong');
});

test('fallback composite key deduplicates only sufficiently identified occurrences', () => {
  const now = at('2026-07-18T20:00:00+09:00');
  const plan = call('getRollingCalendarRequestPlan', now, '18:00');
  const identified = { ...timed('', '2026-07-18 19:00', '2026-07-19 10:00'), id: '', title: 'safe fallback' };
  const incompleteToday = { id: '', sourceType: 'google_calendar', allDay: false, title: 'incomplete' };
  const incompleteTomorrow = { id: '', sourceType: 'google_calendar', allDay: false, title: 'incomplete' };
  const output = call('buildRollingNotificationResult', result([identified, incompleteToday]), result([identified, incompleteTomorrow]), plan, now);
  assert(output.items.filter((item) => item.title === 'safe fallback').length === 1, 'safe fallback occurrence duplicated');
  assert(output.items.filter((item) => item.title === 'incomplete').length === 2, 'insufficient fallback data collapsed unrelated events');
});

test('calendar groups order all-day first and omit empty today heading', () => {
  const now = at('2026-07-18T20:00:00+09:00');
  const plan = call('getRollingCalendarRequestPlan', now, '18:00');
  const output = call('buildRollingNotificationResult', result([]), result([
    timed('late', '2026-07-19 11:00', '2026-07-19 12:00'),
    allDay('all-day', '2026-07-19', '2026-07-20'),
    timed('early', '2026-07-19 08:00', '2026-07-19 09:00'),
  ]), plan, now);
  assert(output.items.map((item) => item.id).join(',') === 'all-day,early,late', 'day ordering wrong');
  const html = call('renderRollingNotificationItems', output.items, true);
  assert(!html.includes('今日の残り') && html.includes('明日の予定'), 'empty today group heading rendered');
});

test('display limit preserves non-calendar order and reserves today and tomorrow groups', () => {
  const items = [1, 2, 3, 4, 5].map((id) => ({ id: 'task-' + id, sourceType: 'paluru' }));
  items.push({ id: 'today', sourceType: 'google_calendar', rollingDay: 'today' });
  items.push({ id: 'tomorrow', sourceType: 'google_calendar', rollingDay: 'tomorrow' });
  const selected = call('selectRollingNotificationItems', items, 5, true);
  assert(selected.filter((item) => item.sourceType === 'paluru').map((item) => item.id).join(',') === 'task-1,task-2,task-3', 'non-calendar order changed');
  assert(selected.some((item) => item.id === 'today') && selected.some((item) => item.id === 'tomorrow'), 'calendar group was hidden by display limit');
});

test('setting time changes threshold and profile default is centralized', () => {
  const now = at('2026-07-18T17:59:00+09:00');
  assert(call('getRollingCalendarRequestPlan', now, '17:00').includeTomorrow, 'custom threshold ignored');
  assert(call('getTomorrowScheduleStartTime', {}).toString() === '18:00', 'default threshold changed');
});

test('nearest boundary is event end, then threshold, then midnight', () => {
  const now = at('2026-07-18T17:00:00+09:00');
  const eventEnd = at('2026-07-18T17:30:00+09:00');
  assert(call('getNextNotificationBoundaryAt', [timed('next', '2026-07-18 17:10', '2026-07-18 17:30')], now, '18:00') === eventEnd, 'nearest event end not selected');
  assert(call('getNextNotificationBoundaryAt', [], now, '18:00') === at('2026-07-18T18:00:00+09:00'), 'threshold boundary not selected');
  assert(call('getNextNotificationBoundaryAt', [], at('2026-07-18T20:00:00+09:00'), '18:00') === at('2026-07-19T00:00:00+09:00'), 'midnight boundary not selected');
});

test('boundary scheduler uses one-shot timeout for the nearest boundary', () => {
  scheduled.length = 0;
  clearedTimers.length = 0;
  vm.runInContext('notificationBoundaryTimerEnabled = true', context);
  const realNow = Date.now();
  const plan = call('getRollingCalendarRequestPlan', realNow, '18:00');
  const end = call('addRollingDays', plan.today, 1) + ' 00:00';
  call('scheduleNotificationBoundary', [timed('boundary', end, end)]);
  assert(scheduled.length === 1 && scheduled[0].delay > 0, 'one-shot boundary timer was not scheduled');
  call('scheduleNotificationBoundary', [timed('boundary', end, end)]);
  assert(scheduled.length === 2 && clearedTimers.includes(1), 'existing timer was not cleared before rescheduling');
  const exactNow = at('2026-07-18T17:30:00+09:00');
  const next = call('getNextNotificationBoundaryAt', [timed('ended', '2026-07-18 17:00', '2026-07-18 17:30')], exactNow, '18:00');
  assert(next > exactNow, 'reached boundary was scheduled again');
});

test('Home uses one shared Today Paruru aggregate request after the switch time', async () => {
  useAlwaysTomorrowProfile();
  const starters = [];
  const resolvers = [];
  fetchImpl = (url, options) => new Promise((resolve) => {
    starters.push(JSON.parse(options.body));
    resolvers.push(() => resolve(response(result([]))));
  });
  const pending = call('fetchNotificationCandidates');
  await Promise.resolve();
  assert(starters.length === 1, 'Home made more than one aggregate request');
  assert(starters[0].action === 'todayParuruContext', 'Home did not use the shared aggregate action');
  resolvers.forEach((resolve) => resolve());
  await pending;
});

test('shared aggregate response is returned unchanged by Home', async () => {
  fetchImpl = async () => response({ success: true, items: [{ id: 'today-task', sourceType: 'paluru', title: 'today' }], count: 1, includeTomorrow: true, warnings: ['calendar_events_unavailable'] });
  const output = await call('fetchNotificationCandidates');
  assert(output.items.length === 1 && output.items[0].id === 'today-task', 'aggregate item was changed');
  assert(output.warnings.includes('calendar_events_unavailable'), 'aggregate warning was lost');
});

test('today failure preserves previous display and retry UI', async () => {
  useAlwaysTomorrowProfile();
  vm.runInContext(`notificationCandidatesState = {
    lastFetchedAt: 1,
    inFlight: null,
    items: [{id:'previous-task',sourceType:'paluru',title:'previous',reasons:[],notificationLevel:'normal'}],
    totalCount: 1,
    includeTomorrow: true,
    warnings: []
  }`, context);
  element('#todayParuruList').innerHTML = 'previous-marker';
  fetchImpl = async () => { throw new Error('mock today failure'); };
  const items = await call('loadNotificationCandidates', { force: true });
  assert(items.length === 1 && items[0].id === 'previous-task', 'previous state was cleared');
  assert(element('#todayParuruList').innerHTML.includes('previous-task'), 'previous card was not restored');
  assert(element('#todayParuruList').innerHTML.includes('data-notification-refresh'), 'retry UI missing');
});

test('forced notification reads share one in-flight request and expose before/after call counts', async () => {
  vm.runInContext('notificationCandidatesState = { lastFetchedAt: 0, inFlight: null, items: [], totalCount: 0, includeTomorrow: false, warnings: [] }', context);
  requests.length = 0;
  let release;
  fetchImpl = (url, options) => {
    requests.push(JSON.stringify({ url: String(url), body: options && options.body || '' }));
    return new Promise(resolve => { release = () => resolve(response({ success: true, items: [], count: 0, warnings: [] })); });
  };
  const first = call('loadNotificationCandidates', { force: true });
  const second = call('loadNotificationCandidates', { force: true });
  await new Promise(resolve => setImmediate(resolve));
  assert(requests.length === 1, 'duplicate forced notification calls did not single-flight');
  release();
  await Promise.all([first, second]);
  assert(requests.length === 1, 'notification call count after single-flight was not one');
  console.log('PASS notification call-count evidence before=2 after=1');
});

test('failed notification in-flight clears and a later forced call retries fresh', async () => {
  vm.runInContext('notificationCandidatesState = { lastFetchedAt: 0, inFlight: null, items: [], totalCount: 0, includeTomorrow: false, warnings: [] }', context);
  let calls = 0;
  fetchImpl = async () => {
    calls++;
    if (calls === 1) throw new Error('synthetic failure');
    return response({ success: true, items: [], count: 0, warnings: [] });
  };
  await call('loadNotificationCandidates', { force: true });
  await call('loadNotificationCandidates', { force: true });
  assert(calls === 2, 'failed in-flight state blocked the next fresh request');
});

test('visibility resume reuses an already in-flight forced notification read', async () => {
  vm.runInContext('normalPwaInitialized = true; notificationCandidatesState = { lastFetchedAt: 0, inFlight: null, items: [], totalCount: 0, includeTomorrow: false, warnings: [] }', context);
  let calls = 0;
  let release;
  fetchImpl = () => {
    calls++;
    return new Promise(resolve => { release = () => resolve(response({ success: true, items: [], count: 0, warnings: [] })); });
  };
  const pending = call('loadNotificationCandidates', { force: true });
  await new Promise(resolve => setImmediate(resolve));
  context.document.visibilityState = 'visible';
  documentHandlers.visibilitychange();
  assert(calls === 1, 'visibility resume bypassed the in-flight notification read');
  release();
  await pending;
});

test('cold authenticated Kaz start prioritizes one active read before notification and admin background reads', async () => {
  requests.length = 0;
  scheduled.length = 0;
  context.location.hash = '#kaz-os/today';
  vm.runInContext('normalPwaInitialized = false; activeView = "home"; notificationCandidatesState = { lastFetchedAt: 0, inFlight: null, items: [], totalCount: 0, includeTomorrow: false, warnings: [] }', context);
  fetchImpl = async (url, options) => {
    const body = JSON.parse(options?.body || '{}');
    requests.push(JSON.stringify({ url: String(url), body: options?.body || '' }));
    if (body.action === 'kazOs.today.get') return response({ success: true, data: { schema_version: 'kaz-today-plan-v1' } });
    if (body.action === 'auth.registration.pending.list') return response({ success: true, data: { users: [], members: [] } });
    return response({ success: true, items: [], count: 0, warnings: [] });
  };
  documentHandlers['kaz-os:opened'] = event => {
    const read = call('callAuthenticatedKazOsToday_');
    read.catch(error => { context.testKazReadError = String(error?.code || error?.message || error); });
    event.detail.waitUntil(read);
  };
  context.testMembershipContext = {
    memberUserId: 'father', displayName: '父', role: 'admin', calendarSuffix: '（父）', addressTerms: {},
    capabilities: ['home.read'], allowedViews: ['home', 'kaz-os'],
  };
  await vm.runInContext('activateMembershipContext_(testMembershipContext)', context);
  const initialActions = requests.map(raw => JSON.parse(JSON.parse(raw).body).action);
  assert(JSON.stringify(initialActions) === JSON.stringify(['kazOs.today.get']), `background reads started before the active Kaz initial read completed: ${JSON.stringify(initialActions)} error=${context.testKazReadError || ''}`);
  await new Promise(resolve => setImmediate(resolve));
  const backgroundTimer = scheduled.find(item => item.delay === 0);
  assert(backgroundTimer, 'authenticated background reads were not scheduled');
  backgroundTimer.handler();
  await new Promise(resolve => setImmediate(resolve));
  const allActions = requests.map(raw => JSON.parse(JSON.parse(raw).body).action);
  assert(allActions.filter(action => action === 'kazOs.today.get').length === 1, 'active Kaz view made duplicate initial reads');
  assert(allActions.filter(action => action === 'todayParuruContext').length === 1, 'notification background read count was not one');
  assert(allActions.filter(action => action === 'auth.registration.pending.list').length === 1, 'admin background read count was not one');
});

test('visibility resume forces one aggregate refetch', async () => {
  vm.runInContext('normalPwaInitialized = true', context);
  requests.length = 0;
  fetchImpl = async (url, options) => {
    requests.push(JSON.stringify({ url: String(url), body: options && options.body || '' }));
    return response(result([]));
  };
  assert(typeof documentHandlers.visibilitychange === 'function', 'visibilitychange handler absent');
  context.document.visibilityState = 'visible';
  documentHandlers.visibilitychange();
  await new Promise((resolve) => setImmediate(resolve));
  assert(requests.length >= 1, 'resume did not refetch');
  requests.forEach((request) => {
    const body = JSON.parse(JSON.parse(request).body || '{}');
    assert(body.action === 'todayParuruContext', 'resume bypassed aggregate service');
  });
  assert(requests.length === 1, 'resume made duplicate aggregate requests');
});

test('static regressions retain Inbox, Follow-up, Agent routing, Calendar sync and PWA lifecycle', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert(appSource.includes('buildMemoCredentialPayload("answerFollowup")') && appSource.includes('action: "agentChat"'), 'existing action route removed');
  assert(appSource.includes('buildMemoCredentialPayload("syncCalendar")') && appSource.includes('fetchInboxItems'), 'Calendar or Inbox route removed');
  assert(appSource.includes('updateViaCache: "none"'), 'updateViaCache changed');
  assert(sw.includes('self.skipWaiting()') && sw.includes('self.clients.claim()') && sw.includes('networkFirst'), 'Service Worker lifecycle changed');
});

test('a successful zero keeps the original Home card visible with explicit empty status', () => {
  call('renderNotificationCandidates', [], 0, true, []);
  assert(!element('#todayParuru').classList.contains('is-hidden'), 'zero removed the personal schedule card');
  assert(element('#todayParuru').dataset.state === 'loaded-empty', 'empty state missing');
  assert(element('#todayParuru').dataset.calendarState === 'empty', 'Calendar zero is not explicit');
  assert(element('#todayParuruList').innerHTML.includes('表示対象の予定・やることはありません'), 'empty message missing');
  assert(element('#todayParuruLine').textContent.includes('今日・明日'), 'existing evening period missing');
});

test('Calendar failure with zero items is visible and cannot claim no schedules', () => {
  call('renderNotificationCandidates', [], 0, true, ['calendar_events_unavailable']);
  call('renderNotificationWarnings', ['calendar_events_unavailable']);
  assert(!element('#todayParuru').classList.contains('is-hidden'), 'partial empty was hidden');
  assert(element('#todayParuru').dataset.state === 'loaded-partial', 'partial state missing');
  assert(element('#todayParuru').dataset.calendarState === 'unavailable', 'Calendar failure became empty');
  assert(element('#todayParuruList').innerHTML.includes('予定なしとは確認できていません'), 'source failure message missing');
});

test('real Calendar-shaped candidates retain today/tomorrow grouping and a refresh failure is stale', () => {
  const items = [{...timed('calendar-today', '2026-07-18 22:00', '2026-07-18 23:00'),title:'Synthetic today',reasons:[],rollingDay:'today'},
    {...timed('calendar-tomorrow', '2026-07-19 09:00', '2026-07-19 10:00'),title:'Synthetic tomorrow',reasons:[],rollingDay:'tomorrow'}];
  call('renderNotificationCandidates', items, 2, true, []);
  assert(element('#todayParuru').dataset.calendarState === 'loaded', 'Calendar items not identified');
  assert(element('#todayParuruList').innerHTML.includes('今日の残り') && element('#todayParuruList').innerHTML.includes('明日の予定'), 'period grouping lost');
  call('renderNotificationCandidates', items, 2, true, ['notification_refresh_failed']);
  assert(element('#todayParuru').dataset.state === 'loaded-stale' && element('#todayParuru').dataset.calendarState === 'stale', 'previous data claimed current');
});

let failures = 0;
(async () => {
  for (const item of tests) {
    try {
      await item.fn();
      console.log('PASS ' + item.name);
    } catch (error) {
      failures += 1;
      console.error('FAIL ' + item.name + ': ' + error.message);
    }
  }
  if (failures) process.exit(1);
  console.log('PASS all ' + tests.length + ' tests');
})();
