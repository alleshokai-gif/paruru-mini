'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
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
  const clockTimers = new Set();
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
    replaceChildren(...items) { this.children = [...items]; },
    addEventListener(name, handler) { this[name] = handler; },
  });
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
    Date: options.now ? class extends Date { static now() { return options.now(); } } : Date,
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
    setTimeout(handler, delay) {
      if (delay !== 60000) return setTimeout(handler, delay);
      clockTimers.add(handler);
      return handler;
    },
    clearTimeout(timer) {
      if (typeof timer === 'function') clockTimers.delete(timer);
      else clearTimeout(timer);
    },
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
      ...require('../features/kaz-os/personal'),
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
      kazOsInboxAnswerApi: options.answerApi,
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
    tickMinute() {
      const timers = [...clockTimers];
      clockTimers.clear();
      timers.forEach(timer => timer());
    },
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

const reviewFixture = {
  id: 'gardener-fixture', contract: 'gardener-phase-review-1', decision_status: 'pending',
  short_title: '架空の整理候補 <例>', question: 'このメモをまとめますか？',
  question_revision: 'fixture-question-1', source_revision_references: { projects: 'fixture-source' },
  answer_contract: { choices: [
    { label: 'ACCEPT', value: 'accept-value' }, { label: 'REJECT', value: 'reject-value' },
    { label: 'HOLD', value: 'hold-value' }, { label: 'あとで読む', value: 'later-value' },
  ] },
};
const childrenOf = (node, tag) => node.children.filter(child => child.tagName === tag);
const panelFor = harness => harness.context.document.getElementById('kazPersonalContent').children
  .find(node => node.className === 'panel kp-gardener-panel');
const cardsFor = harness => {
  const body = childrenOf(panelFor(harness), 'div')[0];
  const details = childrenOf(body, 'details')[0];
  return { body, details, cards: details ? childrenOf(details, 'article') : [] };
};
async function openToday(options) {
  const harness = createHarness(options);
  harness.authenticate();
  harness.openFromDrawer();
  await harness.settle();
  return harness;
}

test('Today displays only pending Gardener cards in a closed panel using the existing reads', async () => {
  const confirmations = [reviewFixture, { ...reviewFixture, contract: 'other' },
    { ...reviewFixture, decision_status: 'saved' }, { ...reviewFixture, decision_status: undefined }, null];
  const harness = await openToday({ dashboardApi: () => ({ today: { confirmations } }), answerApi: async () => {} });
  const panel = panelFor(harness);
  const { body, details, cards } = cardsFor(harness);
  assert.equal(childrenOf(panel, 'h2')[0].textContent, '記憶の整理');
  assert.equal(body.className, 'panel-body');
  assert.equal(childrenOf(body, 'p')[0].textContent, '1件 · 急ぎではありません');
  assert.equal(details.open, false);
  assert.equal(childrenOf(details, 'summary')[0].textContent, '確認する');
  assert.equal(cards.length, 1);
  assert.equal(childrenOf(cards[0], 'strong')[0].textContent, reviewFixture.short_title);
  assert.equal(childrenOf(cards[0], 'p')[0].textContent, reviewFixture.question);
  assert.deepEqual(childrenOf(childrenOf(cards[0], 'div')[0], 'button').map(node => node.textContent), ['承認', '却下', '保留', 'あとで読む']);
  assert.deepEqual(harness.calls(), { dashboard: 1, today: 1 });
});

test('Today distinguishes no matching cards from an unavailable confirmations read', async () => {
  for (const confirmations of [[], [{ ...reviewFixture, contract: 'other' }]]) {
    const harness = await openToday({ dashboardApi: () => ({ today: { confirmations } }) });
    assert.equal(panelFor(harness), undefined);
  }
  for (const dashboardApi of [() => { throw Error('FIXTURE_READ_FAILED'); },
    () => null, () => ({ today: { confirmations: {} } })]) {
    const harness = await openToday({ dashboardApi });
    const { body, details } = cardsFor(harness);
    assert.equal(childrenOf(body, 'p')[0].textContent, '確認できませんでした（0件ではありません）');
    assert.equal(details, undefined);
  }
});

test('Today displays cards without answer controls when the answer API is absent', async () => {
  const harness = await openToday({ dashboardApi: () => ({ today: { confirmations: [reviewFixture] } }) });
  const { cards: [card] } = cardsFor(harness);
  assert.equal(childrenOf(card, 'div').length, 0);
  assert.equal(childrenOf(card, 'p').at(-1).textContent, '現在は回答できません。');
});

test('Today accepts only a durable answer and allows retry after either failure', async () => {
  const submitted = [];
  const harness = await openToday({ dashboardApi: () => ({ today: { confirmations: [reviewFixture] } }),
    answerApi: async data => {
      submitted.push(data);
      if (submitted.length === 1) throw Error('FIXTURE_WRITE_FAILED');
      return { answer: { persistence_status: submitted.length === 3 ? 'DURABLE_PERSISTED' : 'ACCEPTED' } };
    },
  });
  const { cards: [card] } = cardsFor(harness);
  const actions = childrenOf(card, 'div')[0];
  const buttons = childrenOf(actions, 'button');
  const status = childrenOf(card, 'p').at(-1);
  const result = buttons[1].click();
  assert(buttons.every(button => button.disabled));
  assert.equal(status.textContent, '保存中…');
  await buttons[0].click();
  assert.equal(submitted.length, 1);
  await result;
  assert(buttons.every(button => !button.disabled));
  assert.match(status.textContent, /保存できませんでした/);
  await buttons[1].click();
  assert(buttons.every(button => !button.disabled));
  assert.match(status.textContent, /保存できませんでした/);
  await buttons[1].click();
  assert(buttons.every(button => button.disabled));
  assert.equal(actions.hidden, true);
  assert.equal(status.textContent, '✓ 保存済み');
  const { idempotency_key, ...answer } = submitted.at(-1);
  assert.match(idempotency_key, /^gardener-/);
  assert.deepEqual(answer, { decision_id: reviewFixture.id, question_revision: reviewFixture.question_revision,
    source_revision_references: reviewFixture.source_revision_references, selected_option: 'reject-value', reason: null });
});

test('Today keeps open details and answer state through minute ticks and expiry re-reads', async () => {
  let now = Date.now();
  const validUntil = new Date(now + 120000).toISOString();
  let item = reviewFixture;
  let resolveAnswer;
  const harness = await openToday({
    now: () => now,
    dashboardApi: () => ({ today: { confirmations: [item] }, sources: { today: { valid_until: validUntil } } }),
    answerApi: () => new Promise(resolve => { resolveAnswer = resolve; }),
  });
  const initial = cardsFor(harness);
  initial.details.open = true;
  const firstButton = card => childrenOf(childrenOf(card, 'div')[0], 'button')[0];
  const status = card => childrenOf(card, 'p').at(-1).textContent;
  const answer = firstButton(initial.cards[0]).click();
  harness.tickMinute();
  assert.equal(cardsFor(harness).details, initial.details);
  assert.deepEqual(harness.calls(), { dashboard: 1, today: 1 });
  now += 120000;
  harness.tickMinute();
  await harness.settle();
  const refreshed = cardsFor(harness);
  assert.notEqual(refreshed.details, initial.details);
  assert.equal(refreshed.details.open, true);
  assert.equal(status(refreshed.cards[0]), '保存中…');
  assert.equal(firstButton(refreshed.cards[0]).disabled, true);
  resolveAnswer({ answer: { persistence_status: 'DURABLE_PERSISTED' } });
  await answer;
  assert.equal(status(refreshed.cards[0]), '✓ 保存済み');
  assert.equal(status(initial.cards[0]), '保存中…');
  harness.tickMinute();
  await harness.settle();
  assert.equal(cardsFor(harness).details.open, true);
  assert.equal(status(cardsFor(harness).cards[0]), '✓ 保存済み');
  item = { ...item, question_revision: 'fixture-question-2' };
  harness.tickMinute();
  await harness.settle();
  assert.equal(firstButton(cardsFor(harness).cards[0]).disabled, false);
});

test('Today discards read and answer rendering after leaving the route', async () => {
  let resolveRead;
  const pendingRead = createHarness({ dashboardApi: () => new Promise(resolve => { resolveRead = resolve; }) });
  pendingRead.authenticate();
  pendingRead.openFromDrawer();
  await new Promise(resolve => setImmediate(resolve));
  pendingRead.context.location.hash = '#home';
  pendingRead.emitHashChange();
  resolveRead({ today: { confirmations: [reviewFixture] } });
  await pendingRead.settle();
  assert.equal(panelFor(pendingRead), undefined);

  let resolveAnswer;
  const harness = await openToday({ dashboardApi: () => ({ today: { confirmations: [reviewFixture] } }),
    answerApi: () => new Promise(resolve => { resolveAnswer = resolve; }),
  });
  const { cards: [card] } = cardsFor(harness);
  const answer = childrenOf(childrenOf(card, 'div')[0], 'button')[0].click();
  harness.context.location.hash = '#home';
  harness.emitHashChange();
  resolveAnswer({ answer: { persistence_status: 'DURABLE_PERSISTED' } });
  await answer;
  assert.equal(panelFor(harness), undefined);
  assert.equal(childrenOf(card, 'p').at(-1).textContent, '保存中…');
});

test('Today keeps a Gardener answer across routes until its card disappears or auth changes', async () => {
  let confirmations = [reviewFixture];
  const answers = [];
  const harness = await openToday({
    dashboardApi: () => ({ today: { confirmations } }),
    answerApi: () => new Promise(resolve => answers.push(resolve)),
  });
  const navigate = async hash => {
    harness.context.location.hash = hash;
    harness.emitHashChange();
    await harness.settle();
  };
  const revisit = async () => {
    await navigate('#kaz-os/work');
    await navigate('#kaz-os/today');
  };
  const controls = () => {
    const { cards: [card] } = cardsFor(harness);
    const actions = childrenOf(card, 'div')[0];
    return { actions, button: childrenOf(actions, 'button')[0], status: childrenOf(card, 'p').at(-1) };
  };
  const saved = { answer: { persistence_status: 'DURABLE_PERSISTED' } };

  const firstAnswer = controls().button.click();
  await revisit();
  const returned = controls();
  assert.equal(returned.status.dataset.phase, 'saving');
  assert.equal(returned.button.disabled, true);
  const duplicateInFlight = returned.button.click();
  assert.equal(answers.length, 1);
  await duplicateInFlight;
  answers[0](saved);
  await firstAnswer;
  assert.equal(returned.status.dataset.phase, 'saved');
  assert.equal(returned.actions.hidden, true);
  await revisit();
  assert.equal(controls().status.dataset.phase, 'saved');
  const duplicateSaved = controls().button.click();
  assert.equal(answers.length, 1);
  await duplicateSaved;

  confirmations = [];
  await revisit();
  assert.equal(panelFor(harness), undefined);
  confirmations = [reviewFixture];
  await revisit();
  assert.equal(controls().button.disabled, false);

  const secondAnswer = controls().button.click();
  confirmations = [];
  await revisit();
  confirmations = [reviewFixture];
  await revisit();
  assert.equal(controls().status.dataset.phase, 'saving');
  confirmations = [];
  await revisit();
  answers[1](saved);
  await secondAnswer;
  confirmations = [reviewFixture];
  await revisit();
  assert.equal(controls().button.disabled, false);

  const beforeAuthChange = controls().button.click();
  harness.authenticate();
  await harness.settle();
  const afterAuthChange = controls();
  assert.equal(afterAuthChange.button.disabled, false);
  answers[2](saved);
  await beforeAuthChange;
  assert.equal(afterAuthChange.status.dataset.phase, '');
});

test('Today renders only Gardener choices with a nonempty string value', async () => {
  const invalid = [null, false, 'ACCEPT', [], {}, { value: 1 }, { value: '' }, { value: '  ' }];
  const choices = [invalid[0], { label: 'ACCEPT', value: 'accept-value' }, ...invalid.slice(1),
    { value: 'later-value' }];
  const confirmations = [{ ...reviewFixture, answer_contract: { choices } },
    { ...reviewFixture, id: 'all-invalid', answer_contract: { choices: invalid } }];
  const submitted = [];
  const harness = await openToday({ dashboardApi: () => ({ today: { confirmations } }),
    answerApi: async answer => {
      submitted.push(answer.selected_option);
      return { answer: { persistence_status: 'DURABLE_PERSISTED' } };
    },
  });
  const { cards: [mixed, invalidOnly] } = cardsFor(harness);
  const buttons = childrenOf(childrenOf(mixed, 'div')[0], 'button');
  assert.deepEqual(buttons.map(button => button.textContent), ['承認', 'later-value']);
  assert.equal(childrenOf(invalidOnly, 'div').length, 0);
  await buttons[1].click();
  assert.deepEqual(submitted, ['later-value']);
});
