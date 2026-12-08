'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const personal = require('../features/kaz-os/personal');
const { create } = require('./fixtures/kaz-v3-component-parity');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'features', 'kaz-os', 'navigation.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const readStart = appSource.indexOf('async function callHomeControlReadOnlyApi_');
const readEnd = appSource.indexOf('async function readHomeControlErrorResponse_', readStart);
assert(readStart >= 0 && readEnd > readStart, 'Kaz read retry helper was not found');
const readTransportSource = appSource.slice(readStart, readEnd);

function createHarness(options = {}) {
  const documentListeners = new Map();
  const windowListeners = new Map();
  const pendingReads = [];
  const rendered = [];
  const diagnosticRecords = [];
  let active = false;
  let dashboardCalls = 0;
  let todayCalls = 0;

  const add = (map, name, handler) => {
    const handlers = map.get(name) || [];
    handlers.push(handler);
    map.set(name, handlers);
  };
  const emit = (map, name, event = {}) => {
    for (const handler of map.get(name) || []) handler(event);
  };

  const targetButton = {
    dataset: { targetView: 'kaz-os' },
    listeners: [],
    addEventListener(name, handler, capture) {
      this.listeners.push({ name, handler, capture: capture === true });
    },
  };
  const otherButton = {
    dataset: { targetView: 'home' },
    addEventListener() {},
  };
  const anchors = ['today', 'work', 'projects', 'inbox'].map(page => ({
    dataset: { kazPage: page },
    setAttribute() {},
    removeAttribute() {},
  }));
  const makeElement = tag => ({ tagName: tag, children: [], dataset: {}, classList: { add() {} },
    get ownerDocument() { return context.document; },
    setAttribute() {}, append(...items) { this.children.push(...items); }, appendChild(item) { this.children.push(item); }, prepend(...items) { this.children.unshift(...items); },
    querySelectorAll(tagName) { return this.children.flatMap(node => [
      ...(node.tagName === tagName ? [node] : []), ...node.querySelectorAll(tagName),
    ]); },
    querySelector(tagName) { return this.querySelectorAll(tagName)[0] || null; },
    addEventListener(name, handler) { this[`on${name}`] = handler; },
    replaceChildren(...items) { this.children = [...items]; } });
  const content = makeElement('div');
  content.textContent = '';
  const elements = {
    kazOsView: {
      classList: { contains: name => name === 'is-active' && active },
      setAttribute() {},
    },
    kazPersonalContent: content,
    kazOsEntry: { hidden: true },
    kazOsEntryStatus: { textContent: '' },
  };

  const context = {
    console,
    Date: options.Date || Date,
    Error,
    Object,
    Number,
    Math,
    Promise,
    location: { hash: '#home' },
    document: {
      hidden: false,
      getElementById: id => elements[id] || null,
      createElement: makeElement,
      querySelectorAll(selector) {
        if (selector === '#kazOsNav a') return anchors;
        if (selector === '[data-target-view="kaz-os"]') return [targetButton];
        if (selector === '[data-target-view]') return [targetButton, otherButton];
        return [];
      },
      addEventListener: (name, handler) => add(documentListeners, name, handler),
      dispatchEvent(event) {
        emit(documentListeners, event.type, event);
        return true;
      },
    },
    window: {
      addEventListener: (name, handler) => add(windowListeners, name, handler),
      scrollTo() {},
    },
    CustomEvent: class CustomEvent {
      constructor(type, options = {}) { this.type = type; this.detail = options.detail; }
    },
    AbortController,
    setTimeout: options.setTimeout || setTimeout,
    clearTimeout,
    KAZ_OS_READ_TIMEOUT_MS: 8000,
    KAZ_OS_READ_RETRY_DELAY_MS: 0,
    callHomeControlApi: async () => ({}),
    createHomeControlError(code) { return Object.assign(new Error(code), { code }); },
    transportDiagnostics_() {
      return {
        requestId: () => '123e4567-e89b-42d3-a456-426614174000',
        start: (requestClass, action, requestId) => ({ requestClass, action, requestId }),
        classifyError: error => error.transportClassification || 'unknown',
        record: (_diagnostic, entry) => diagnosticRecords.push({ ...entry }),
      };
    },
    KazInboxView: { dispose() {} },
    KazV3ComponentData: { dashboard(snapshot, page) {
      assert.equal(page, 'today');
      return snapshot.component_data.today;
    } },
    KazPersonalView: {
      todayConfirmations: personal.todayConfirmations,
      route(hash) {
        if (hash === '#kaz-os/work') return { page: 'work', id: null };
        return { page: 'today', id: null };
      },
      render(host, selection, data, now, viewOptions) {
        rendered.push({ host, selection, data });
        if (options.renderPersonal) personal.render(host, selection, data, now ?? context.Date.now(), viewOptions);
      },
    },
    PALURUTransportDiagnostics: {
      start: (requestClass, action) => ({ requestClass, action }),
      record: (_diagnostic, entry) => diagnosticRecords.push({ ...entry }),
    },
  };

  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'features/kaz-os/navigation.js' });

  context.document.addEventListener('paruru:view-request', event => {
    if (event?.detail?.viewName !== 'kaz-os') return;
    active = true;
    context.document.dispatchEvent(new context.CustomEvent('kaz-os:opened', {
      detail: {
        waitUntil(promise) { pendingReads.push(Promise.resolve(promise)); },
      },
    }));
  });

  const authenticate = () => context.document.dispatchEvent(new context.CustomEvent('paruru:authenticated', {
    detail: {
      context: { role: 'admin', allowedViews: ['home', 'kaz-os'] },
      kazOsProjectsApi: async () => ({ sources: { projects: {} }, projects: [] }),
      kazOsWorkApi: async () => ({ sources: { work_items: {} }, work_items: [] }),
      kazOsTodayApi: async () => {
        todayCalls++;
        if (typeof options.todayApi === 'function') return options.todayApi();
        return { sources: {}, today: {}, writes: { notion: 0, calendar: 0, context: 0 } };
      },
      kazOsV3DashboardApi: async () => {
        dashboardCalls++;
        if (typeof options.dashboardApi === 'function') return options.dashboardApi();
        return { component_data: { today: { sources: {}, today: {} } } };
      },
      kazOsInboxAnswerApi: options.answerApi,
    },
  }));

  const clickTargetCapture = () => {
    for (const item of targetButton.listeners.filter(item => item.name === 'click' && item.capture)) item.handler({});
  };

  return {
    context,
    rendered,
    diagnosticRecords,
    authenticate,
    clickTargetCapture,
    emitHashChange: () => emit(windowListeners, 'hashchange', {}),
    openFromDrawer() {
      clickTargetCapture();
      context.document.dispatchEvent(new context.CustomEvent('paruru:view-request', { detail: { viewName: 'kaz-os' } }));
    },
    setActive(value) { active = Boolean(value); },
    calls: () => ({ dashboard: dashboardCalls, today: todayCalls }),
    settle: async () => {
      await Promise.allSettled(pendingReads.splice(0));
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

test('existing TODAY navigation, partial display and bounded retry', async () => {
  const drawer = createHarness();
  drawer.authenticate();
  drawer.openFromDrawer();
  drawer.emitHashChange();
  await drawer.settle();
  assert.equal(drawer.context.location.hash, '#kaz-os/today');
  assert.deepEqual(drawer.calls(), { dashboard: 1, today: 1 },
    'TODAY reads both the current dashboard evidence and the existing daily planning projection');

  const homeEntry = createHarness();
  homeEntry.authenticate();
  homeEntry.clickTargetCapture();
  homeEntry.emitHashChange();
  await homeEntry.settle();
  assert.deepEqual(homeEntry.calls(), { dashboard: 1, today: 1 },
    'Kaz home entry must open TODAY through the dashboard and daily planning projection');

  const planOnly = {
    schema_version: 'kaz-today-plan-v2', origin: 'real_operational_sources',
    mode: 'read_only', fixture_only: false,
    sources: { work_items: { status: 'ok', complete: true }, calendar: { status: 'ok', complete: true } },
    today: { now: { kind: 'single', items: [{ id: 'confirmed-now' }], basis: ['fixture'] },
      next: { kind: 'none', items: [], basis: [] }, company_free_windows: [], calendar_free_windows: [] },
  };
  const dashboardUnavailable = createHarness({ todayApi: async () => planOnly,
    dashboardApi: async () => { throw Object.assign(new Error('redacted'), { code: 'DIRECT_READ_FAILED' }); } });
  dashboardUnavailable.authenticate();
  dashboardUnavailable.setActive(true);
  dashboardUnavailable.context.location.hash = '#kaz-os/today';
  dashboardUnavailable.emitHashChange();
  await dashboardUnavailable.settle();
  assert.deepEqual(dashboardUnavailable.calls(), { dashboard: 1, today: 1 });
  assert.equal(dashboardUnavailable.rendered.at(-1).data.schema_version, 'kaz-today-plan-v2',
    'a healthy company/home planning response remains visible when the independent dashboard snapshot fails');
  assert.equal(dashboardUnavailable.rendered.at(-1).data.today.now.items[0].id, 'confirmed-now');
  assert(dashboardUnavailable.context.document.getElementById('kazPersonalContent').children
    .some(node => node.textContent?.includes('進捗情報を取得できない')), 'the unavailable progress-data portion must be stated explicitly');
  assert.equal(dashboardUnavailable.context.document.getElementById('kazPersonalContent').children[0].dataset.summaryState,
    'unavailable', 'unread progress keeps the new leading summary unconfirmed while the healthy plan remains visible');
  assert(dashboardUnavailable.diagnosticRecords.some(item => item.backendStage === 'TODAY_PLAN_PARTIAL_DISPLAY'
    && item.outcome === 'success' && item.errorCode === 'DASHBOARD_SNAPSHOT_UNAVAILABLE'));

  const internalRoute = createHarness();
  internalRoute.authenticate();
  internalRoute.setActive(true);
  internalRoute.context.location.hash = '#kaz-os/today';
  internalRoute.emitHashChange();
  await internalRoute.settle();
  assert.deepEqual(internalRoute.calls(), { dashboard: 1, today: 1 },
    'internal Kaz hash navigation must read the dashboard and daily planning projection');

  const recoveredPayload = {
    schema_version: 'kaz-today-plan-v1',
    origin: 'real_operational_sources',
    mode: 'read_only',
    fixture_only: false,
    sources: { work_items: { status: 'ok' }, calendar: { status: 'ok' } },
    today: { now: { kind: 'single', items: [{ id: 'recovered-work' }], basis: ['fixture'] } },
    writes: { notion: 0, calendar: 0, context: 0 },
  };
  let transportCalls = 0;
  const recovered = createHarness({
    todayApi: () => recovered.context.callHomeControlReadOnlyApi_({ action: 'kazOs.today.get' }),
  });
  recovered.context.KAZ_OS_READ_TIMEOUT_MS = 10;
  recovered.context.callHomeControlApi = (_payload, options) => {
    transportCalls++;
    if (transportCalls === 1) {
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(Object.assign(new Error('fixture timeout'), {
          code: 'HOME_CONTROL_UNAVAILABLE',
          cause: { name: 'AbortError' },
        })), { once: true });
      });
    }
    return Promise.resolve(recoveredPayload);
  };
  vm.runInContext(readTransportSource, recovered.context, { filename: 'app.js#kaz-read-transport' });
  const retried = await recovered.context.callHomeControlReadOnlyApi_({ action: 'kazOs.today.get' });
  assert.equal(transportCalls, 2, 'timeout must be followed by exactly one existing retry');
  assert.deepEqual(recovered.diagnosticRecords.map(item => item.outcome), ['retry', 'success'],
    'the timeout remains a retry diagnostic and the second attempt is successful');
  assert.equal(retried, recoveredPayload, 'the retained v2/GAS route must return its retry result');

});

async function openGardenerToday(readDashboard, answerApi) {
  const { dashboard } = create();
  const plan = dashboard.component_data.today;
  let tick;
  const screen = createHarness({
    Date: class TodayFixtureDate extends Date {
      constructor(...args) { super(...(args.length ? args : [TodayFixtureDate.now()])); }
      static now() { return Date.parse('2026-10-09T14:30:00+09:00'); }
    },
    renderPersonal: true,
    dashboardApi: () => readDashboard(dashboard),
    todayApi: async () => plan,
    answerApi,
    setTimeout(callback, delay) { if (delay === 60000) tick = callback; },
  });
  screen.authenticate();
  screen.openFromDrawer();
  await screen.settle();
  return { screen, plan, host: screen.context.document.getElementById('kazPersonalContent'), tick };
}

function markup({ tagName, className, textContent, dataset, children }) {
  return { tagName, className, textContent, dataset, children: children.map(markup) };
}

test('normal TODAY shows pending Gardener choices and keeps the answer UI across planner redraw', async () => {
  const item = { id: 'gardener-review-fixture', short_title: 'Saved Gardener review fixture',
    kind: 'GARDENER_IMPROVEMENT', contract: 'gardener-phase-review-1', decision_status: 'pending',
    question_revision: 'question-sha256:' + 'a'.repeat(64),
    source_revision_references: { projects: 'fixture:projects' },
    answer_contract: { choices: ['ACCEPT', 'REJECT', 'HOLD'].map(value => ({ value })) } };
  let submitted;
  let confirmAnswer;
  const answerResult = new Promise(resolve => { confirmAnswer = resolve; });
  const { screen, plan, host, tick } = await openGardenerToday(async dashboard => ({ ...dashboard,
    today: { ...dashboard.today, confirmations: [item,
      { ...item, kind: 'human_review', short_title: 'Other review fixture' },
      { ...item, decision_status: 'accepted', short_title: 'Answered review fixture' }] },
  }), answer => { submitted = answer; return answerResult; });

  const section = host.children.find(node => node.tagName === 'details');
  assert.equal(section.open, true);
  assert.equal(section.children[0].textContent, '確認待ち');
  assert.deepEqual(section.querySelectorAll('strong').map(node => node.textContent), [item.short_title]);
  const buttons = section.querySelectorAll('button');
  assert.deepEqual(buttons.map(node => node.textContent), ['ACCEPT', 'REJECT', 'HOLD']);
  assert.equal(submitted, undefined);
  assert.equal(screen.rendered.at(-1).data, plan);
  assert(host.querySelectorAll('h2').some(node => node.textContent === 'NOW'));
  assert.deepEqual(screen.calls(), { dashboard: 1, today: 1 });

  const answer = buttons[2].onclick();
  const { idempotency_key, ...payload } = submitted;
  assert.deepEqual(payload, { decision_id: item.id,
    question_revision: item.question_revision, source_revision_references: item.source_revision_references,
    selected_option: 'HOLD', reason: null });
  assert.match(idempotency_key, /^gardener-/);
  tick();
  assert(host.children.includes(section));
  assert(buttons.every(button => button.disabled));
  assert.equal(screen.rendered.length, 2);
  assert.deepEqual(screen.calls(), { dashboard: 1, today: 1 });
  confirmAnswer({ answer: { persistence_status: 'DURABLE_PERSISTED' } });
  await answer;
  assert(section.querySelectorAll('p').some(node => node.textContent === '✓ 保存済み'));
});

test('missing or empty confirmations render the same normal TODAY', async () => {
  const empty = await openGardenerToday(async dashboard => dashboard);
  const missing = await openGardenerToday(async dashboard => {
    delete dashboard.today.confirmations;
    return dashboard;
  });
  assert.deepEqual(markup(missing.host), markup(empty.host));
  assert.equal(empty.host.children.some(node => node.tagName === 'details'), false);
  assert.equal(empty.screen.rendered.at(-1).data, empty.plan);
  assert.equal(missing.screen.rendered.at(-1).data, missing.plan);
});

test('failed dashboard read preserves the existing partial TODAY view', async () => {
  const healthy = await openGardenerToday(async dashboard => dashboard);
  const failed = await openGardenerToday(async () => { throw Error('DIRECT_READ_FAILED'); });
  const [summary, notice, planner] = failed.host.children;
  assert.equal(summary.dataset.summaryState, 'unavailable');
  assert.match(notice.textContent, /進捗情報を取得できない/);
  assert.equal(planner.dataset.dailyPlanning, 'v2-partial');
  assert.equal(failed.host.children.length, 3);
  assert.deepEqual(planner.children.map(markup), healthy.screen.rendered.at(-1).host.children.map(markup));
  assert.equal(failed.screen.rendered.at(-1).data, failed.plan);
});
