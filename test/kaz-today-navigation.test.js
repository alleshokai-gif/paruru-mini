'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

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
    setAttribute() {}, append(...items) { this.children.push(...items); }, appendChild(item) { this.children.push(item); }, prepend(...items) { this.children.unshift(...items); },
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
    Date,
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
    setTimeout,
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
      route(hash) {
        if (hash === '#kaz-os/work') return { page: 'work', id: null };
        return { page: 'today', id: null };
      },
      render(host, selection, data) { rendered.push({ host, selection, data }); },
    },
    PALURUTransportDiagnostics: {
      start: (requestClass, action) => ({ requestClass, action }),
      record: (_diagnostic, entry) => diagnosticRecords.push({ ...entry }),
    },
  };

  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root,'features/kaz-os/overview.js'),'utf8'), context);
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

(async () => {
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
  dashboardUnavailable.context.location.hash = '#kaz-os/work';
  dashboardUnavailable.emitHashChange();
  await dashboardUnavailable.settle();
  assert.deepEqual(dashboardUnavailable.calls(), { dashboard: 1, today: 1 });
  assert.equal(dashboardUnavailable.rendered.at(-1).data.schema_version, 'kaz-today-plan-v2',
    'a healthy company/home planning response remains visible when the independent dashboard snapshot fails');
  assert.equal(dashboardUnavailable.rendered.at(-1).data.today.now.items[0].id, 'confirmed-now');
  assert(dashboardUnavailable.context.document.getElementById('kazPersonalContent').children
    .some(node => node.textContent?.includes('進捗情報を取得できない')), 'the unavailable progress-data portion must be stated explicitly');
  assert(!dashboardUnavailable.context.document.getElementById('kazPersonalContent').children.some(node => node.dataset?.todaySummary),
    'the moved planner does not duplicate the Today summary');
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

  console.log('PASS Kaz TODAY uses Snapshot read and retained v2/GAS retry remains bounded');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
