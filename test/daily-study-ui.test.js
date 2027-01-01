'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const build = read('build.js').match(/BUILD_ID = "([^"]+)"/)[1];
const context = {}; context.globalThis = context;
vm.runInNewContext(read('features/daily-study/page.js'), context);
vm.runInNewContext(read('features/daily-study/game.js'), context);
const api = context.PALURUDailyStudy;
const question = (slot, extra = {}) => ({slot, subject: '架空', unit: '架空の単元', kind: 'term', prompt: '問い', unit_label: '', items: [], review: false, reported: false, result: null, ...extra});
const result = correct => ({correct, note: '', given: 'あ', answer: 'い', explanation: '解説', answered_at: ''});
const today = (questions = [question(1), question(2)]) => ({status: 'ready', day: '2026-12-31', trial: false, questions});

test('payload shape, counts, period and record wording', () => {
  assert.equal(api.validate(today()).status, 'ready');
  for (const bad of [null, {}, {...today(), day: 'x'}, today([question(1, {kind: 'essay'})]), today([question(1, {result: {correct: 'yes'}})])])
    assert.throws(() => api.validate(bad), {code: 'DAILY_STUDY_INVALID_RESPONSE'});
  assert.deepEqual({...api.counts([question(1, {result: result(true)}), question(2, {result: result(false)}), question(3)])}, {total: 3, answered: 2, correct: 1});
  assert.equal(api.period('2026-12-31'), '12/31 20:00 〜 1/1 20:00');
  assert.equal(api.dayText({opened_at: null, results: []}), '未開封');
  assert.equal(api.dayText({opened_at: 'x', results: [{subject: 'A', correct: false, note: '桁ミス', reported: false}, {subject: 'B', correct: null, note: null, reported: false}]}), 'A 不正解（桁ミス）、B 未回答');
});

test('page is wired and never persists, logs or injects study data', () => {
  const page = read('features/daily-study/page.js'), app = read('app.js'), index = read('index.html');
  assert.match(index, /id="dailyStudyView"[^>]+data-view="daily-study"/);
  for (const file of ['page.js', 'view.css', 'game.js', 'game.css', 'photo.js', 'photo.css']) {
    assert.match(index, new RegExp('features/daily-study/' + file));
    assert(read('sw.js').includes(`versioned("features/daily-study/${file}")`));
  }
  assert.match(index, /daily-study\/page\.js[^>]* defer><\/script>\s*<script[^>]*daily-study\/game\.js[^>]* defer>/);
  assert.deepEqual([...new Set(Array.from(index.matchAll(/\?v=([^"]+)/g), match => match[1]))], [build]);
  assert(read('build.js').includes(build) && read('sw.js').includes(build));
  assert.match(app, /dailyStudyApi: callAuthenticatedDailyStudy_/);
  assert.match(app, /hash === "#daily-study"/);
  for (const source of [page, read('features/daily-study/game.js'), read('features/daily-study/photo.js')]) assert.doesNotMatch(source, /innerHTML|localStorage|sessionStorage|indexedDB|caches\.|console\./);
});

test('the standalone guardian script is removed from disk and the app shell', () => {
  for (const file of ['index.html', 'sw.js']) {
    assert.doesNotMatch(read(file), /guardians\.js/);
  }
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'features/daily-study/guardians.js')), false);
});

test('study navigation requires Home access and allows the learner, admin and granted viewers', () => {
  const app = read('app.js'), c = vm.createContext({appAuthenticationState: 'active_member', activeMembershipContext: {allowedViews: ['home']}});
  vm.runInContext(app.slice(app.indexOf('function isViewAllowed_('), app.indexOf('\nfunction getViewNavigationItems_')), c);
  const allowed = (role, memberUserId, features) => {
    Object.assign(c.activeMembershipContext, {role, memberUserId, features});
    return c.isViewAllowed_('daily-study');
  };
  assert(allowed('admin', 'x')); assert(allowed('self_record', 'second_son'));
  assert(!allowed('self_record', 'x')); assert(!allowed('guardian', 'second_son')); assert(!allowed('viewer', 'second_son'));
  for (const role of ['', 'self_record', 'guardian']) {
    assert(!allowed(role, 'x'));
    assert(allowed(role, 'x', {'daily-study': true}));
    assert(!allowed(role, 'x', {'daily-study': false}));
  }
  c.activeMembershipContext.allowedViews = [];
  assert(!allowed('', 'x', {'daily-study': true}));
});

function studyTransport(fetchReply, xhrReply) {
  const calls = [], timers = new Map();
  let now = 0, requestId = 0, aborts = 0;
  const c = vm.createContext({
    appAuthenticationState: 'active_member', activeMembershipContext: {role: 'self_record', memberUserId: 'second_son', allowedViews: ['home']},
    firebaseAuthService: {getAuthEnvelope: async () => ({idToken: 'fixture-token'})},
    PALURU_READ_TRANSPORT_V2_CONFIG: {v3BaseUrl: 'https://fixture.invalid'},
    AbortController, crypto: {randomUUID: () => `fixture-${++requestId}`},
    setTimeout(callback, delay) { timers.set(callback, now + delay); return callback; },
    clearTimeout: callback => timers.delete(callback),
    fetch(url, options) { calls.push({url, ...options, transport: 'fetch'}); return fetchReply(options, c); },
    XMLHttpRequest: class {
      status = 0;
      headers = {};
      open(method, url) { Object.assign(this, {method, url}); }
      setRequestHeader(name, value) { this.headers[name] = value; }
      send(body) {
        calls.push({body, url: this.url, method: this.method, headers: this.headers, transport: 'xhr'});
        xhrReply(this, body);
      }
      reply(text, status = 200) {
        this.status = status;
        this.onreadystatechange();
        this.responseText = text;
        this.onload();
      }
      abort() { aborts++; this.onabort(); }
    },
  });
  const source = read('app.js');
  for (const [start, end] of [
    ['function isViewAllowed_(', '\nfunction getViewNavigationItems_'],
    ['function createHomeControlError(', '\nfunction buildHomeAgentPayload'],
    ['async function callAuthenticatedDailyStudy_(', '\nasync function callAuthenticatedFamilySchedule_'],
  ]) vm.runInContext(source.slice(source.indexOf(start), source.indexOf(end)), c);
  return {
    call: c.callAuthenticatedDailyStudy_, calls, timers, aborts: () => aborts,
    async advance(ms) {
      now += ms;
      for (const [callback, at] of timers) if (at <= now) { timers.delete(callback); callback(); }
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

const linkFailed = () => Promise.reject(new TypeError('fixture network error'));
const bodyFailed = () => ({ok: true, json: linkFailed});
const todayRequest = {action: 'today'};

for (const [failure, fetchReply] of [['rejects', linkFailed], ['body is unreadable', bodyFailed]]) {
  test(`study fetch ${failure}, then XHR succeeds with identical body and a fresh request ID`, async () => {
    const payload = {action: 'answer', day: '2026-12-31', slot: 1, value: '架空'};
    const transport = studyTransport(fetchReply, xhr => xhr.reply('{"saved":true}'));
    assert.equal((await transport.call(payload)).saved, true);
    const [first, second] = transport.calls;
    assert.deepEqual(transport.calls.map(call => call.transport), ['fetch', 'xhr']);
    assert.equal(first.redirect, 'error');
    assert.equal(first.cache, undefined);
    assert.equal(first.signal.aborted, false);
    for (const key of ['url', 'method', 'body']) assert.equal(first[key], second[key]);
    assert.equal(second.body, JSON.stringify(payload));
    assert.deepEqual({...first.headers, 'X-Paluru-Request-Id': 'fixture-2'}, {...second.headers});
    assert.equal(first.headers['X-Paluru-Request-Id'], 'fixture-1');
    assert.equal(transport.timers.size, 0);
  });
}

test('study transport maps no response to N1 and unreadable JSON to R1, preserving a cause', async () => {
  for (const [fetchReply, xhrReply, code, support] of [
    [linkFailed, xhr => xhr.onerror(), 'DAILY_STUDY_NETWORK', /（N1）$/],
    [() => new Response('{'), xhr => xhr.reply('{'), 'DAILY_STUDY_UNREADABLE', /（R1）$/],
    [bodyFailed, xhr => xhr.onerror(), 'DAILY_STUDY_UNREADABLE', /（R1）$/],
    [linkFailed, xhr => { xhr.status = 200; xhr.onreadystatechange(); xhr.status = 0; xhr.onerror(); }, 'DAILY_STUDY_UNREADABLE', /（R1）$/],
  ]) {
    const transport = studyTransport(fetchReply, xhrReply);
    await assert.rejects(transport.call(todayRequest), error => {
      assert.equal(error.code, code);
      assert(error.cause);
      assert.match(api.messageFor(error), support);
      return true;
    });
  }
});

test('a decoded HTTP failure preserves its server code and does not retry', async () => {
  const dayChanged = '{"error":{"code":"STUDY_DAY_CHANGED"}}';
  for (const [body, code] of [[dayChanged, 'STUDY_DAY_CHANGED'], ['{}', 'STUDY_UNAVAILABLE']]) {
    const transport = studyTransport(() => new Response(body, {status: 409}));
    await assert.rejects(transport.call(todayRequest), {code});
    assert.equal(transport.calls.length, 1);
  }
  const transport = studyTransport(linkFailed, xhr => xhr.reply(dayChanged, 409));
  await assert.rejects(transport.call(todayRequest), {code: 'STUDY_DAY_CHANGED'});
  assert.equal(transport.calls.length, 2);
  assert.match(api.messageFor({code: 'STUDY_UNAVAILABLE'}), /（S1）$/);
  assert.match(api.messageFor({code: 'constructor'}), /（U1）$/);
});

test('the same 25-second deadline covers fetch, response reads and XHR', async () => {
  let rejectFetch;
  const transport = studyTransport(() => new Promise((_, reject) => { rejectFetch = reject; }), () => {});
  const timedOut = assert.rejects(transport.call(todayRequest), {code: 'DAILY_STUDY_TIMEOUT'});
  await transport.advance(0);
  await transport.advance(20000);
  rejectFetch(new Error('fixture fetch failed'));
  await transport.advance(4999);
  assert.equal(transport.calls.length, 2);
  assert.equal(transport.aborts(), 0);
  await transport.advance(1);
  await timedOut;
  assert.equal(transport.aborts(), 1);
  assert.equal(transport.calls[0].signal.aborted, true);

  let rejectBody;
  const stalled = studyTransport(() => ({ok: true, json: () => new Promise((_, reject) => { rejectBody = reject; })}));
  const bodyTimedOut = assert.rejects(stalled.call(todayRequest), {code: 'DAILY_STUDY_TIMEOUT'});
  await stalled.advance(0);
  await stalled.advance(25000);
  await bodyTimedOut;
  rejectBody(new Error('fixture late rejection'));
  await stalled.advance(0);
  assert.equal(stalled.calls.length, 1);
});

test('sign-out, role change and loss of view access block a retry', async () => {
  for (const change of [
    c => { c.appAuthenticationState = 'signed_out'; },
    c => { c.activeMembershipContext.role = 'admin'; },
    c => { c.activeMembershipContext.allowedViews = []; },
  ]) {
    const transport = studyTransport((_, c) => { change(c); return linkFailed(); });
    await assert.rejects(transport.call(todayRequest), {code: 'UNAUTHENTICATED'});
    assert.equal(transport.calls.length, 1);
  }
});

// Just enough of the browser's picture handling: a file is {data, bad}, its converted photo keeps the data.
function photoBrowser(c) {
  const files = new Map();
  let next = 0;
  c.photoUrls = files;
  c.AbortController = AbortController;
  c.URL = class extends URL {
    static createObjectURL(file) { const url = `blob:fixture-${++next}`; files.set(url, file); return url; }
    static revokeObjectURL(url) { files.delete(url); }
  };
  c.Image = class {
    naturalWidth = 3000;
    naturalHeight = 4000;
    set src(url) { this.file = files.get(url); setImmediate(() => this.file.bad ? this.onerror() : this.onload()); }
  };
  c.FileReader = class {
    readAsDataURL(blob) { this.result = 'data:image/jpeg;base64,' + blob.data; setImmediate(() => this.onload()); }
  };
  const createElement = c.document.createElement;
  c.document.createElement = tag => {
    const el = createElement(tag);
    if (tag === 'input') el.click = () => {};
    if (tag === 'canvas') {
      el.getContext = () => ({fillRect() {}, drawImage(image) { el.photo = image.file || image.photo; }});
      el.toBlob = done => done({type: 'image/jpeg', size: 10, data: `${el.photo.data}-${el.width}x${el.height}`});
    }
    return el;
  };
}
async function choosePhotos(v, files, library = false) {
  const input = v.find('input').find(el => library ? el.multiple : el.attributes.capture === 'environment');
  assert.equal(input.accept, 'image/*');
  input.files = files;
  input.onchange();
  for (let i = 0; i < 4 * files.length + 4; i++) await new Promise(resolve => setImmediate(resolve));
}
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };

const fixtureBase = 'https://example.test/paluru/';
function screen(guardianOverrides, startsAt = '2026-12-31T12:00:00Z', {
  hash = '#daily-study', diagnosticsThrows = false, loadDiagnostics = true, photo = false,
} = {}) {
  const listeners = {}, nodes = {}, timers = new Map();
  const images = [], reloads = [], routeChanges = [], stored = new Map(), logged = [];
  let now = Date.parse(startsAt), timerId = 0, renderFailure;
  const addTimer = (callback, delay, interval = 0) => {
    timers.set(++timerId, { callback, at: now + delay, interval });
    return timerId;
  };
  const all = node => [node, ...(node.children || []).flatMap(all)];
  const matches = (node, selector) => selector.startsWith('#') ? node.id === selector.slice(1)
    : selector.startsWith('.') ? node.className?.split(/\s+/).includes(selector.slice(1)) : node.tag === selector;
  const element = tag => ({
    tag, children: [], attributes: {}, textContent: '', dataset: {},
    style: { values: {}, setProperty(key, value) { this.values[key] = String(value); } },
    get isConnected() { return all(c.document.body).includes(this); },
    set src(value) { this.url = value; if (tag === 'img') images.push(this); },
    get src() { return this.url; },
    failImage() { this.complete = true; this.naturalWidth = 0; this.onerror?.(); },
    get firstElementChild() { return this.children[0]; },
    get classList() { return { add: (...names) => { this.className = [this.className, ...names].filter(Boolean).join(' '); }, toggle() {} }; },
    append(...children) {
      for (const child of children) {
        child.remove();
        child.parent = this;
        this.children.push(child);
      }
    },
    replaceChildren(...children) {
      for (const child of this.children) child.parent = null;
      this.children = [];
      this.append(...children);
    },
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
      this.parent = null;
    },
    setAttribute(key, value) { this.attributes[key] = value; if (key === 'class') this.className = value; },
    addEventListener(name, callback) { this['on' + name] = callback; },
    querySelectorAll(selector) { return all(this).slice(1).filter(el => selector.split(', ').includes(el.tag)); },
    querySelector(selector) { return all(this).find(el => matches(el, selector)); },
    focus() { nodes.focused = this; },
    showModal() { this.open = true; },
    close() { this.open = false; },
  });
  for (const id of ['Panel', 'Status', 'Content', 'Reload', 'Back', 'Admin']) nodes['dailyStudy' + id] = element('div');
  nodes.dailyStudyAdmin.hidden = true;
  nodes.dailyStudyReload.textContent = '再読み込み';
  const emit = (name, detail) => listeners[name]?.({ detail });
  const c = {
    BUILD_ID: build,
    location: { hash, reload() { reloads.push(this.hash); } },
    history: { replaceState(_, __, next) { routeChanges.push(next); c.location.hash = next; } },
    localStorage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) },
    console: { info: (...args) => logged.push(args) },
    document: {
      baseURI: fixtureBase, hidden: false, body: element('body'), getElementById: id => nodes[id],
      createElement(tag) {
        if (renderFailure?.tag === tag) {
          const { error } = renderFailure;
          renderFailure = null;
          throw error ?? new Error('fixture render exception');
        }
        return element(tag);
      },
      createElementNS: (_, tag) => element(tag),
      addEventListener(name, callback) {
        const earlier = listeners[name];
        listeners[name] = event => { earlier?.(event); callback(event); };
      },
      dispatchEvent(event) { view.events.push(event.type); emit(event.type, event.detail); },
    },
    Date: class extends Date { static now() { return now; } },
    performance: { now: () => now },
    setTimeout: addTimer, clearTimeout: id => timers.delete(id),
    setInterval: (fn, delay) => addTimer(fn, delay, delay), clearInterval: id => timers.delete(id),
    CustomEvent: class { constructor(type, { detail }) { this.type = type; this.detail = detail; } },
    confirm: message => { view.confirms.push(message); return view.confirm(message); },
  };
  c.globalThis = c;
  c.URL = URL;
  const runScript = file => vm.runInNewContext(read(file), c, {filename: `${fixtureBase}${file}?v=${build}`});
  if (loadDiagnostics) runScript('features/transport/diagnostics.js');
  const diagnostics = c.PALURUTransportDiagnostics;
  if (diagnosticsThrows) c.PALURUTransportDiagnostics = { ...diagnostics, record() { throw new Error('diagnostics exception'); } };
  if (photo) {
    photoBrowser(c);
    runScript('features/daily-study/photo.js');
  }
  runScript('features/daily-study/page.js');
  runScript('features/daily-study/game.js');
  if (guardianOverrides === null) c.PALURUStudyGuardians = null;
  else if (guardianOverrides) c.PALURUStudyGuardians = {...c.PALURUStudyGuardians, ...guardianOverrides};
  const dialog = c.document.body.children[0];
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const view = {
    sent: [], receive: async () => ({saved: true, duplicate: false}),
    calls: [], confirms: [], events: [], images, reloads, routeChanges, logged, respond: async () => today(), confirm: () => true,
    diagnostics: () => JSON.parse(stored.get(diagnostics?.storageKey) ?? '[]'),
    recordReload: () => nodes.dailyStudyReload,
    request: payload => c.PALURUDailyStudy.request(payload),
    now: () => now, photoUrls: () => c.photoUrls,
    failNextElement: (tag, error) => { renderFailure = { tag, error }; },
    signIn: (role, memberUserId, features) => emit('paruru:authenticated', {
      context: {role, memberUserId, features}, dailyStudyApi: p => { view.calls.push(p); return view.respond(p); },
      studyPhotoApi: (p, signal) => { view.sent.push({...p, signal}); return view.receive(p); },
    }),
    open: () => { let pending; emit('daily-study:opened', {waitUntil: x => { pending = x; }}); return pending; },
    text: (root = dialog) => all(root).map(n => n.textContent).filter(Boolean).join('|'),
    adminText: () => all(nodes.dailyStudyContent).map(n => n.textContent).filter(Boolean).join('|'),
    status: () => nodes.dailyStudyStatus.textContent, adminHidden: () => nodes.dailyStudyAdmin.hidden,
    find: tag => all(dialog).filter(n => n.tag === tag),
    select: selector => dialog.querySelector(selector),
    key(key) {
      const event = {key, target: nodes.focused, preventDefault() {}, stopPropagation() {}};
      const confirmation = view.select('.dsg-confirm');
      if (confirmation) confirmation.onkeydown(event);
      else if (key === 'Escape') dialog.oncancel(event);
    },
    findAdmin: tag => all(nodes.dailyStudyContent).filter(n => n.tag === tag),
    heading: () => nodes.focused?.textContent, stage: () => dialog.open ? dialog.dataset.screen : null,
    lock: () => emit('kaz-os:locked'),
    hidden(value) { c.document.hidden = value; emit('visibilitychange'); },
    async advance(ms) {
      const end = now + ms;
      while (true) {
        const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [id, timer] = next;
        now = timer.at;
        if (timer.interval) timer.at += timer.interval;
        else timers.delete(id);
        timer.callback();
      }
      now = end;
      await flush();
    },
    type(value) { const input = view.find('input')[0]; input.value = value; input.oninput(); },
    async submit() { view.find('form')[0].onsubmit({preventDefault() {}}); await flush(); },
    async press(label, admin = false) {
      const el = (admin ? view.findAdmin('button') : view.find('button'))
        .find(b => b.attributes['aria-label'] === label || all(b).some(n => n.textContent === label));
      assert(el, `missing button ${label}`);
      assert(!el.disabled, `disabled button ${label}`);
      for (let node = el; node; node = node.parent) assert(!node.inert, `inactive button ${label}`);
      el.onclick();
      await flush();
    },
  };
  return view;
}

const badge = (kind, goal, now, day = null, label = String(goal)) => ({id: kind + goal, kind, label, now, goal, day, used: false});
const badges = extra => ({yen: 100, ready: 2, open: null, requests: [], badges: [
  badge('streak', 3, 3, '2026-12-31'), badge('streak', 7, 4), badge('solved', 10, 6),
  badge('cured', 5, 0), badge('unit', 7, 7, '2026-12-30', '架空・単元'),
], ...extra});
const asked = state => [{number: 1, count: 2, yen: 200, at: '2026-12-31T21:00:00+09:00', state, closed_at: null}];
const sampleQuestions = () => [
  question(1, {subject: '化学', prompt: '<架空 A>'}),
  question(2, {subject: '科学', prompt: '架空 B', kind: 'number'}),
  question(3, {subject: '公共', prompt: '架空 C', kind: 'order', items: ['架空項目一', '架空項目二'], review: true}),
];
const reviewFolder = 'https://drive.google.com/drive/folders/synthetic-test-example';
const testFever = (extra = {}) => ({
  state: 'active', checked: true, upload_url: reviewFolder, started_at: '2026-12-31T20:55:00+09:00',
  ends_at: '2027-01-01T07:00:00+09:00', correct: 2, bonus: 10, next: {correct: 5, bonus: 20},
  good: false, queued: false, week_left: 1, ...extra,
});
const idleFever = (extra = {}) => testFever({
  state: 'idle', started_at: null, ends_at: null, correct: 0, bonus: 0, next: null, ...extra,
});
function grade(v, questions = sampleQuestions(), attach = null) {
  v.respond = async p => {
    if (p.action === 'answer') questions = questions.map(q => q.slot === p.slot && !q.result
      ? {...q, result: {...result(p.slot === 1 && p.value !== null), ...(p.value === null ? {given: '', note: '時間切れ'} : {})}} : q);
    if (p.action === 'report') questions = questions.map(q => q.slot === p.slot ? {...q, reported: true} : q);
    return {...today(questions), badges: attach};
  };
}
async function begin(v) {
  v.signIn('self_record');
  await v.open();
  await v.press('冒険に出る');
  if (v.stage() === 'ready') await v.press('スタート');
}

test('optional fever is isolated from quests and only strict Drive folders can reach a link', async () => {
  const old = {...today(), badges: badges()};
  assert.equal(api.validate(old), old);
  const invalid = [
    null, testFever({checked: 0}), testFever({week_left: 3}), testFever({good: 'true'}),
    testFever({correct: -1}), testFever({bonus: 51}), testFever({queued: null}),
    testFever({next: {correct: 5, bonus: 40}}), testFever({next: {correct: 2, bonus: 20}}),
    testFever({ends_at: '2027-02-30T07:00:00+09:00'}), testFever({ends_at: '2026-12-31T22:00:00Z'}),
    testFever({ends_at: '2026-12-31T20:00:00+09:00'}), idleFever({started_at: testFever().started_at}),
    ...['javascript:alert(1)', 'https://drive.google.com.evil.invalid/drive/folders/synthetic',
      'https://drive.google.com@evil.invalid/drive/folders/synthetic', 'http://drive.google.com/drive/folders/synthetic',
      'https://drive.google.com/drive/folders/%2fsynthetic'].map(upload_url => testFever({upload_url})),
  ];
  for (const fever of invalid) {
    const response = api.validate({...old, badges: badges({fever, bonus: 20, requests: [{...asked('open')[0], bonus: 20}]})});
    assert.equal(response.questions, old.questions);
    assert.equal(response.badges.fever, undefined);
    assert.equal(response.badges.bonus, undefined);
    assert.equal(response.badges.requests[0].bonus, undefined);
  }
  assert.equal(api.validate({...old, badges: badges({fever: testFever(), bonus: '10'})}).badges.fever, undefined);
  const requestBonus = [{...asked('open')[0], bonus: 201}];
  const sanitized = api.validate({...old, badges: badges({fever: testFever(), bonus: 10, requests: requestBonus})});
  assert(sanitized.badges.fever);
  assert.equal(sanitized.badges.requests[0].bonus, undefined);

  const v = screen();
  grade(v, sampleQuestions(), badges({fever: invalid.at(-1), bonus: 20}));
  await begin(v);
  assert.equal(v.stage(), 'quest');
  await v.press('もどる');
  await v.press('紋章');
  assert.doesNotMatch(v.text(), /フィーバー|小テスト/);
  assert.match(v.text(), /2枚 = 200円/);
});

test('only a crest tag appears on Home, and Palulu shows progress and refreshes after upload', async () => {
  const v = screen();
  let current = testFever({ends_at: '2027-01-02T01:11:00+09:00'});
  v.respond = async () => ({...today(), badges: badges({ready: 0, fever: current, bonus: current.bonus})});
  v.signIn('self_record');
  await v.open();
  assert.equal(v.select('.dsg-fever-crest').attributes['aria-label'], '紋章・フィーバー');
  assert.equal(v.select('.dsg-fever-tag').textContent, 'フィーバー');
  assert.doesNotMatch(v.text(), /残り時間|フィーバー中|\+10円/);
  await v.press('紋章・フィーバー');
  assert.match(v.text(), /いまフィーバー中やで！.*残り時間.*あと1日4時間.*次の交換に.*\+10円.*あと3問.*正解で.*\+20円/);
  const gauge = v.find('progress').find(el => /次のボーナス/.test(el.attributes['aria-label']));
  assert.deepEqual([gauge.value, gauge.max], [2, 5]);
  const [upload] = v.find('a').filter(a => a.textContent === '小テストを出す');
  assert.deepEqual([upload.href, upload.target, upload.rel], [reviewFolder, '_blank', 'noopener noreferrer']);
  assert.match(upload.className, /dsg-primary/);
  assert.match(v.text(), /写真を出すと \+10円。.*5問正解で \+20円、.*10問で \+40円。.*最高 \+50円.*朝7時.*週に2回/);
  upload.onclick();
  v.hidden(true);
  current = testFever({correct: 8, bonus: 20, next: {correct: 10, bonus: 40}});
  v.hidden(false);
  await v.advance(0);
  assert.equal(v.stage(), 'badges');
  assert.match(v.text(), /\+20円.*あと2問.*正解で.*\+40円/);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
  current = testFever({correct: 10, bonus: 50, next: null, good: true, queued: true});
  await v.press('出したよ');
  assert.match(v.text(), /\+50円.*最高まで育ったよ.*いい点のごほうび \+10円.*次のフィーバーも1回/);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today', 'today']);
});

test('idle shows the normal guide, the checked error, or the weekly limit and pending bonus as supplied', async () => {
  const v = screen();
  let current = idleFever(), bonus = 0;
  v.respond = async () => ({...today(), badges: badges({ready: 0, fever: current, bonus})});
  v.signIn('self_record');
  await v.open();
  assert.equal(v.select('.dsg-fever-tag'), undefined);
  await v.press('紋章');
  assert.equal(v.select('.dsg-palulu-balloon').textContent, 'おつかれさま。よう頑張ったね');
  assert.match(v.text(), /小テストの写真を出すと.*フィーバーになるよ/);
  current = idleFever({checked: false});
  await v.press('出したよ');
  assert.match(v.text(), /写真の確認がうまくいかんかった。.*あとでもう一回見てみるね/);
  current = idleFever({week_left: 0}); bonus = 20;
  await v.press('出したよ');
  assert.match(v.text(), /今週のフィーバーはおしまい。.*また来週な.*前のフィーバーの.*\+20円.*次の交換で渡すね/);
  assert.doesNotMatch(v.text(), /小テストの写真を出すと|のこり|育ったよ/);
});

test('a successful submission recheck adds the matching guide until the learner leaves the room', async t => {
  for (const [fever, crest, line] of [
    [idleFever(), '紋章', '確認できたら始まるよ'],
    [testFever(), '紋章・フィーバー', '確認できたら順番に入れるね'],
  ]) {
    for (const trigger of ['button', 'folder']) {
      await t.test(`${fever.state} via ${trigger}`, async () => {
        const v = screen();
        v.respond = async () => ({...today(), badges: badges({fever, bonus: fever.bonus})});
        v.signIn('self_record'); await v.open(); await v.press(crest);
        v.hidden(true);
        v.hidden(false);
        await v.advance(0);
        assert.doesNotMatch(v.text(), /ありがとう。/);
        assert.equal(v.calls.length, 1);
        assert.match(v.text(), /フィーバーのきまり\|確認は朝と夕方の1日2回。\|出した時からの正解も数えるよ。/);
        if (trigger === 'button') await v.press('出したよ');
        else {
          v.find('a').find(a => a.textContent === '小テストを出す').onclick();
          v.hidden(true);
          v.hidden(false);
          await v.advance(0);
        }
        assert.equal(v.calls.length, 2);
        assert.equal(v.text(v.select('.dsg-fever-confirmation-wait')), `ありがとう。|${line}`);
        await v.advance(60000);
        assert.match(v.text(), /ありがとう。/);
        await v.press('もどる');
        assert.doesNotMatch(v.text(), /ありがとう。|確認できたら/);
        await v.press(crest);
        assert.doesNotMatch(v.text(), /ありがとう。/);
      });
    }
  }
});

test('a submission recheck suppresses the confirmation wait when the response settles or blocks it', async t => {
  for (const [label, previous, next, expected] of [
    ['new fever', idleFever(), testFever(), /いまフィーバー中やで！/],
    ['replacement fever', testFever(), testFever({started_at: '2026-12-31T20:58:00+09:00'}), /いまフィーバー中やで！/],
    ['new queue', testFever(), testFever({queued: true}), /次のフィーバーも1回/],
    ['unchecked', idleFever(), idleFever({checked: false}), /写真の確認がうまくいかんかった/],
    ['weekly limit', idleFever(), idleFever({week_left: 0}), /今週のフィーバーはおしまい/],
    ['weekly limit while active', testFever(), testFever({week_left: 0}), /いまフィーバー中やで！/],
  ]) {
    await t.test(label, async () => {
      const v = screen();
      let fever = previous;
      v.respond = async () => ({...today(), badges: badges({fever, bonus: fever.bonus})});
      v.signIn('self_record'); await v.open();
      await v.press(previous.state === 'active' ? '紋章・フィーバー' : '紋章');
      fever = next;
      await v.press('出したよ');
      assert.match(v.text(), expected);
      assert.doesNotMatch(v.text(), /ありがとう。/);
    });
  }
});

test('a failed submission recheck reports the error without leaving a confirmation wait', async () => {
  const v = screen();
  v.respond = async () => ({...today(), badges: badges({fever: idleFever(), bonus: 0})});
  v.signIn('self_record'); await v.open(); await v.press('紋章');
  await v.press('出したよ');
  assert.match(v.text(), /ありがとう。/);
  v.respond = async () => { throw new Error('fixture request failed'); };
  await v.press('出したよ');
  assert.equal(v.stage(), 'badges');
  assert(v.select('.dsg-error').textContent);
  assert.doesNotMatch(v.text(), /ありがとう。/);
});

test('exchanging mid-fever shows the amount still to earn at the next step', async () => {
  const v = screen();
  const fever = testFever({correct: 8, bonus: 20, next: {correct: 10, bonus: 40}});
  let current = badges({ready: 2, fever, bonus: 20});
  v.respond = async ({action}) => {
    if (action === 'redeem') current = badges({ready: 0, fever, bonus: 0, requests: [{...asked('open')[0], yen: 220, bonus: 20}]});
    return {...today(), badges: current};
  };
  v.signIn('self_record'); await v.open(); await v.press('紋章・フィーバー');
  assert.match(v.text(), /次の交換に.*\+20円.*あと2問.*正解で.*\+40円/);
  await v.press('換金する');
  assert.match(v.text(), /2枚を220円に換金します/);
  await v.press('はい');
  assert.match(v.text(), /申請中 2枚・220円/);
  current = {...current, requests: [{...current.requests[0], state: 'paid', closed_at: '2026-12-31T21:00:00+09:00'}]};
  await v.press('出したよ');
  const guide = v.text(v.select('.dsg-fever-lines'));
  assert.match(guide, /ここまでの分は渡したよ.*あと2問.*正解で.*\+20円/);
  assert.doesNotMatch(guide, /次の交換に|\+0円|\+40円/);
});

test('the next step keeps good-mark and earlier fever yen in the exchange total', async () => {
  for (const [extra, bonus, expected] of [
    [{good: true, bonus: 20}, 20, 30],
    [{}, 30, 40],
    [{good: true, bonus: 30, correct: 8, next: {correct: 10, bonus: 40}}, 10, 30],
  ]) {
    const v = screen();
    const fever = testFever({correct: 3, ...extra});
    v.respond = async () => ({...today(), badges: badges({fever, bonus})});
    v.signIn('self_record'); await v.open(); await v.press('紋章・フィーバー');
    assert.match(v.text(v.select('.dsg-fever-lines')), new RegExp(`次の交換に.*\\+${bonus}円.*あと2問.*正解で.*\\+${expected}円`));
  }
});

test('expiry at the legacy 07:00 check uses that same refresh and can show the queued fever', async () => {
  const v = screen(undefined, '2027-01-01T06:59:00+09:00');
  let current = testFever();
  v.respond = async () => ({...today(), badges: badges({fever: current, bonus: current.bonus})});
  v.signIn('self_record'); await v.open(); await v.press('紋章・フィーバー');
  current = testFever({started_at: '2027-01-01T07:00:00+09:00', ends_at: '2027-01-02T07:00:00+09:00'});
  await v.advance(60000);
  assert.match(v.text(), /いまフィーバー中やで！.*あと1日0時間/);
  assert.doesNotMatch(v.text(), /ありがとう。/);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
});

test('the countdown ticks in place and expiry returns to idle and refreshes once', async () => {
  const v = screen();
  const current = testFever({ends_at: '2026-12-31T21:02:00+09:00'});
  v.respond = async () => ({...today(), badges: badges({fever: current, bonus: 10})});
  v.signIn('self_record'); await v.open(); await v.press('紋章・フィーバー');
  const clock = v.select('.dsg-fever-time');
  assert.equal(clock.textContent, 'あと2分');
  await v.advance(60000);
  assert.equal(v.select('.dsg-fever-time'), clock);
  assert.equal(clock.textContent, 'あと1分');
  assert.equal(v.calls.length, 1);
  await v.advance(60000);
  assert.equal(v.select('.dsg-fever-time'), undefined);
  assert.doesNotMatch(v.text(), /いまフィーバー中|あと0分/);
  assert.match(v.text(), /前のフィーバーの.*\+10円/);
  await v.advance(180000);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
  await v.press('もどる');
  assert.equal(v.select('.dsg-fever-tag'), undefined);
});

test('expiry while confirming an exchange defers refresh and never rewrites its total', async () => {
  const v = screen();
  let data = badges({ready: 1, bonus: 20, fever: testFever({ends_at: '2026-12-31T21:00:10+09:00'})});
  v.respond = async () => ({...today(), badges: data});
  v.signIn('self_record'); await v.open(); await v.press('紋章・フィーバー');
  assert.match(v.text(), /1枚 100円 ＋ フィーバー 20円 = 120円/);
  assert.doesNotMatch(v.find('a').find(el => el.textContent === '小テストを出す').className, /dsg-primary/);
  await v.press('換金する');
  assert.match(v.text(), /1枚を120円に換金します/);
  data = badges({ready: 1, bonus: 20, fever: idleFever()});
  await v.advance(10000);
  assert.deepEqual(v.calls.map(p => p.action), ['today']);
  await v.press('やめる');
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
  assert.match(v.text(), /前のフィーバーの.*\+20円/);
});

test('Palulu celebrates a crossed step using the amount still pending after the answer', async () => {
  for (const [before, after, correct, expected, pending = after.bonus] of [
    [4, testFever({correct: 5, bonus: 20, next: {correct: 10, bonus: 40}}), true, 20],
    [9, testFever({correct: 10, bonus: 40, next: null}), true, 40],
    [9, testFever({correct: 10, bonus: 40, next: null}), true, 20, 20],
    [4, testFever({correct: 5, bonus: 20, next: {correct: 10, bonus: 40}}), true, 40, 40],
    [2, testFever({correct: 3}), true, null],
    [4, testFever({correct: 5, bonus: 20, started_at: '2026-12-31T21:00:00+09:00', next: {correct: 10, bonus: 40}}), true, null],
    [4, testFever({correct: 5, bonus: 20, next: {correct: 10, bonus: 40}}), false, null],
  ]) {
    const v = screen();
    const previous = testFever(before >= 5 ? {correct: before, bonus: 20, next: {correct: 10, bonus: 40}} : {correct: before});
    v.respond = async p => {
      const saved = p.action === 'answer', fever = saved ? after : previous;
      const bonus = saved ? pending : previous.bonus + pending - after.bonus;
      return {...today([question(1, {result: saved ? result(correct) : null})]), badges: badges({fever, bonus})};
    };
    await begin(v);
    v.type('架空'); await v.submit();
    assert.equal(v.stage(), 'judgement');
    const pop = v.select('.dsg-fever-growth');
    if (expected === null) assert.equal(pop, undefined);
    else {
      assert.equal(pop.children[1].textContent, `ボーナスが +${expected}円に育ったよ！`);
      assert.match(pop.children[0].src, /palulu\.webp/);
      await v.press('もどる');
      await v.press('紋章・フィーバー');
      assert.match(v.text(v.select('.dsg-fever-lines')), new RegExp(`次の交換に.*\\+${expected}円`));
    }
  }
  assert.match(read('features/daily-study/game.css'), /prefers-reduced-motion: reduce[\s\S]*animation: none !important/);
});

test('admin status shows a fever ledger and requests with bonus; marks honor confirmation, busy and failures', async () => {
  const v = screen();
  const start = testFever().started_at, end = testFever().ends_at;
  const rows = [
    {number: 1, state: 'active', started_at: start, ends_at: end, photos: 2, correct: 5, bonus: 20, good: false},
    {number: 2, state: 'waiting', started_at: null, ends_at: null, photos: 1, correct: 0, bonus: 10, good: false},
    {number: 3, state: 'ended', started_at: start, ends_at: end, photos: 1, correct: 10, bonus: 50, good: true},
    {number: 4, state: 'excluded', started_at: null, ends_at: null, photos: 1, correct: 0, bonus: 0, good: false},
  ];
  const response = (fevers = rows) => ({days: [], badges: badges({bonus: 20, fever: idleFever(), fevers,
    requests: [{...asked('open')[0], yen: 220, bonus: 20}]})});
  v.signIn('self_record');
  await assert.rejects(v.request({action: 'fever_mark', number: 1, result: 'good'}), {code: 'FORBIDDEN'});
  assert.equal(v.calls.length, 0);
  v.signIn('admin', 'fixture-admin', {'daily-study': true});
  v.respond = async () => response();
  await v.open();
  assert.match(v.adminText(), /換金の申請：.*2枚・220円.*内訳 200円 ＋.*フィーバー 20円/);
  assert.match(v.adminText(), /まだ換金していないバッジ：.*2枚・220円.*内訳 200円 ＋.*フィーバー 20円/);
  assert.match(v.adminText(), /小テストのフィーバー.*目安は6割以上.*開催中.*写真 2枚.*正解 5問.*ボーナス 20円.*順番待ち.*終了.*対象外/);
  assert.deepEqual(v.findAdmin('a').map(el => [el.href, el.rel]), [[reviewFolder, 'noopener noreferrer']]);
  assert.equal(v.findAdmin('button').filter(el => el.textContent === 'いい点（+10円）').length, 2);
  v.confirm = () => false;
  await v.press('いい点（+10円）', true);
  assert.match(v.confirms.at(-1), /いい点.*あとから変えられません/);
  assert.equal(v.calls.length, 1);
  v.confirm = () => true;
  let release;
  v.respond = () => new Promise(resolve => { release = resolve; });
  await v.press('いい点（+10円）', true);
  assert.deepEqual({...v.calls.at(-1)}, {action: 'fever_mark', number: 1, result: 'good'});
  assert.match(v.status(), /保存中/);
  assert(v.findAdmin('button').every(el => el.disabled));
  const marked = [{...rows[0], good: true, bonus: 30}, ...rows.slice(1)];
  release(response(marked));
  await v.advance(0);
  assert.match(v.status(), /いい点.*記録しました/);
  assert.equal(v.findAdmin('button').filter(el => el.textContent === 'いい点（+10円）').length, 1);
  v.respond = async () => response(marked);
  await v.press('対象外にする', true);
  assert.match(v.confirms.at(-1), /対象外.*あとから変えられません/);
  assert.deepEqual({...v.calls.at(-1)}, {action: 'fever_mark', number: 2, result: 'excluded'});
  assert.match(v.adminText(), /受け取ったデータの形を確認できませんでした/);
  v.respond = async () => response([marked[0], {...rows[1], state: 'excluded'}, ...rows.slice(2)]);
  await v.press('対象外にする', true);
  assert.match(v.status(), /対象外として記録しました/);
  assert.equal(v.findAdmin('button').filter(el => el.textContent === '対象外にする').length, 0);
  v.respond = async () => response([{...rows[0], photos: -1}]);
  await v.open();
  assert.doesNotMatch(v.adminText(), /小テストのフィーバー/);
  assert.match(v.adminText(), /本人のバッジ/);
});

test('granted viewers only load the read-only record and a denied reload clears it', async () => {
  for (const role of ['', 'self_record', 'guardian']) {
    const v = screen();
    v.respond = async () => ({released: true, bank_total: 42, days: [{day: '2026-12-31', opened_at: null, results: []}],
      badges: badges({fever: idleFever(), fevers: [{number: 1, state: 'waiting', started_at: null, ends_at: null,
        photos: 1, correct: 0, bonus: 0, good: false}], requests: [...asked('open'), {...asked('paid')[0], number: 2}]})});
    v.signIn(role, 'fixture-viewer', {'daily-study': true});
    await v.open();
    assert.deepEqual(v.calls.map(p => p.action), ['status']);
    assert.equal(v.adminHidden(), false);
    assert.equal(v.stage(), null);
    const [intro] = v.findAdmin('p');
    assert.equal(intro.className, 'ds-sub');
    assert.equal(intro.textContent, '見るだけの画面です。');
    assert.match(v.adminText(), /^見るだけの画面です。.*本人のバッジ.*換金の申請：2枚・200円.*これまでの換金.*小テストのフィーバー.*順番待ち.*本人の記録（14日分）.*未開封.*最後に読み込んだ時刻/);
    assert.equal(v.findAdmin('button').length, 0);
    assert.equal(v.findAdmin('a').length, 0);
    assert.doesNotMatch(v.adminText(), /渡した|取り消す|いい点の目安|対象外にする|写真フォルダ|本人の画面を試す/);
    for (const action of ['settle', 'fever_mark', 'today', 'answer', 'redeem', 'nudge_seen']) {
      await assert.rejects(v.request({action}), {code: 'FORBIDDEN'});
    }
    assert.equal(v.calls.length, 1);
    v.respond = async () => { throw Object.assign(new Error('fixture access revoked'), {code: 'FORBIDDEN'}); };
    v.recordReload().onclick();
    await v.advance(0);
    assert.deepEqual(v.calls.map(p => p.action), ['status', 'status']);
    assert.match(v.status(), /使える人が決まっています/);
    assert.equal(v.adminText(), '見るだけの画面です。');
  }
});

test('changing between the granted learner and a viewer resets the previous screen', async () => {
  const v = screen();
  const features = {'daily-study': true};
  v.signIn('self_record', 'second_son', features);
  await v.open();
  assert.equal(v.stage(), 'home');
  assert(v.adminHidden());
  v.signIn('self_record', 'fixture-viewer', features);
  assert.equal(v.stage(), null);
  v.respond = async p => p.action === 'status' ? {days: [], badges: badges()} : today();
  await v.open();
  assert.match(v.adminText(), /本人のバッジ/);
  v.signIn('self_record', 'fixture-viewer', {'daily-study': false});
  assert.equal(v.adminText(), '');
  assert(v.adminHidden());
  v.signIn('self_record', 'second_son', features);
  await v.open();
  assert.equal(v.stage(), 'home');
  assert(v.adminHidden());
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'status', 'today']);
});

test('a number answer displays its unit separately from the submitted value', async () => {
  const v = screen();
  grade(v, [question(1, {kind: 'number', unit_label: 'mL'})]);
  await begin(v);
  const unit = v.select('.dsg-unit');
  assert.equal(unit?.tag, 'span');
  assert.equal(unit.textContent, 'mL');
  v.type('12.5');
  await v.submit();
  assert.equal(v.calls.at(-1).action, 'answer');
  assert.equal(v.calls.at(-1).value, '12.5');
});

test('a valid Today response with a render failure stores one safe D1 and reloads the existing route', async () => {
  const v = screen();
  v.respond = async () => { v.failNextElement('img'); return today(); };
  v.signIn('self_record');
  await v.open();
  assert.equal(v.heading(), '塔を表示できません');
  const location = v.text().match(/（D1・(page\.js:\d+)）/)?.[1];
  assert(location);
  const records = v.diagnostics();
  assert.equal(records.length, 1);
  const {requestClass, action, errorCode, classification, outcome, buildId} = records[0];
  assert.deepEqual({requestClass, action, errorCode, classification, outcome, buildId}, {
    requestClass: 'study', action: 'study.render', errorCode: `D1_${location.toUpperCase().replace(/[.:]/g, '_')}`,
    classification: 'unknown', outcome: 'unresolved', buildId: build,
  });
  assert.doesNotMatch(JSON.stringify([v.text(), records, v.logged]), /fixture render exception|問い|架空|https:\/\//);
  await v.advance(86400000);
  assert.deepEqual(v.reloads, []);
  await v.press('画面を読み直す');
  assert.deepEqual(v.routeChanges, []);
  assert.deepEqual(v.reloads, ['#daily-study']);
  assert.deepEqual(v.calls.map(p => p.action), ['today']);
});

test('admin record distinguishes N1 and reloads the document for D1, adding the study route if needed', async () => {
  const v = screen(undefined, undefined, {hash: ''});
  v.signIn('admin');
  v.respond = async () => { throw {code: 'DAILY_STUDY_NETWORK'}; };
  await v.open();
  assert.match(v.adminText(), /（N1）/);
  assert.equal(v.recordReload().textContent, '再読み込み');
  v.respond = async () => { v.failNextElement('table'); return {days: []}; };
  await v.open();
  assert.match(v.status(), /（D1・page\.js:\d+）$/);
  assert.doesNotMatch(v.adminText(), /（N1）/);
  assert.equal(v.recordReload().textContent, '画面を読み直す');
  v.recordReload().onclick();
  assert.deepEqual(v.routeChanges, ['#daily-study']);
  assert.deepEqual(v.reloads, ['#daily-study']);
  assert.deepEqual(v.calls.map(p => p.action), ['status', 'status']);
});

test('D1 accepts Safari frames from the study scripts only and survives broken diagnostics', async () => {
  const v = screen(undefined, undefined, {diagnosticsThrows: true});
  const stack = [
    'sceneFor@https://third-party.test/paluru/features/daily-study/game.js:20:5',
    'sceneFor@https://example.test/other/features/daily-study/game.js:23:5',
    `sceneFor@${fixtureBase}features/daily-study/game.js?v=${build}:33:5`,
  ].join('\n');
  v.respond = async () => {
    v.failNextElement('img', {message: 'fixture private message', stack});
    return today();
  };
  v.signIn('self_record'); await v.open();
  assert.match(v.text(), /（D1・game\.js:33）/);
  assert.doesNotMatch(v.text(), /private message|https:\/\//);
  assert.equal(v.diagnostics().length, 0);
  await v.press('画面を読み直す');
  assert.deepEqual(v.reloads, ['#daily-study']);
  assert.deepEqual(v.calls.map(p => p.action), ['today']);
});

test('D1 without an owned frame stores and shows only the base code', async () => {
  for (const error of [{}, {stack: '    at render (https://third-party.test/features/daily-study/game.js:4:1)'}]) {
    const v = screen();
    v.respond = async () => { v.failNextElement('img', error); return today(); };
    v.signIn('self_record'); await v.open();
    assert.match(v.text(), /（D1）/);
    assert.deepEqual(v.diagnostics().map(record => record.errorCode), ['D1']);
  }
});

test('network and unreadable response errors keep the request retry button', async () => {
  for (const [code, label] of [['DAILY_STUDY_NETWORK', 'N1'], ['DAILY_STUDY_UNREADABLE', 'R1']]) {
    const v = screen();
    v.respond = async () => { throw {code}; };
    v.signIn('self_record'); await v.open();
    assert.equal(v.heading(), '塔につながりません');
    assert(v.text().includes(`（${label}）`));
    v.respond = async () => today();
    await v.press('もう一度');
    assert.equal(v.stage(), 'home');
    assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
    assert.deepEqual(v.reloads, []);
    assert.deepEqual(v.diagnostics(), []);
  }
});

test('an answer whose first response was lost is sent twice and applied once', async () => {
  const v = screen(), questions = sampleQuestions(), saved = new Map();
  const transport = studyTransport(options => {
    const payload = JSON.parse(options.body);
    if (payload.action === 'today') return Response.json(today(questions));
    saved.set(options.body, today(questions.map(q => q.slot === payload.slot ? {...q, result: result(true)} : q)));
    return linkFailed();
  }, (xhr, body) => xhr.reply(JSON.stringify(saved.get(body))));
  v.respond = transport.call;
  await begin(v);
  v.type('架空の答え');
  await v.submit();
  assert.deepEqual(v.calls.map(payload => payload.action), ['today', 'answer']);
  assert.deepEqual(transport.calls.map(call => call.transport), ['fetch', 'fetch', 'xhr']);
  assert.equal(transport.calls[1].body, transport.calls[2].body);
  assert.equal(saved.size, 1);
  assert.equal(v.stage(), 'judgement');
  assert.equal(v.text().match(/撃破！/g)?.length, 1);
});

test('an answer display failure reloads the document without resubmitting or fetching', async () => {
  const v = screen(), questions = sampleQuestions();
  let saved = today(questions);
  v.respond = async payload => {
    if (payload.action === 'answer') {
      saved = today(questions.map(q => q.slot === payload.slot ? {...q, result: result(true)} : q));
      v.failNextElement('dl');
    }
    return saved;
  };
  await begin(v);
  v.type('架空の答え');
  await v.submit();
  assert.equal(v.heading(), '塔を表示できません');
  assert.match(v.text(), /（D1・page\.js:\d+）/);
  await v.press('画面を読み直す');
  assert.deepEqual(v.reloads, ['#daily-study']);
  assert.deepEqual(v.calls.map(payload => payload.action), ['today', 'answer']);
  assert.doesNotMatch(JSON.stringify([v.text(), v.diagnostics(), v.logged]), /fixture render exception|架空の答え|<架空 A>|解説/);
});

test('pure limits, floors from units, nearest badge and retained admin badge rows', () => {
  const game = context.PALURUStudyGame;
  assert.deepEqual({...game.limits}, {term: 30, formula: 60, order: 60, number: null, choice: 60});
  assert.deepEqual({...game.floor(badges())}, {now: 7, total: 7});
  assert.deepEqual({...game.floor({badges: [badge('unit', 7, 11), badge('unit', 10, 3)]})}, {now: 10, total: 17});
  assert.equal(game.nextBadge(badges()).id, 'streak7');
  assert.equal(game.nextBadge(null), null);
  assert.deepEqual(JSON.parse(JSON.stringify(api.badgeRows(badges().badges))), [
    ['連続で学習', '4日', '獲得 1枚・次は 7日', true], ['正解した問題', '6問', '次は 10問', false],
    ['まちがいを克服', '0問', '次は 5問', false], ['架空・単元', '7/7問', '獲得', true],
  ]);
  assert.throws(() => api.validate({...today(), badges: {yen: '100'}}), {code: 'DAILY_STUDY_INVALID_RESPONSE'});
});

test('learner sees one quest at a time, judgement waits, then results and local review', async () => {
  const v = screen(); grade(v);
  v.signIn('self_record'); await v.open();
  assert.equal(v.stage(), 'home');
  assert(v.adminHidden());
  assert.equal(v.select('.dsg-stages').children.length, 3);
  assert.deepEqual(v.calls.map(p => p.action), ['today']);
  assert.doesNotMatch(v.text(), /架空 A|架空 B|架空 C/);
  await v.press('冒険に出る'); assert.equal(v.stage(), 'ready');
  assert.match(v.text(), /用語は30秒。.*30秒をすぎると、逃げられるよ/);
  await v.press('スタート'); assert.equal(v.heading(), '第1の間 / 3');
  assert.match(v.text(), /<架空 A>/);
  assert.doesNotMatch(v.text(), /架空 B|架空 C|正しい答え/);
  assert.equal(v.find('input').length, 1);
  v.type('合成入力'); await v.submit();
  assert.equal(v.stage(), 'judgement'); assert.match(v.text(), /撃破！.*あなたの答え.*正しい答え.*解説/);
  await v.advance(120000); assert.equal(v.stage(), 'judgement');
  await v.press('次の間へ'); assert.equal(v.heading(), '第2の間 / 3');
  assert.match(v.text(), /時間制限なし・じっくりでOK/);
  v.type('1'); await v.submit();
  assert.match(v.text(), /逃げられた.*あとで再戦できるよ/);
  await v.press('次の間へ'); assert.equal(v.heading(), '冒険の準備');
  assert.match(v.text(), /並べ替えは60秒。.*60秒をすぎると、逃げられるよ/);
  await v.press('スタート'); assert.equal(v.heading(), '第3の間 / 3');
  assert.match(v.text(), /リベンジ戦/);
  await v.press('架空項目二'); await v.press('架空項目一'); await v.submit();
  assert.deepEqual(Array.from(v.calls.at(-1).value), [1, 0]);
  await v.press('結果へ'); assert.match(v.text(), /1\/3 正解.*突破口をひらいた.*○ 化学.*× 科学.*× 公共/);
  const done = v.calls.length;
  await v.press('復習の間'); assert.match(v.text(), /架空 B/); assert.doesNotMatch(v.text(), /正しい答え/);
  assert.match(v.select('.dsg-character').src, /gear-golem\.webp/);
  await v.press('答えを見る'); assert.match(v.text(), /正しい答え.*解説/);
  await v.press('次へ'); assert.match(v.text(), /架空 C/);
  await v.press('答えを見る'); await v.press('次へ');
  await v.press('塔にもどる'); assert.match(v.text(), /今日の冒険はクリア！.*次のクエストは 20:00/);
  await v.press('逃げられた'); assert.equal(v.stage(), 'judgement');
  assert.equal(v.calls.length, done);
  assert(v.calls.every(p => p.action !== 'status'));
});

test('no clock before Start; time pauses while hidden, confirming or away from the quest', async () => {
  const v = screen(); grade(v);
  v.signIn('self_record'); await v.open();
  await v.advance(31000);
  await v.press('冒険に出る'); await v.advance(31000);
  assert.deepEqual(v.calls.map(p => p.action), ['today']);
  await v.press('スタート'); assert.match(v.text(), /あと 30 秒/);
  await v.advance(25000); assert.match(v.text(), /あと 5 秒/);
  v.hidden(true); await v.advance(60000); v.hidden(false);
  assert.match(v.text(), /あと 5 秒/);
  await v.press('この問題おかしい');
  assert.match(v.text(), /今後は出なくなります/);
  assert.deepEqual(v.select('.dsg-pair').children.map(el => el.textContent), ['やめる', 'はい']);
  assert.equal(v.select('.dsg-shell').inert, true);
  assert.equal(v.heading(), 'やめる');
  v.key('Tab'); assert.equal(v.heading(), 'はい');
  v.key('Tab'); assert.equal(v.heading(), 'やめる');
  v.hidden(true); await v.advance(20000); v.hidden(false);
  await v.advance(20000);
  assert.equal(v.calls.length, 1);
  v.key('Escape');
  assert.equal(v.select('.dsg-shell').inert, false);
  assert.equal(v.heading(), 'この問題おかしい');
  assert.equal(v.confirms.length, 0);
  assert.match(v.text(), /あと 5 秒/);
  v.type('架空の途中');
  await v.press('もどる'); await v.advance(31000);
  await v.press('冒険に出る'); assert.equal(v.stage(), 'quest');
  assert.equal(v.find('input')[0].value, '架空の途中');
  assert.match(v.text(), /あと 5 秒/);
  await v.advance(5000);
  assert.deepEqual({...v.calls.at(-1)}, {action: 'answer', day: '2026-12-31', slot: 1, value: '架空の途中'});
});

test('timer for every kind and timeout with empty, partial and complete answers', async () => {
  for (const [kind, draft, sent] of [
    ['term', '', null], ['formula', 'X7', 'X7'], ['order', [1], null], ['order', [1, 0], [1, 0]], ['number', '7', undefined],
  ]) {
    const v = screen();
    grade(v, [question(1, {kind, items: kind === 'order' ? ['架空項目一', '架空項目二'] : []})]);
    await begin(v);
    const limit = context.PALURUStudyGame.limits[kind];
    if (kind === 'order') for (const i of draft) await v.press(['架空項目一', '架空項目二'][i]);
    else v.type(draft);
    if (limit === null) {
      await v.advance(120000); assert.equal(v.calls.length, 1); assert.match(v.text(), /時間制限なし/);
    } else {
      assert.match(v.text(), new RegExp(`あと ${limit} 秒`));
      await v.advance(limit * 1000 - 100); assert.equal(v.calls.length, 1);
      await v.advance(100); assert.equal(v.calls.length, 2);
      assert.deepEqual(JSON.parse(JSON.stringify(v.calls.at(-1).value)), sent);
      if (sent === null) {
        assert.equal(v.select('.dsg-verdict-banner').textContent, '時間切れ！');
        assert.match(v.text(), /あとで再戦できるよ/);
      }
    }
  }
});

test('a wrong draft sent at timeout keeps the payload and shows the timed judgement', async () => {
  const v = screen();
  grade(v, [question(2, {kind: 'formula'})]);
  await begin(v);
  v.type('X7');
  await v.advance(60000);
  assert.deepEqual({...v.calls.at(-1)}, {action: 'answer', day: '2026-12-31', slot: 2, value: 'X7'});
  assert.equal(v.heading(), '時間切れ！');
  assert.match(v.text(), /あとで再戦できるよ.*あなたの答え/);
});

test('empty submissions, a lost send, and token refresh preserve the input and remaining time', async () => {
  const v = screen(); grade(v); await begin(v);
  await v.submit(); assert.equal(v.calls.length, 1); assert.match(v.text(), /答えを入れてから/);
  v.type('架空入力');
  await v.advance(7000);
  let reject;
  v.respond = () => new Promise((_, fail) => { reject = fail; });
  await v.submit();
  assert(v.find('input')[0].disabled);
  await v.submit();
  await v.advance(30000);
  assert.equal(v.calls.length, 2);
  reject(new TypeError('network')); await v.advance(0);
  assert.match(v.text(), /通信できませんでした。（U1）もう一度押してください。二重に記録されることはありません/);
  v.signIn('self_record');
  await v.advance(30000);
  assert.equal(v.find('input')[0].value, '架空入力');
  assert.match(v.text(), /あと 23 秒/);
  assert.equal(v.calls.length, 2);
  grade(v); await v.submit();
  assert.equal(v.calls.at(-1).value, '架空入力');
  assert.equal(v.stage(), 'judgement');
});

test('answer awards only actual floor gain and newly earned badges', async () => {
  const v = screen(), base = [badge('unit', 7, 6), badge('solved', 10, 6)];
  v.respond = async () => ({...today(sampleQuestions()), badges: badges({badges: base})});
  await begin(v);
  v.respond = async () => ({...today([question(1, {result: result(true)})]), badges: badges({
    badges: [badge('unit', 7, 7, '2026-12-31'), base[1]],
  })});
  v.type('架空入力'); await v.submit();
  assert.match(v.text(), /\+1階.*紋章を手に入れた！/);
  await v.press('結果へ'); assert.match(v.text(), /今日 \+1階.*今日の紋章/);
});

test('connection retry, day changes and permission failures clear stale screens', async () => {
  const v = screen(); grade(v); await begin(v); v.type('前の日の入力');
  v.respond = async p => {
    if (p.action === 'answer') throw Object.assign(new Error('x'), {code: 'STUDY_DAY_CHANGED'});
    return {...today(), day: '2027-01-01'};
  };
  await v.submit(); assert.equal(v.stage(), 'home'); assert.match(v.text(), /新しいクエストの時間になりました。/);
  await v.press('冒険に出る'); assert.equal(v.stage(), 'ready');
  await v.press('スタート'); assert.equal(v.find('input')[0].value, '');
  await v.press('×'); assert.equal(v.stage(), null); assert(v.events.includes('paruru:view-request'));
  v.respond = async () => { throw new TypeError('network'); };
  await v.open(); assert.equal(v.stage(), 'error'); assert.match(v.text(), /通信できませんでした/); assert.doesNotMatch(v.text(), /問い/);
  assert.match(v.select('.dsg-scenery').src, /tower-night\.webp/);
  v.respond = async () => { throw Object.assign(new Error('x'), {code: 'FORBIDDEN'}); };
  await v.press('もう一度'); assert.equal(v.stage(), 'denied'); assert.match(v.text(), /使える人が決まっています/);
  v.lock(); assert.equal(v.text(), '');
});

test('preparing is a separate screen and can retry when the tower becomes ready', async () => {
  const v = screen();
  v.signIn('self_record');
  v.respond = async () => ({...today([]), status: 'preparing'});
  await v.open(); assert.equal(v.heading(), '塔の準備中');
  assert.doesNotMatch(v.text(), /冒険に出る/);
  grade(v);
  await v.press('もう一度'); assert.equal(v.stage(), 'home');
});

test('legacy preparing refreshes automatically at 20:00', async () => {
  const v = screen(undefined, '2026-12-31T19:59:59+09:00');
  v.signIn('self_record');
  v.respond = async () => ({...today([]), day: '2026-12-30', status: 'preparing'});
  await v.open();
  assert.equal(v.stage(), 'preparing');
  v.respond = async () => today();
  await v.advance(1000);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
  assert.equal(v.stage(), 'home');
});

test('20:00 JST reloads once, including on resume; a failed reload waits for retry', async () => {
  const v = screen(); grade(v); await begin(v);
  v.hidden(true);
  await v.advance(23 * 3600000);
  assert.equal(v.calls.length, 1);
  v.respond = async () => { throw new TypeError('network'); };
  v.hidden(false); await v.advance(0);
  assert.equal(v.stage(), 'error');
  await v.advance(60000); assert.equal(v.calls.length, 2);
  v.respond = async () => ({...today(), day: '2027-01-01'});
  await v.press('もう一度');
  assert.match(v.text(), /新しいクエストの時間になりました。/);
});

test('lock discards a delayed answer and allows the next session to load', async () => {
  const v = screen(); grade(v); await begin(v);
  let resolve;
  v.respond = () => new Promise(done => { resolve = done; });
  v.type('架空入力'); await v.submit();
  v.lock(); assert.equal(v.stage(), null); assert.equal(v.text(), '');
  v.signIn('self_record'); grade(v);
  const opening = v.open();
  await v.advance(0); assert.equal(v.calls.length, 2);
  resolve(today([question(1, {result: result(true)})]));
  await opening;
  assert.equal(v.stage(), 'home'); assert.equal(v.calls.length, 3);
  assert.doesNotMatch(v.text(), /正しい答え/);
});

test('report confirms, closes the quest and sends no fabricated answer', async () => {
  const v = screen(); grade(v); await begin(v);
  await v.press('この問題おかしい');
  assert.equal(v.calls.length, 1);
  await v.press('やめる');
  assert.equal(v.heading(), 'この問題おかしい');
  assert.equal(v.calls.length, 1);
  await v.press('この問題おかしい'); await v.press('はい');
  assert.deepEqual({...v.calls.at(-1)}, {action: 'report', day: '2026-12-31', slot: 1});
  assert.match(v.text(), /指摘済み.*もう出ません/);
  assert.doesNotMatch(v.text(), /正しい答え/);
});

test('redemption confirms the amount and number, reloads changed badges, and hides the button when open', async () => {
  const v = screen();
  const data = extra => ({...today(), badges: badges(extra)});
  let extra = {ready: 4, requests: asked('paid')};
  v.respond = async () => data(extra);
  v.signIn('self_record'); await v.open();
  await v.press('紋章'); assert.match(v.text(), /4枚 = 400円.*受け渡しずみ.*連続.*正解.*リベンジ.*単元制覇/);
  v.respond = async p => {
    if (p.action === 'redeem') throw Object.assign(new Error('x'), {code: 'STUDY_BADGES_CHANGED'});
    return data(extra);
  };
  await v.press('換金する'); assert.equal(v.select('.dsg-confirm-question').textContent, '4枚を400円に換金します。Kazに知らせます。');
  assert.equal(v.calls.length, 1);
  await v.press('やめる'); assert.equal(v.heading(), '換金する');
  assert.equal(v.calls.length, 1);
  await v.press('換金する'); await v.press('はい');
  assert.deepEqual({...v.calls.at(-2)}, {action: 'redeem', day: '2026-12-31', count: 4, number: 2});
  assert.equal(v.calls.at(-1).action, 'today');
  assert.match(v.text(), /バッジの枚数が変わりました/);
  await v.press('紋章');
  extra = {ready: 0, requests: [{...asked('open')[0], number: 2, count: 4, yen: 400}, ...asked('paid')]};
  v.respond = async () => data(extra);
  await v.press('換金する'); await v.press('はい');
  assert.match(v.text(), /申請中 4枚・400円/); assert.doesNotMatch(v.text(), /換金する|0枚 = 0円/);
  extra = {ready: 0, requests: asked('paid')};
  await v.press('もどる'); await v.press('×'); await v.open(); await v.press('紋章');
  assert.match(v.text(), /紋章を集めると、ここに宝がたまるよ/);
  assert.doesNotMatch(v.text(), /換金する|0枚 = 0円/);
});

test('ready is seen only after Start and is tracked per kind even for matching limits', async () => {
  const v = screen();
  grade(v, [question(1, {subject: '化学', kind: 'formula'}), question(2, {subject: '公共', kind: 'order'}), question(3, {kind: 'formula'})]);
  v.signIn('self_record'); await v.open();
  await v.press('冒険に出る');
  assert.match(v.text(), /化学式は60秒。/);
  await v.press('もどる'); await v.press('冒険に出る');
  assert.equal(v.stage(), 'ready');
  await v.press('スタート'); v.type('X7'); await v.submit();
  await v.press('次の間へ');
  assert.equal(v.stage(), 'ready');
  assert.match(v.text(), /並べ替えは60秒。/);
  await v.press('もどる'); await v.press('3の間・架空');
  assert.equal(v.stage(), 'quest');
  assert.match(v.text(), /あと 60 秒/);
});

test('Home uses matching stat lines and shows the next streak goal', async () => {
  for (const [goals, detail] of [
    [[badge('streak', 3, 3, '2026-12-30'), badge('streak', 7, 6)], 'つぎは 7日'],
    [[badge('streak', 3, 3, '2026-12-30'), badge('streak', 6, 6, '2026-12-31')], '最高の紋章'],
    [[], '—'],
  ]) {
    const v = screen();
    grade(v, sampleQuestions().slice(0, 2), badges({badges: [...goals, badge('unit', 61, 9), badge('solved', 10, 9)]}));
    v.signIn('self_record'); await v.open();
    const chips = v.select('.dsg-hud').children;
    assert.deepEqual(chips.map(chip => chip.className), ['dsg-chip', 'dsg-chip', 'dsg-chip']);
    assert.deepEqual(chips.map(chip => chip.children.length), [3, 3, 3]);
    assert.deepEqual(chips.map(chip => chip.children[0].textContent), ['現在の階', '連続日数', '今日の正解']);
    assert.deepEqual(chips.map(chip => chip.children[1].className), Array(3).fill('dsg-chip-value'));
    assert.deepEqual(chips.map(chip => chip.children[1].children.at(-1).textContent), ['9階', goals.length ? '6日' : '0日', '0/2']);
    assert.deepEqual(chips.map(chip => chip.children[2].textContent), ['全 61 階', detail, '☆☆']);
    assert.equal(v.select('.dsg-stages').children.length, 2);
    assert(v.select('.dsg-stages').children.every(el => el.className.includes('dsg-stage')));
  }
});

test('result gives the title for each score and shares the action grid', async () => {
  const titles = ['作戦を立て直そう', '突破口をひらいた', 'あと一歩！', '完全制覇！'];
  for (const [score, title] of titles.entries()) {
    const v = screen();
    grade(v, [1, 2, 3].map(slot => question(slot, {result: result(slot <= score)})));
    v.signIn('self_record'); await v.open();
    assert.match(v.text(), new RegExp(`今日の正解.*${score}/3.*${'★'.repeat(score)}${'☆'.repeat(3 - score)}`));
    const homeActions = v.find('a')[0].parent;
    assert.equal(homeActions.className, 'dsg-pair');
    assert.deepEqual(homeActions.children.map(el => [el.tag, el.textContent]), [
      ['button', '結果を見る'], ['button', '復習の間'], ['button', '紋章'], ['a', '英検（ChatGPT）'],
    ]);
    await v.press('結果を見る');
    assert.match(v.text(), new RegExp(`${score}/3 正解.*${title}`));
    assert.deepEqual(v.select('.dsg-pair').children.map(el => el.textContent),
      score === 3 ? ['塔にもどる'] : ['復習の間', '塔にもどる']);
  }
});

test('legacy two- and five-question sets use their length in stages, titles and result progress', async () => {
  for (const total of [2, 5]) {
    const v = screen();
    const questions = Array.from({length: total}, (_, i) => question(i + 1, {subject: `架空${i + 1}`, kind: 'number'}));
    v.signIn('self_record');
    grade(v, questions);
    await v.open();
    const stages = v.select('.dsg-stages');
    assert.equal(stages.children.length, total);
    assert.equal(stages.style.values['--dsg-stage-columns'], String(total));
    if (total <= 3) assert.equal(v.select('.dsg-star-glyphs').textContent, '☆'.repeat(total));
    else assert.equal(v.find('progress').find(p => p.attributes['aria-label'] === '今日の正解').max, total);
    await v.press(`${total}の間・架空${total}${total >= 4 ? '・挑戦できる' : ''}`);
    assert.equal(v.heading(), `第${total}の間 / ${total}`);
    await v.press('×');
    for (const [score, title] of [[0, '作戦を立て直そう'], [total - 1, 'あと一歩！'], [total, '完全制覇！']]) {
      grade(v, questions.map((q, i) => ({...q, result: result(i < score)})));
      await v.open();
      if (total <= 3) assert.equal(v.select('.dsg-star-glyphs').textContent, '★'.repeat(score) + '☆'.repeat(total - score));
      await v.press('結果を見る');
      if (total <= 3) assert.equal(v.select('.dsg-stars').children.length, total);
      else assert.equal(v.select('.dsg-progress').value, score);
      assert.match(v.text(), new RegExp(`${score}/${total} 正解.*${title}`));
      assert.match(v.select('.dsg-result-painting').src, /tower-night\.webp/);
      await v.press('×');
    }
  }
});

const paintingNames = images => [...new Set(images.map(img => path.posix.basename(img.src.split('?')[0], '.webp')))];

test('paintings use local versioned URLs, load on demand and preload only the next stage', async () => {
  const v = screen();
  grade(v);
  assert.equal(v.images.length, 0);
  v.signIn('self_record');
  assert.equal(v.images.length, 0);
  await v.open();
  assert.deepEqual(paintingNames(v.images), ['tower-night', 'tower-sides', 'climber', 'flask-slime-icon', 'gear-golem-icon', 'scale-griffin-icon']);
  const frame = v.select('.dsg-tower-frame');
  const sides = v.select('.dsg-tower-sides'), tower = v.select('.dsg-tower-painting');
  assert.deepEqual(frame.children, [sides, tower, v.select('.dsg-climber')]);
  assert.deepEqual([sides.width, sides.height], [1306, 1045]);
  assert.deepEqual(paintingNames(v.find('img')).slice(0, 2), ['tower-sides', 'tower-night']);
  tower.onload();
  assert.deepEqual(paintingNames(v.images.slice(-2)), ['alchemy-workshop', 'flask-slime']);
  const [room, guardian] = v.images.slice(-2);
  room.onload(); guardian.onload();
  const from = v.images.length;
  await v.press('冒険に出る');
  assert.equal(v.images.length, from);
  assert.equal(v.select('.dsg-room'), room);
  assert.equal(v.select('.dsg-character'), guardian);
  await v.press('スタート');
  assert.equal(v.select('.dsg-room'), room);
  assert.equal(v.select('.dsg-character'), guardian);
  assert.deepEqual(paintingNames(v.images.slice(from)), ['gear-chamber', 'gear-golem']);
  const [nextRoom, nextGuardian] = v.images.slice(from);
  nextRoom.onload(); nextGuardian.onload();
  const respond = v.respond;
  let release;
  v.respond = async p => {
    if (p.action === 'answer') await new Promise(resolve => { release = resolve; });
    return respond(p);
  };
  v.type('架空入力'); await v.submit();
  assert.match(v.select('.dsg-battle').className, /dsg-attacking/);
  assert.equal(v.select('.dsg-room'), room);
  release(); await v.advance(0);
  assert.match(v.select('.dsg-battle').className, /dsg-impact/);
  assert.equal(v.select('.dsg-room'), room);
  assert.equal(v.select('.dsg-character'), guardian);
  assert.match(guardian.className, /dsg-art-loaded/);
  await v.press('次の間へ');
  assert.equal(v.select('.dsg-room'), nextRoom);
  assert.equal(v.select('.dsg-character'), nextGuardian);
  assert(v.images.every(img => img.alt === '' && img.attributes['aria-hidden'] === 'true'
    && img.width > 0 && img.height > 0 && img.decoding === 'async'));
  for (const img of v.images) {
    const [file, query] = img.src.split('?');
    assert.match(file, /^\.\/features\/daily-study\/art\/[a-z-]+\.webp$/);
    assert.equal(query, `v=${build}`);
    assert(fs.existsSync(path.join(__dirname, '..', file)));
  }
  assert.doesNotMatch(read('sw.js'), /daily-study\/art\//);
});

test('failed and late paintings do not block a quest, or preload from a departed Home', async () => {
  const v = screen(); grade(v);
  v.signIn('self_record'); await v.open();
  const tower = v.select('.dsg-tower-painting');
  tower.onerror?.();
  assert.doesNotMatch(tower.className, /dsg-art-loaded/);
  assert(!paintingNames(v.images).includes('alchemy-workshop'));
  await v.press('冒険に出る');
  const from = v.images.length;
  tower.onload();
  assert.equal(v.images.length, from);
  await v.press('スタート');
  for (const image of [v.select('.dsg-character'), v.select('.dsg-room')]) {
    image.onerror?.();
    assert.doesNotMatch(image.className, /dsg-art-loaded/);
  }
  assert.match(read('features/daily-study/game.css'), /\.dsg-art \{[^}]*opacity: 0/);
  assert.match(v.text(), /あと 30 秒/);
  v.type('架空入力'); await v.submit();
  assert.equal(v.stage(), 'judgement');
  assert.match(v.text(), /撃破！/);
});

test('an unmapped subject uses the tower and rune in the quest, judgement and review', async () => {
  const v = screen();
  grade(v, [question(2, {subject: '地理'})]);
  v.signIn('self_record'); await v.open();
  assert.equal(v.select('.dsg-stage-icon').textContent, '地');
  v.select('.dsg-tower-painting').onload();
  assert.deepEqual(paintingNames(v.images), ['tower-night', 'tower-sides', 'climber']);
  await v.press('冒険に出る');
  assert.equal(v.select('.dsg-nameplate').textContent, '地理の守護者');
  assert.match(v.select('.dsg-room').src, /tower-night\.webp/);
  await v.press('スタート');
  assert(v.select('.dsg-character').className.includes('dsg-rune'));
  v.type('架空入力'); await v.submit();
  assert.equal(v.select('.dsg-nameplate').textContent, '地理の守護者');
  await v.press('結果へ'); await v.press('復習の間');
  assert(v.select('.dsg-character').className.includes('dsg-rune'));
  assert.match(v.select('.dsg-room').src, /tower-night\.webp/);
  assert.deepEqual(paintingNames(v.images), ['tower-night', 'tower-sides', 'climber']);
  assert.equal(v.images.filter(img => img.src.includes('/tower-sides.webp')).length, 1);
});

function webpSize(name) {
  const file = path.join(__dirname, '..', 'features/daily-study/art', `${name}.webp`);
  const header = Buffer.alloc(30);
  const fd = fs.openSync(file, 'r');
  try {
    assert.equal(fs.readSync(fd, header), header.length, name);
  } finally {
    fs.closeSync(fd);
  }
  assert.equal(header.toString('ascii', 0, 4), 'RIFF', name);
  assert.equal(header.toString('ascii', 8, 12), 'WEBP', name);
  const chunk = header.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return [header.readUIntLE(24, 3) + 1, header.readUIntLE(27, 3) + 1];
  assert.equal(chunk, 'VP8 ', name);
  assert.equal(header.readUIntLE(23, 3), 0x2a019d, name);
  return [header.readUInt16LE(26) & 0x3fff, header.readUInt16LE(28) & 0x3fff];
}

test('catalogue subjects use their configured guardian, room and stage icon', async () => {
  const expected = [
    ['化学', 'chemistry', 'フラスコスライム', '#a6ebd7', 'flask-slime', [887, 900], 'alchemy-workshop', .68],
    ['科学', 'science', 'ギアゴーレム', '#ffd194', 'gear-golem', [845, 900], 'gear-chamber', .62],
    ['公共', 'civics', '天秤のグリフォン', '#e6caff', 'scale-griffin', [895, 900], 'justice-hall', .625],
    ['論理・表現I', 'logic-expression', '言葉の番鳥 ロゴスオウル', '#8FB8FF', 'logos-owl', [753, 900], 'magic-library', .655],
    ['数学I', 'math1', '三角の番人 トライゴン', '#7FE0D0', 'trigon', [881, 900], 'star-observatory', .63],
    ['数学A', 'math-a', '賽の道化 ダイスジョーカー', '#FF9FC0', 'dice-joker', [790, 900], 'dice-hall', .655],
    ['言語文化', 'classics', '墨の妖狐 スミギツネ', '#E0B0FF', 'sumi-fox', [900, 864], 'moonlit-study', .645],
    ['現代の国語', 'japanese', '本の怪 ブックミミック', '#FFB98A', 'book-mimic', [879, 900], 'book-maze', .64],
    ['英語コミュニケーションI', 'english', '文の飛竜 レタードレイク', '#8AD8FF', 'letter-drake', [900, 821], 'harbor-tower', .61],
    ['英検', 'eiken', '語彙の獅子 レキシオン', '#F2C063', 'lexion-lion', [881, 900], 'eiken-trial-hall', .565],
    ['歴史総合', 'history', '時の騎士 クロノナイト', '#E8CC80', 'chrono-knight', [640, 900], 'clockwork-ruins', .65],
    ['保健', 'health', '薬草の鹿 ハーブディア', '#A8E08A', 'herb-deer', [748, 900], 'herbal-greenhouse', .63],
    ['情報I', 'informatics', '水晶の蜘蛛 バグスパイダー', '#9CC8FF', 'bug-spider', [900, 835], 'crystal-circuit-cave', .65],
  ];
  const artUrl = file => `./features/daily-study/art/${file}.webp?v=${build}`;
  assert.deepEqual(new Set(Object.keys(context.PALURUStudyGuardians)), new Set(expected.map(([subject]) => subject)));
  assert.equal(context.PALURUStudyGuardians.英検.short, '英検');
  for (const [subject, id, name, accent, figure, figureSize, room, floorY] of expected) {
    const entry = context.PALURUStudyGuardians[subject];
    const icon = `${figure}-icon`;
    assert.deepEqual([entry.id, entry.figure, entry.room, entry.floorY, entry.icon], [id, figure, room, floorY, icon], subject);
    assert.deepEqual([...entry.figureSize], figureSize, figure);
    assert.deepEqual(webpSize(figure), figureSize, figure);
    assert.deepEqual(webpSize(room), [941, 1672], room);
    assert.deepEqual(webpSize(icon), [112, 112], icon);

    const v = screen();
    grade(v, [question(1, {subject})]);
    v.signIn('self_record'); await v.open();
    assert.equal(v.stage(), 'home');
    assert.equal(v.select('.dsg-stage-icon').src, artUrl(icon));
    assert.equal(v.select('.dsg-stage-initial'), undefined);
    assert.deepEqual(paintingNames(v.images), ['tower-night', 'tower-sides', 'climber', icon]);
    await v.press('冒険に出る');
    assert.equal(v.stage(), 'ready');
    assert.equal(v.select('.dsg-nameplate').textContent, name);
    assert.equal(v.select('.dsg-fighter-space').style.values['--dsg-element'], accent);
    assert.equal(v.select('.dsg-fighter-space').style.values['--dsg-floor-y'], String(floorY));
    assert.equal(v.select('.dsg-character').src, artUrl(figure));
    assert.equal(v.select('.dsg-room').src, artUrl(room));
    assert.deepEqual(v.calls.map(p => p.action), ['today']);
  }
});

test('a catalogue entry with null artwork uses the initial, dark tower and rune', async () => {
  const subject = '試験科目';
  const name = '試験の守護者';
  const accent = '#8FB8FF';
  const v = screen({[subject]: {
    id: 'test-subject', name, short: '試験', accent, figure: null, figureSize: null, room: null, floorY: .76, icon: null,
  }});
  grade(v, [question(1, {subject, kind: 'number'})]);
  v.signIn('self_record'); await v.open();
  assert.equal(v.select('.dsg-stage-initial').textContent, subject[0]);
  await v.press('冒険に出る');
  assert.equal(v.select('.dsg-nameplate').textContent, name);
  assert.equal(v.select('.dsg-fighter-space').style.values['--dsg-element'], accent);
  assert.match(v.select('.dsg-character').className, /dsg-rune/);
  assert.match(v.select('.dsg-room').className, /dsg-neutral-room/);
  assert.match(v.select('.dsg-room').src, /tower-night\.webp/);
  assert.deepEqual(paintingNames(v.images), ['tower-night', 'tower-sides', 'climber']);
});

test('four and five stages use compact labels with the full room, subject and state announced', async () => {
  const subjects = ['化学', '科学', '公共', '論理・表現I', '数学I', '数学A', '言語文化', '現代の国語', '英語コミュニケーションI', '歴史総合', '保健', '情報I'];
  const labels = ['化学', '科学', '公共', '論表', '数I', '数A', '言文', '現国', '英コミュ', '歴史', '保健', '情報'];
  for (const [offset, batch] of [[0, subjects.slice(0, 4)], [4, subjects.slice(4, 8)], [8, [...subjects.slice(8), '長い名前の未知科目']]]) {
    const states = [{}, {result: result(true)}, {result: result(false)}, {reported: true}, {}];
    const v = screen();
    grade(v, batch.map((subject, index) => question(index + 1, {subject, ...states[index]})));
    v.signIn('self_record'); await v.open();
    const stages = v.select('.dsg-stages-compact').children;
    assert.deepEqual(stages.map(el => el.children[1].textContent), batch.map((subject, index) => labels[offset + index] || subject));
    assert.deepEqual(stages.map(el => el.children[2].textContent), ['挑戦', '撃破', '逃亡', '確認中', '挑戦'].slice(0, batch.length));
    assert.deepEqual(stages.map(el => el.attributes['aria-label']), batch.map((subject, i) =>
      `${i + 1}の間・${subject}・${['挑戦できる', '撃破', '逃げられた', '指摘済み', '挑戦できる'][i]}`));
    if (batch.length === 5) assert.match(stages.at(-1).children[1].className, /dsg-stage-unlisted/);
  }
});

test('the climber anchors its boots to the tower at zero, half and all floors', async () => {
  for (const [now, x, y] of [[0, .735, .76], [10, .665, .485], [20, .60, .21]]) {
    const v = screen();
    grade(v, sampleQuestions(), badges({badges: [badge('unit', 20, now)]}));
    v.signIn('self_record'); await v.open();
    const position = v.select('.dsg-climber').style.values;
    assert(Math.abs(parseFloat(position['--dsg-climber-x']) / 100 - x) < 1e-9);
    assert(Math.abs(parseFloat(position['--dsg-climber-y']) / 100 - y) < 1e-9);
    assert(v.select('.dsg-tower-frame').children.includes(v.select('.dsg-climber')));
  }
});

test('reminder can close three ways, survives image and acknowledgement failures, and opens once per day', async () => {
  for (const close of ['あとで', '×', 'Escape']) {
    const v = screen();
    let day = '2026-12-31';
    v.respond = async p => {
      if (p.action === 'nudge_seen') throw new TypeError('network');
      return {...today(), day, nudge: 1, extra: 'allowed'};
    };
    v.signIn('self_record'); await v.open();
    assert.equal(v.stage(), 'nudge');
    assert.match(v.text(), /今日はまだやで！\|ほな、いこか！/);
    assert.match(v.text(), /きのうのクエストは、また今度出るから大丈夫。/);
    assert.doesNotMatch(v.text(), /あいた日のクエスト/);
    assert.deepEqual(paintingNames(v.find('img')), ['okan-impact', 'okan']);
    assert.deepEqual(paintingNames(v.images), ['tower-night', 'okan-impact', 'okan']);
    assert.deepEqual({...v.calls.at(-1)}, {action: 'nudge_seen', day});
    for (const image of v.find('img')) image.onerror?.();
    assert.doesNotMatch(v.text(), /通信|エラー/);
    if (close === 'Escape') v.key(close);
    else await v.press(close);
    assert.equal(v.stage(), 'home');
    await v.press('×'); await v.open();
    assert.equal(v.stage(), 'home');
    assert.equal(v.calls.filter(p => p.action === 'nudge_seen').length, 1);
    await v.press('×');
    day = '2027-01-01'; await v.open();
    assert.equal(v.stage(), 'nudge');
    assert.deepEqual({...v.calls.at(-1)}, {action: 'nudge_seen', day});
  }
});

test('an answer wins while the reminder acknowledgement is pending', async () => {
  const v = screen();
  const questions = [question(1, {reported: true}), question(2, {subject: '科学', kind: 'number'})];
  let acknowledge;
  v.respond = async p => {
    if (p.action === 'nudge_seen') return new Promise(resolve => { acknowledge = resolve; });
    if (p.action === 'answer') return today([questions[0], {...questions[1], result: result(true)}]);
    return {...today(questions), nudge: 1};
  };
  v.signIn('self_record'); await v.open(); await v.advance(0);
  assert(acknowledge);
  await v.press('いくで！');
  assert.equal(v.stage(), 'ready');
  await v.press('スタート');
  assert.equal(v.heading(), '第2の間 / 2');
  v.type('1'); await v.submit();
  assert.equal(v.stage(), 'judgement');
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'nudge_seen', 'answer']);
  acknowledge({...today(questions), nudge: 1}); await v.advance(0);
  assert.equal(v.stage(), 'judgement');
  await v.press('結果へ');
  assert.match(v.text(), /1\/2 正解.*あと一歩！/);
});

test('the comic uses whole positive missed-day counts and selects the stern pose from day 3', async () => {
  for (const [nudge, prefix, action] of [
    [1, '今日はまだやで！', 'ほな、いこか！'], [2, '2日もあいてるで！', 'ほな、いこか！'],
    [3, 'もう3日やで！！', '1問だけでもやり！'], [8, 'もう8日やで！！', '1問だけでもやり！'],
  ]) {
    const v = screen();
    v.respond = async () => ({...today(), nudge});
    v.signIn('self_record'); await v.open();
    assert.equal(v.stage(), 'nudge');
    const okan = v.select('.dsg-okan');
    assert.deepEqual([okan.tag, okan.width, okan.height], ['img', 820, 900]);
    assert.deepEqual(v.find('h2')[0].children.map(el => [el.tag, el.textContent]), [['span', prefix], ['br', ''], ['span', action]]);
    assert.equal(v.select('.dsg-balloon').children[1]?.textContent,
      nudge === 1 ? 'きのうのクエストは、また今度出るから大丈夫。' : 'あいた日のクエストは、また今度出るから大丈夫。');
    assert.equal(Boolean(v.select('.dsg-comic-stern')), nudge >= 3);
  }
  for (const extra of [{}, {nudge: 0}, {nudge: true}, {nudge: -1}, {nudge: '2'}, {nudge: 2.5}, {nudge: null}]) {
    const v = screen();
    v.respond = async () => ({...today(), ...extra});
    v.signIn('self_record'); await v.open();
    assert.equal(v.stage(), 'home');
    assert.deepEqual(v.calls.map(p => p.action), ['today']);
    assert(!paintingNames(v.images).includes('okan'));
  }
});

test('Palulu loads only in the badge room, follows badge priority, and keeps speaking without her image', async () => {
  const greeting = 'いらっしゃい。ひと休みしていってね。';
  const offer = '集めた紋章、交換する？';
  const earned = 'おつかれさま。よう頑張ったね';
  const mine = badge('unit', 7, 7, '2026-12-30');
  for (const [record, line] of [
    [badges({requests: asked('open')}), '申請、届いてるよ。のんびり待っててね。'],
    [badges(), earned],
    [badges({badges: [mine]}), offer],
    [badges({ready: 0, badges: [mine]}), 'ここまで集めたんやね。ゆっくり見ていってね。'],
    [badges({ready: 0, badges: [badge('unit', 7, 1)]}), greeting],
    [null, greeting],
  ]) {
    const v = screen();
    grade(v, sampleQuestions(), record);
    v.signIn('self_record'); await v.open();
    assert(!paintingNames(v.images).includes('palulu'));
    await v.press('紋章');
    const image = v.select('.dsg-palulu-figure'), balloon = v.select('.dsg-palulu-balloon');
    assert.equal(image.src, `./features/daily-study/art/palulu.webp?v=${build}`);
    assert.deepEqual([image.width, image.height], [391, 560]);
    assert.deepEqual(v.select('.dsg-palulu-guide').children, [image, balloon]);
    assert.equal(balloon.textContent, line);
    image.failImage();
    assert.doesNotMatch(image.className, /dsg-art-loaded/);
    assert.equal(balloon.textContent, line);
    if (line === earned) {
      await v.press('換金する');
      assert.equal(balloon.textContent, offer);
      assert.match(v.text(), /2枚を200円に換金します/);
      await v.press('やめる');
      assert.equal(balloon.textContent, earned);
    }
    assert.deepEqual(v.calls.map(p => p.action), ['today']);
  }

  const trial = screen();
  trial.respond = async p => p.action === 'status' ? {days: [], badges: badges()} : {...today(), trial: true, badges: null};
  trial.signIn('admin'); await trial.open(); await trial.press('本人の画面を試す', true);
  await trial.press('紋章');
  assert.equal(trial.select('.dsg-palulu-balloon').textContent, greeting);
  assert.deepEqual(trial.calls.map(p => p.action), ['status', 'today']);
});

test('administrator starts at the 14-day record, settles requests and opens an isolated trial', async () => {
  const v = screen();
  const status = state => ({released: false, bank_total: 9, days: [{day: '2026-12-31', opened_at: null, results: []}], badges: badges({requests: asked(state)})});
  v.signIn('admin');
  v.respond = async p => p.action === 'today' ? {...today(), trial: true, nudge: 3, badges: badges()} : status(p.action === 'settle' ? 'paid' : 'open');
  await v.open();
  assert.deepEqual(v.calls.map(p => p.action), ['status']);
  assert.equal(v.stage(), null); assert(!v.adminHidden());
  assert.match(v.adminText(), /換金の申請：2枚・200円.*本人の記録（14日分）.*公開前.*未開封/);
  assert.doesNotMatch(v.adminText(), /問い|英検|試し解き/);
  await v.press('渡した', true);
  assert.deepEqual({...v.calls.at(-1)}, {action: 'settle', number: 1, result: 'paid'});
  assert.match(v.adminText(), /受け渡しずみ/); assert.doesNotMatch(v.adminText(), /渡した/);
  const respond = v.respond;
  v.respond = async p => { if (p.action === 'status') throw new TypeError('network'); return respond(p); };
  await v.open(); assert.match(v.status(), /通信できませんでした.*の内容です/);
  await v.press('本人の画面を試す', true);
  assert.equal(v.stage(), 'home'); assert.match(v.text(), /試し解き/);
  assert(!v.calls.some(p => p.action === 'nudge_seen'));
  assert(!v.images.some(image => image.src.includes('/okan')));
  await v.press('紋章'); assert.doesNotMatch(v.text(), /換金する|架空・単元|枚 =/);
  assert.equal(v.select('.dsg-palulu-balloon').textContent, 'おつかれさま。よう頑張ったね');
  v.lock(); assert.equal(v.adminText(), ''); assert(v.adminHidden());
});

const eveningAt = '2026-12-31T20:00:00+09:00';
const closesAt = '2027-01-01T07:00:00+09:00';
const beforeEvening = '2026-12-31T19:59:59+09:00';
const planQuestions = () => ['英検', '英検', '化学', '英検', '科学', '公共'].map((subject, i) =>
  question(i + 1, {subject, kind: 'number', unit: `単元${i + 1}`, prompt: `問題${i + 1}`}));
function plan(evening = false, questions = planQuestions(), extra = {}) {
  return {...sessionPlan(questions.filter(q => q.slot < 4), evening ? questions.filter(q => q.slot >= 4) : null), ...extra};
}
function sessionPlan(morning, evening, plannedEvening = 4) {
  return {...today([...morning, ...(evening || [])]), schedule: {
    sessions: [
      {id: 'am', at: '2026-12-31T07:00:00+09:00', released: true, slots: morning.map(q => q.slot), count: morning.length},
      {id: 'pm', at: eveningAt, released: Boolean(evening), slots: evening?.map(q => q.slot) ?? [], count: evening?.length ?? plannedEvening},
    ],
    next_at: evening ? closesAt : eveningAt, next: evening ? 'day' : 'session', closes_at: closesAt,
  }};
}
const hp = v => Number(v.select('.dsg-hp').attributes['aria-valuenow']);
const cardLabels = v => v.select('.dsg-stages').children.map(node => node.attributes['aria-label']);

test('schedule accepts 0–9 rounds per session and validates slot membership, shape and timing', () => {
  assert.equal(api.validate(plan()).questions.length, 3);
  assert.equal(api.validate(plan(true)).questions.length, 6);
  const morning = [question(7)];
  const evening = ['英検', '化学', '科学'].flatMap((subject, i) => [1, 2, 3].map(round => question(10 + 4 * i + round, {subject})));
  const reversed = sessionPlan(morning, [...evening].reverse());
  reversed.schedule.sessions.reverse();
  assert.equal(api.validate(reversed).questions.length, 10);
  assert.equal(api.validate(sessionPlan(evening, null, 9)).questions.length, 9);
  for (const data of [sessionPlan([], evening), sessionPlan(morning, []), sessionPlan([], [], 0), sessionPlan(morning, null, 0)]) {
    assert.equal(api.validate(data), data);
  }
  for (const change of [
    d => { d.schedule = null; },
    d => { d.schedule.sessions.pop(); },
    d => { d.schedule.sessions[1].id = 'am'; },
    d => { d.schedule.sessions[1].id = 'night'; },
    d => { d.schedule.sessions[1].released = 'false'; },
    d => { d.schedule.sessions[1].slots = [4, 5, 6]; },
    d => { d.schedule.sessions[0].slots = [1, 1, 3]; },
    d => { d.schedule.sessions[0].slots = [1, 2, 4]; },
    d => { d.schedule.sessions[0].slots.pop(); },
    d => { d.schedule.sessions[0].count++; },
    d => { d.schedule.sessions[1].count = -1; },
    d => { d.schedule.sessions[1].count = 10; },
    d => { d.schedule.sessions[1].count = 1.5; },
    d => { d.questions[1].slot = 1; },
    d => { d.questions.push(question(4)); },
    d => { d.questions.pop(); },
    d => { d.schedule.next = 'day'; },
    d => { d.schedule.next_at = '2026-12-31T20:00:00'; },
    d => { d.schedule.next_at = '2026-12-31T20:01:00+09:00'; },
    d => { d.schedule.closes_at = '2027-02-30T07:00:00+09:00'; },
    d => { d.schedule.sessions[0].at = '2026-12-31T24:00:00+09:00'; },
  ]) {
    const data = plan(); change(data);
    assert.throws(() => api.validate(data), {code: 'DAILY_STUDY_INVALID_RESPONSE'});
  }
  const premature = plan(true);
  premature.schedule.next_at = eveningAt;
  for (const bad of [premature, sessionPlan(morning, [question(6)]),
    sessionPlan(morning, [question(7)]), sessionPlan([question(0)], null), sessionPlan([question(1.5)], null),
    sessionPlan(evening.slice(0, 4).map(q => ({...q, subject: '英検'})), null),
    sessionPlan(evening.slice(0, 4).map((q, i) => ({...q, subject: `科目${i}`})), null)]) {
    assert.throws(() => api.validate(bad), {code: 'DAILY_STUDY_INVALID_RESPONSE'});
  }
});

test('groups by subject in slot order, including legacy data, and resumes with saved hits and open rounds', async () => {
  const legacy = screen();
  grade(legacy, [question(2, {subject: '化学'}), question(3, {subject: '架空'}), question(1)]);
  legacy.signIn('self_record'); await legacy.open();
  assert.deepEqual(cardLabels(legacy), ['架空の間 0/2 挑戦できる', '化学の間 0/1 挑戦できる']);
  assert.match(legacy.text(), /英検（ChatGPT）/);

  const v = screen(undefined, beforeEvening), questions = planQuestions().reverse();
  v.respond = async p => {
    if (p.action === 'answer') questions.find(q => q.slot === p.slot).result = result(true);
    return plan(false, questions);
  };
  await begin(v);
  assert.equal(v.heading(), '英検の間 1/2');
  assert.match(v.text(), /今日 0\/7/);
  v.type('1'); await v.submit();
  assert.match(v.text(), /ヒット！.*正しい答え.*解説/);
  assert.equal(hp(v), 50);
  await v.press('次のラウンドへ');
  assert.equal(v.heading(), '英検の間 2/2');
  await v.press('×'); await v.open();
  assert.deepEqual(cardLabels(v), ['英検の間 1/2 途中', '化学の間 0/1 挑戦できる']);
  assert.match(v.text(), /今日 1\/7.*朝のクエスト 1\/3.*夜は 20:00 に4問/);
  assert.doesNotMatch(v.text(), /英検（ChatGPT）/);
  await v.press('英検の間 1/2 途中');
  assert.equal(v.heading(), '英検の間 2/2');
  assert.equal(hp(v), 50);
  await v.press('もどる'); await v.press('化学の間 0/1 挑戦できる');
  assert.equal(v.heading(), '化学の間');
});

test('each correct round drains one third, a report closes without a hit, and verdicts cover 0–3 hits', async () => {
  for (const score of [0, 1, 2, 3]) {
    const v = screen(), morning = [question(1, {subject: '英検', result: result(true)})];
    const evening = [4, 5, 6, 8].map(slot => question(slot, {subject: slot === 8 ? '化学' : '英検', kind: 'number'}));
    evening[0].result = result(score > 1);
    evening[1].result = score === 0 ? null : result(score > 2);
    evening[1].reported = score === 0;
    v.respond = async p => {
      if (p.action === 'answer') evening[2].result = result(score > 0);
      return sessionPlan(morning, evening);
    };
    await begin(v);
    const before = Math.max(0, score - 1);
    assert.equal(v.heading(), '英検の間 3/3');
    assert.equal(hp(v), Math.round((3 - before) / 3 * 100));
    v.type('選んだ答え'); await v.submit();
    assert.equal(v.heading(), score ? 'ヒット！' : 'かわされた…');
    assert.equal(hp(v), Math.round((3 - score) / 3 * 100));
    assert.equal(v.select('.dsg-battle').className.includes('dsg-impact'), score > 0);
    await v.press('対戦の結果へ');
    assert.equal(v.heading(), score === 3 ? '撃破！' : score ? 'あと一歩！' : '逃げられた…');
    assert.equal(hp(v), Math.round((3 - score) / 3 * 100));
    assert.match(v.text(), new RegExp(`${score}/3 ヒット`));
    assert(v.select('.dsg-guardian').className.includes(score === 3 ? 'dsg-pose-defeated' : 'dsg-pose-escaping'));
    await v.press('次の間へ'); assert.equal(v.heading(), '化学の間');
  }
});

test('evening refresh replaces the planned total and starts a separate room; midnight updates the next-time line', async () => {
  const v = screen(undefined, beforeEvening), questions = planQuestions();
  for (const q of questions.slice(0, 3)) q.result = result(true);
  v.respond = async () => plan(false, questions);
  v.signIn('self_record'); await v.open();
  assert.equal(v.select('.dsg-stages').style.values['--dsg-stage-columns'], '2');
  assert.match(v.text(), /今日の正解\|3\/7.*朝の冒険はクリア！.*次のクエストは 20:00/);
  await v.press('結果を見る');
  assert.match(v.text(), /3\/7 正解.*夜は 20:00 に4問.*朝\|英検.*単元1.*単元2.*化学/);
  assert.doesNotMatch(v.text(), /未回答|残り|科学/);
  await v.press('塔にもどる');
  v.respond = async () => plan(true, questions);
  await v.advance(1000);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
  assert.equal(v.stage(), 'home');
  assert.deepEqual(cardLabels(v), ['英検の間 0/1 挑戦できる', '科学の間 0/1 挑戦できる', '公共の間 0/1 挑戦できる']);
  assert.match(v.text(), /今日の正解\|3\/6.*今日 3\/6.*夜のクエスト 0\/3/);
  assert.doesNotMatch(v.text(), /朝の残り/);
  assert.equal(v.select('.dsg-stages').style.values['--dsg-stage-columns'], '3');
  assert(v.find('button').find(node => node.textContent === '紋章').className.includes('dsg-full-row'));
  await v.press('英検の間 0/1 挑戦できる');
  assert.equal(v.heading(), '英検の間');
  assert.equal(hp(v), 100);
  assert.match(v.text(), /問題4/);
  await v.press('×');
  for (const q of questions) q.result = result(true);
  await v.open();
  assert.match(v.text(), /今日の正解\|6\/6.*今日の冒険はクリア！.*次のクエストは 明日 7:00/);
  await v.advance(4 * 3600000);
  assert.match(v.text(), /次のクエストは 7:00/);
  assert.doesNotMatch(v.text(), /明日 7:00/);
});

test('scheduled Home shows only its session in one row of equal cards', async () => {
  const subjects = ['英検', '化学', '科学'];
  for (let count = 1; count <= subjects.length; count++) {
    const v = screen();
    const morning = [question(2, {subject: '公共'})];
    const evening = subjects.slice(0, count).flatMap((subject, i) => [1, 2, 3].map(round => question(10 + 3 * i + round, {subject})));
    v.respond = async () => sessionPlan(morning, evening);
    v.signIn('self_record'); await v.open();
    const grid = v.select('.dsg-stages');
    assert.equal(grid.children.length, count);
    assert.equal(grid.style.values['--dsg-stage-columns'], String(count));
    assert.equal(grid.className.includes('dsg-stages-compact'), false);
    assert.deepEqual(cardLabels(v), subjects.slice(0, count).map(subject => `${subject}の間 0/3 挑戦できる`));
    await v.press('朝の残り 1問');
    assert.deepEqual(cardLabels(v), ['公共の間 0/1 挑戦できる']);
    await v.press('夜のクエストへ');
    assert.equal(v.select('.dsg-stages').children.length, count);
  }
});

test('the evening display and alarm use the supplied instant in JST', async () => {
  const v = screen(undefined, beforeEvening), morning = sessionPlan(planQuestions().slice(0, 3), null, 1);
  morning.schedule.sessions[1].at = morning.schedule.next_at = '2026-12-31T11:02:00Z';
  v.respond = async () => morning;
  v.signIn('self_record'); await v.open();
  assert.match(v.text(), /今日 0\/4.*夜は 20:02 に1問/);
  await v.advance(1000); assert.equal(v.calls.length, 1);
  v.respond = async () => {
    const evening = plan(true);
    evening.schedule.sessions[1].at = morning.schedule.next_at;
    return evening;
  };
  await v.advance(120000); assert.equal(v.calls.length, 2);
  assert.match(v.text(), /今日 0\/6.*夜のクエスト 0\/3.*朝の残り 3問/);
});

test('session reload waits while hidden, confirming, playing, saving and reading a judgement', async () => {
  const hidden = screen(undefined, beforeEvening);
  hidden.respond = async () => plan();
  hidden.signIn('self_record'); await hidden.open();
  hidden.hidden(true);
  hidden.respond = async () => plan(true);
  await hidden.advance(1000); assert.equal(hidden.calls.length, 1);
  hidden.hidden(false); await hidden.advance(0); assert.equal(hidden.calls.length, 2);
  assert.match(hidden.text(), /夜のクエスト 0\/3.*朝の残り 3問/);

  for (const at of ['quest', 'confirmation', 'save', 'judgement']) {
    const v = screen(undefined, beforeEvening), questions = planQuestions();
    v.respond = async () => plan();
    await begin(v);
    let save;
    v.respond = p => p.action === 'answer'
      ? new Promise(resolve => { save = () => { questions[0].result = result(true); resolve(plan(true, questions)); }; })
      : Promise.resolve(plan(true, questions));
    if (at === 'confirmation') await v.press('この問題おかしい');
    if (at === 'save' || at === 'judgement') {
      v.type('1'); await v.submit();
      if (at === 'judgement') { save(); await v.advance(0); }
    }
    await v.advance(1000);
    assert.equal(v.calls.filter(p => p.action === 'today').length, 1, at);
    if (at === 'confirmation') await v.press('やめる');
    if (at === 'save') { save(); await v.advance(0); }
    if (at === 'quest' || at === 'confirmation') { v.type('1'); await v.submit(); save(); await v.advance(0); }
    assert.equal(v.calls.find(p => p.action === 'answer').slot, 1);
    assert.equal(v.stage(), 'judgement');
    assert.equal(hp(v), 50);
    assert.match(v.text(), /次のラウンドへ/);
    v.hidden(true); v.hidden(false); await v.advance(0);
    assert.equal(v.calls.filter(p => p.action === 'today').length, 2);
    assert.equal(v.stage(), 'judgement');
    await v.press('次のラウンドへ');
    assert.match(v.text(), /今日 1\/6/);
    await v.press('もどる');
    assert.equal(v.calls.filter(p => p.action === 'today').length, 2);
    assert.match(v.text(), /夜のクエスト 0\/3.*朝の残り 2問/);
    assert.equal(cardLabels(v)[0], '英検の間 0/1 挑戦できる');
    await v.press('朝の残り 2問');
    assert.equal(cardLabels(v)[0], '英検の間 1/2 途中');
  }
});

test('a transport error during session backoff stays on Home and allows manual retry', async () => {
  const v = screen(undefined, beforeEvening);
  v.respond = async () => plan();
  v.signIn('self_record'); await v.open();
  const home = v.select('.dsg-shell');
  await v.advance(1000);
  assert.equal(v.calls.length, 2);
  assert.doesNotMatch(v.text(), /再読み込み/);
  v.respond = async () => { throw new TypeError('network'); };
  await v.advance(5000);
  assert.equal(v.select('.dsg-shell'), home);
  assert.match(v.text(), /通信できませんでした/);
  assert.equal(v.calls.length, 3);
  await v.advance(60000);
  assert.equal(v.calls.length, 3);
  assert.match(v.text(), /再読み込み/);
  v.respond = async () => plan(true);
  await v.press('再読み込み');
  assert.equal(v.calls.length, 4);
  assert.match(v.text(), /夜のクエスト 0\/3.*朝の残り 3問/);
});

function nextDay() {
  const next = plan(); next.day = '2027-01-01';
  next.schedule.sessions[0].at = closesAt;
  next.schedule.sessions[1].at = next.schedule.next_at = '2027-01-01T20:00:00+09:00';
  next.schedule.closes_at = '2027-01-02T07:00:00+09:00';
  return next;
}

const completedQuests = questions => questions.map(q => ({...q, result: result(true)}));
const atJst = (day, time) => `${day}T${time}+09:00`;
const announce = (data, next_at = data.schedule?.next_at ?? closesAt) => ({...data, next_at});

test('Home uses initials for unregistered subjects in completed morning, open evening and legacy days', async () => {
  const cases = [
    [plan(false, completedQuests(planQuestions())), beforeEvening, /朝のクエスト 3\/3/],
    [plan(true), eveningAt, /夜のクエスト 0\/3/],
    [today(sampleQuestions()), eveningAt, /1の間・未登録化学/],
  ];
  for (const [data, time, expected] of cases) {
    const v = screen(null, time);
    v.respond = async () => ({...data, questions: data.questions.map(q => ({...q, subject: `未登録${q.subject}`}))});
    v.signIn('self_record'); await v.open();
    assert.equal(v.stage(), 'home');
    assert.match(v.text(), expected);
    assert(v.select('.dsg-stage-initial'));
    assert(v.images.every(image => !image.src.includes('-icon.webp')));
  }
});

test('unregistered subjects use fallback art in battle, judgement and review', async () => {
  const v = screen();
  grade(v, [question(2, {subject: '未登録科目', kind: 'number'})]);
  await begin(v);
  assert.equal(v.stage(), 'quest');
  assert.equal(v.select('.dsg-nameplate').textContent, '未登録科目の守護者');
  for (const stage of ['quest', 'judgement', 'review']) {
    if (stage === 'judgement') {
      v.type('1'); await v.submit();
    } else if (stage === 'review') {
      await v.press('結果へ');
      assert.equal(v.stage(), 'result');
      await v.press('復習の間');
    }
    assert.equal(v.stage(), stage);
    assert.match(v.select('.dsg-character').className, /dsg-rune/);
    assert.match(v.select('.dsg-room').className, /dsg-neutral-room/);
  }
  await v.press('答えを見る');
  assert.match(v.text(), /正しい答え/);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'answer']);
});

test('page.js and game.js alone show the real stage icons, battle figures and rooms', async () => {
  const subjects = [
    ['英検', 'lexion-lion', 'eiken-trial-hall'],
    ['化学', 'flask-slime', 'alchemy-workshop'],
    ['科学', 'gear-golem', 'gear-chamber'],
    ['公共', 'scale-griffin', 'justice-hall'],
  ];
  const artUrl = file => `./features/daily-study/art/${file}.webp?v=${build}`;
  for (const [subject, figure, room] of subjects) {
    const v = screen(undefined, undefined, {loadDiagnostics: false});
    grade(v, [question(1, {subject, kind: 'number'})]);
    v.signIn('self_record'); await v.open();
    assert.equal(v.select('.dsg-stage-icon').src, artUrl(`${figure}-icon`), subject);
    assert.equal(v.select('.dsg-stage-initial'), undefined, subject);
    await v.press('冒険に出る');
    assert.equal(v.stage(), 'quest', subject);
    assert.equal(v.select('.dsg-character').src, artUrl(figure), subject);
    assert.equal(v.select('.dsg-room').src, artUrl(room), subject);
  }
});

for (const scheduled of [false, true]) {
  test(`${scheduled ? 'scheduled evening' : 'legacy'} completion follows next_at over midnight and opens the next morning`, async () => {
    const v = screen(undefined, atJst('2026-12-31', '23:59:59'));
    const questions = completedQuests(scheduled ? planQuestions() : sampleQuestions());
    const old = announce(scheduled ? plan(true, questions) : today(questions));
    const next = announce(nextDay());
    v.respond = async () => v.now() < Date.parse(closesAt) ? old : next;
    v.signIn('self_record'); await v.open();
    assert.equal(v.select('.dsg-next-quest').textContent, '次のクエストは 明日 7:00');
    for (const time of ['00:00:00', '03:27:00', '06:59:59']) {
      await v.advance(Date.parse(atJst('2027-01-01', time)) - v.now());
      assert.equal(v.select('.dsg-next-quest').textContent, '次のクエストは 7:00', time);
      assert.equal(v.calls.length, 1, time);
    }
    await v.advance(1000);
    assert.match(v.text(), /朝のクエスト/);
    assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
    await v.advance(5000);
    assert.equal(v.calls.length, 2);
  });
}

test('scheduled morning completion opens the evening exactly at 20:00', async () => {
  const v = screen(undefined, atJst('2026-12-31', '07:00:05'));
  const questions = [...completedQuests(planQuestions().slice(0, 3)), ...planQuestions().slice(3)];
  v.respond = async () => announce(plan(v.now() >= Date.parse(eveningAt), questions));
  v.signIn('self_record'); await v.open();
  assert.match(v.text(), /朝の冒険はクリア！.*次のクエストは 20:00/);
  await v.advance(Date.parse(beforeEvening) - v.now());
  assert.equal(v.calls.length, 1);
  await v.advance(1000);
  assert.match(v.text(), /夜のクエスト 0\/3/);
  await v.advance(5000);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
});

test('legacy next_at uses the advertised minute, and invalid or absent values keep compatibility', async () => {
  for (const value of [undefined, '2027-02-30T07:00:00+09:00', '2027-01-01T07:00:00', 1798754400000, '2026-12-31T22:03:00Z']) {
    const v = screen(undefined, atJst('2027-01-01', '03:27:00'));
    const old = today(completedQuests(sampleQuestions()));
    if (value !== undefined) old.next_at = value;
    v.respond = async () => value === '2026-12-31T22:03:00Z' && v.now() >= Date.parse(value) ? announce(nextDay()) : structuredClone(old);
    v.signIn('self_record'); await v.open();
    const valid = value === '2026-12-31T22:03:00Z';
    assert.equal(v.select('.dsg-next-quest').textContent, `次のクエストは ${valid ? '7:03' : '20:00'}`);
    await v.advance(Date.parse(closesAt) - v.now());
    assert.equal(v.calls.length, valid ? 1 : 2);
    await v.advance(3 * 60000);
    assert.equal(v.calls.length, 2);
    assert.equal(v.stage(), 'home');
  }
});

test('30 seconds ahead blocks legacy play and backs off 5, 15 and 60 seconds without a reload loop', async () => {
  const v = screen(undefined, atJst('2027-01-01', '06:59:59'));
  const old = announce(today(sampleQuestions()));
  v.respond = async () => v.now() - 30000 >= Date.parse(closesAt) ? announce(nextDay()) : old;
  v.signIn('self_record'); await v.open();
  const home = v.select('.dsg-shell');
  await v.advance(1000);
  await v.press('冒険に出る');
  for (const [index, delay] of [5000, 15000, 60000].entries()) {
    assert.equal(v.select('.dsg-shell'), home);
    await v.advance(delay - 1);
    assert.equal(v.calls.length, index + 2);
    await v.advance(1);
    assert.equal(v.calls.length, index + 3);
  }
  assert.match(v.text(), /朝のクエスト/);
  await v.advance(60000);
  assert.deepEqual(v.calls.map(p => p.action), Array(5).fill('today'));
});

for (const skew of [0, 30000]) {
  test(`a hidden legacy quest recovers after server release on resume (${skew / 1000}s behind)`, async () => {
    const v = screen(undefined, atJst('2027-01-01', skew ? '06:59:25' : '06:59:55'));
    v.respond = async () => v.now() + skew >= Date.parse(closesAt) ? announce(nextDay()) : announce(today(sampleQuestions()));
    await begin(v);
    v.type('前の日の下書き');
    v.hidden(true);
    await v.advance(10000);
    assert.equal(v.calls.length, 1);
    assert.equal(v.stage(), 'quest');
    v.hidden(false);
    await v.advance(0);
    assert.match(v.text(), /朝のクエスト/);
    assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
    await v.advance(30000);
    assert.equal(v.calls.length, 2);
  });
}

test('an open preparing screen follows the announcement even with the device clock behind', async () => {
  const v = screen(undefined, atJst('2027-01-01', '06:59:29'));
  const old = announce({...today([]), status: 'preparing'});
  v.respond = async () => v.now() + 30000 >= Date.parse(closesAt) ? announce(nextDay()) : old;
  v.signIn('self_record'); await v.open();
  assert.equal(v.stage(), 'preparing');
  await v.advance(30000);
  assert.equal(v.calls.length, 1);
  await v.advance(1000);
  assert.match(v.text(), /朝のクエスト/);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
});

test('a failed announced day check keeps the legacy draft blocked and retries automatically', async () => {
  const v = screen(undefined, atJst('2027-01-01', '06:59:59'));
  v.respond = async () => {
    if (v.calls.length === 1) return announce(today(sampleQuestions()));
    if (v.calls.length < 4) throw Object.assign(new Error('offline'), {code: 'DAILY_STUDY_NETWORK'});
    return announce(nextDay());
  };
  await begin(v);
  v.type('保存していない下書き');
  const input = v.find('input')[0];
  await v.advance(1000);
  assert.match(v.text(), /N1.*再読み込み/);
  assert.equal(input.value, '保存していない下書き');
  assert.equal(v.find('input')[0], input);
  await v.submit();
  await v.advance(4999);
  assert.equal(v.calls.length, 2);
  await v.advance(1);
  await v.advance(14999);
  assert.equal(v.calls.length, 3);
  await v.advance(1);
  assert.match(v.text(), /朝のクエスト/);
  assert.deepEqual(v.calls.map(p => p.action), Array(4).fill('today'));
});

for (const action of ['answer', 'report', 'redeem']) {
  test(`legacy ${action} response updates next_at without repeating the write`, async () => {
    const v = screen(undefined, atJst('2027-01-01', '06:59:57'));
    const questions = [question(1)];
    const old = {...today(action === 'redeem' ? completedQuests(questions) : questions), badges: badges()};
    v.respond = async payload => {
      if (payload.action === 'today') return v.calls.length === 1 ? announce(old, '2027-01-01T20:00:00+09:00') : announce(nextDay());
      if (action === 'redeem') return announce({...old, badges: badges({ready: 0, requests: asked('open')})});
      return announce({...old, questions: action === 'answer' ? completedQuests(questions) : [{...questions[0], reported: true}]});
    };
    if (action === 'redeem') {
      v.signIn('self_record'); await v.open();
      await v.press('紋章'); await v.press('換金する'); await v.press('はい');
    } else {
      await begin(v);
      if (action === 'answer') { v.type('入力した答え'); await v.submit(); }
      else { await v.press('この問題おかしい'); await v.press('はい'); }
      assert.equal(v.stage(), 'judgement');
    }
    const displayed = v.text();
    await v.advance(3000);
    if (action !== 'redeem') {
      v.hidden(true); v.hidden(false);
      await v.advance(5000);
      assert.equal(v.text(), displayed);
      assert.deepEqual(v.calls.map(p => p.action), ['today', action]);
      await v.press('結果へ');
    }
    assert.match(v.text(), /朝のクエスト/);
    assert.deepEqual(v.calls.map(p => p.action), ['today', action, 'today']);
  });
}

for (const morning of [false, true]) {
  test(`skew at ${morning ? '07:00' : '20:00'} keeps Home and retries after 5s, 15s, then every 60s`, async () => {
    const v = screen(undefined, morning ? '2027-01-01T06:59:59+09:00' : beforeEvening);
    v.respond = async () => plan(morning);
    v.signIn('self_record'); await v.open();
    const home = v.select('.dsg-shell'), before = v.text();
    await v.advance(1000);
    assert.equal(v.calls.length, 2);
    assert.equal(v.select('.dsg-shell'), home);
    assert.equal(v.text(), before);

    for (const [index, delay] of [5000, 15000, 60000, 60000].entries()) {
      await v.advance(delay - 1);
      assert.equal(v.calls.length, index + 2);
      await v.advance(1);
      assert.equal(v.calls.length, index + 3);
      assert.equal(v.select('.dsg-shell'), home);
      assert.equal(v.text(), before);
    }

    v.respond = async () => morning ? nextDay() : plan(true);
    await v.advance(60000);
    assert.equal(v.calls.length, 7);
    assert.notEqual(v.select('.dsg-shell'), home);
    assert.match(v.text(), morning ? /新しい日のクエストに変わりました。7:00.*朝のクエスト/ : /夜のクエスト 0\/3.*朝の残り 3問/);
    assert.doesNotMatch(v.text(), /再読み込み/);
    await v.advance(60000);
    assert.equal(v.calls.length, 7);
  });
}

test('an overdue day check waits while hidden and keeps old play blocked during backoff', async () => {
  const v = screen(undefined, '2027-01-01T07:01:00+09:00');
  v.respond = async () => plan(true);
  v.signIn('self_record'); await v.open();
  await v.advance(0);
  assert.equal(v.calls.length, 2);
  assert.doesNotMatch(v.text(), /再読み込み/);
  await v.advance(1000);
  v.hidden(true);
  await v.advance(1000);
  v.hidden(false);
  await v.advance(2999);
  assert.equal(v.calls.length, 2);
  v.hidden(true);
  await v.advance(60000);
  assert.equal(v.calls.length, 2);
  v.hidden(false);
  await v.advance(0);
  assert.equal(v.calls.length, 3);

  await v.press('冒険に出る');
  assert.equal(v.stage(), 'home');
  await v.advance(14999);
  assert.equal(v.calls.length, 3);
  v.respond = async () => nextDay();
  await v.advance(1);
  assert.equal(v.calls.length, 4);
  assert.match(v.text(), /新しい日のクエストに変わりました。7:00/);
});

test('a failed day check preserves the draft and blocks sending until Today is retried', async () => {
  const v = screen(undefined, '2027-01-01T06:59:59+09:00');
  v.respond = async () => plan(true);
  await begin(v); v.type('維持する入力');
  v.respond = async () => { throw new TypeError('network'); };
  await v.advance(1000);
  assert.equal(v.stage(), 'quest'); assert.equal(v.find('input')[0].value, '維持する入力');
  v.respond = async p => {
    if (p.action === 'answer') throw Object.assign(new Error('changed'), {code: 'STUDY_DAY_CHANGED'});
    return nextDay();
  };
  await v.submit();
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
  await v.press('再読み込み');
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today', 'today']);
  assert.equal(v.stage(), 'home');
  assert.match(v.text(), /新しい日のクエストに変わりました。7:00/);
});

test('scheduled answer refusal takes the day reload path even when the device clock is behind', async () => {
  const v = screen(undefined, '2027-01-01T06:59:59+09:00');
  v.respond = p => {
    if (p.action === 'answer') throw Object.assign(new Error('changed'), {code: 'STUDY_DAY_CHANGED'});
    return v.calls.length === 1 ? plan(true) : nextDay();
  };
  await begin(v); v.type('旧日の入力'); await v.submit();
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'answer', 'today']);
  assert.equal(v.stage(), 'home');
  assert.match(v.text(), /新しい日のクエストに変わりました。7:00/);
  assert.doesNotMatch(v.text(), /20時を過ぎた/);
});

test('legacy 07:00 checks once, preserving the same-day quest, draft and remaining time until 20:00', async () => {
  const v = screen(undefined, '2027-01-01T06:59:58+09:00');
  grade(v);
  await begin(v);
  v.type('下書き');
  const input = v.find('input')[0];
  await v.advance(2000);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
  assert.equal(v.stage(), 'quest');
  assert.equal(v.find('input')[0], input);
  assert.equal(input.value, '下書き');
  assert.match(v.text(), /あと 28 秒/);
  await v.advance(1000);
  assert.match(v.text(), /あと 27 秒/);
  await v.press('もどる');
  await v.advance(13 * 3600000 - 1001);
  assert.equal(v.calls.length, 2);
  v.respond = async () => ({...today(), day: '2027-01-01'});
  await v.advance(1);
  assert.equal(v.calls.length, 3);
  assert.match(v.text(), /新しいクエストの時間になりました。/);
});

test('a failed legacy 07:00 check leaves Home unchanged and still refreshes at 20:00', async () => {
  const v = screen(undefined, '2027-01-01T06:59:59+09:00');
  v.signIn('self_record');
  await v.open();
  const home = v.text();
  v.respond = async () => { throw new TypeError('network'); };
  await v.advance(1000);
  assert.equal(v.calls.length, 2);
  assert.equal(v.stage(), 'home');
  assert.equal(v.text(), home);
  v.respond = async () => ({...today(), day: '2027-01-01'});
  await v.advance(13 * 3600000 - 1);
  assert.equal(v.calls.length, 2);
  await v.advance(1);
  assert.equal(v.calls.length, 3);
  assert.match(v.text(), /新しいクエストの時間になりました。/);
});

test('legacy 07:00 moves an open quest to the first scheduled day', async () => {
  const v = screen(undefined, '2027-01-01T06:59:59+09:00');
  grade(v);
  await begin(v);
  v.type('前の日の下書き');
  v.respond = async () => nextDay();
  await v.advance(1000);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
  assert.equal(v.stage(), 'home');
  assert.match(v.text(), /新しい日のクエストに変わりました。7:00/);
  await v.press('冒険に出る');
  assert.equal(v.find('input')[0].value, '');
});

test('a judgement shown before 07:00 stays until advancing to the new day', async () => {
  const v = screen(undefined, '2027-01-01T06:59:59+09:00');
  grade(v, [question(1)]);
  await begin(v);
  v.type('間に合った回答');
  await v.submit();
  assert.equal(v.stage(), 'judgement');
  const judgement = v.text();
  v.respond = async () => nextDay();
  await v.advance(1000);
  v.hidden(true); v.hidden(false);
  await v.advance(0);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'answer']);
  assert.equal(v.text(), judgement);
  await v.press('結果へ');
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'answer', 'today']);
  assert.equal(v.stage(), 'home');
  assert.match(v.text(), /新しい日のクエストに変わりました。7:00/);
});

for (const scheduled of [false, true]) {
  test(`an accepted answer arriving after ${scheduled ? '07:00' : '20:00'} shows its judgement until the next action`, async () => {
    const v = screen(undefined, scheduled ? '2027-01-01T06:59:59+09:00' : beforeEvening);
    const questions = scheduled ? planQuestions() : sampleQuestions();
    const current = () => scheduled ? plan(true, questions) : today(questions);
    let save;
    v.respond = p => p.action === 'answer' ? new Promise(resolve => {
      save = () => {
        questions.find(q => q.slot === p.slot).result = result(true);
        resolve({...current(), badges: badges({badges: [badge('unit', 7, 7, '2026-12-31')]})});
      };
    }) : v.calls.length === 1 ? current() : scheduled ? nextDay() : {...today(), day: '2027-01-01'};
    await begin(v);
    v.type('間に合った回答');
    await v.submit();
    await v.advance(1000);
    save();
    await v.advance(60000);
    assert.deepEqual(v.calls.map(p => p.action), ['today', 'answer']);
    assert.equal(v.stage(), 'judgement');
    assert.match(v.text(), /撃破！.*\+1階.*紋章を手に入れた！.*正しい答え/);
    assert.doesNotMatch(v.text(), /次の間へ|次のラウンドへ/);
    await v.press('次のクエストへ');
    assert.deepEqual(v.calls.map(p => p.action), ['today', 'answer', 'today']);
    assert.equal(v.stage(), 'home');
    assert.match(v.text(), scheduled ? /新しい日のクエストに変わりました/ : /新しいクエストの時間になりました。/);
  });
}

for (const backoff of [false, true]) {
  test(`resuming after both boundaries checks the new day before resuming a quest (evening backoff: ${backoff})`, async () => {
    const v = screen(undefined, beforeEvening);
    const questions = planQuestions();
    questions[0] = {...questions[0], kind: 'term'};
    v.respond = async () => plan(false, questions);
    v.signIn('self_record'); await v.open();
    if (backoff) await v.advance(1000);
    await v.press('冒険に出る');
    await v.press('スタート');
    v.type('前の日の答え');
    const before = v.calls.length;
    v.hidden(true);
    await v.advance(11 * 3600000 + 1000);
    let release;
    v.respond = p => {
      assert.equal(p.action, 'today');
      return new Promise(resolve => { release = () => resolve(nextDay()); });
    };
    v.hidden(false);
    await v.advance(0);
    assert.equal(v.stage(), 'quest');
    assert.equal(v.find('input')[0].disabled, true);
    await v.submit();
    await v.advance(40000);
    assert.equal(v.calls.length, before + 1);
    release();
    await v.advance(0);
    assert.equal(v.stage(), 'home');
    assert.match(v.text(), /新しい日のクエストに変わりました。7:00/);
  });
}

test('returning after evening release checks Today before resuming the same timed quest', async () => {
  const v = screen(undefined, beforeEvening), questions = planQuestions();
  questions[0] = {...questions[0], kind: 'term'};
  v.respond = async () => plan(false, questions);
  await begin(v);
  v.type('同じ日の答え');
  v.hidden(true);
  await v.advance(3000);
  let release;
  v.respond = () => new Promise(resolve => { release = () => resolve(plan(true, questions)); });
  v.hidden(false);
  await v.advance(40000);
  await v.submit();
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
  assert.equal(v.find('input')[0].disabled, true);
  release();
  await v.advance(0);
  assert.equal(v.find('input')[0].value, '同じ日の答え');
  assert.match(v.text(), /あと 30 秒/);
  await v.advance(1000);
  assert.match(v.text(), /あと 29 秒/);
  await v.press('もどる');
  assert.match(v.text(), /夜のクエスト 0\/3/);
  assert.equal(v.calls.length, 2);
});

test('a reminder kept open through evening release still starts its morning quest', async () => {
  const v = screen(undefined, beforeEvening);
  v.respond = async () => plan(false, planQuestions(), {nudge: 1});
  v.signIn('self_record'); await v.open();
  assert.equal(v.stage(), 'nudge');
  v.hidden(true);
  v.respond = async () => plan(true);
  await v.advance(1000);
  v.hidden(false);
  await v.advance(0);
  assert.equal(v.stage(), 'nudge');
  await v.press('いくで！');
  await v.press('スタート');
  assert.match(v.text(), /英検の間 1\/2.*問題1/);
});

test('a skewed day check keeps retrying from a quest and takes priority over deferred evening', async () => {
  const v = screen(undefined, beforeEvening);
  v.respond = async () => plan();
  await begin(v);
  v.type('前の日の答え');
  await v.advance(11 * 3600000 + 1000);
  assert.equal(v.stage(), 'quest');
  assert.equal(v.find('input')[0].value, '前の日の答え');
  await v.submit();
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
  v.respond = async () => nextDay();
  await v.advance(5000);
  assert.equal(v.stage(), 'home');
  assert.match(v.text(), /新しい日のクエストに変わりました/);
});

test('day closing replaces a deferred evening even on confirmation, result and badge screens', async () => {
  for (const view of ['confirmation', 'result', 'badges']) {
    const v = screen(undefined, beforeEvening), questions = planQuestions();
    if (view === 'result') for (const q of questions.slice(0, 3)) q.result = result(true);
    v.respond = async () => plan(false, questions);
    if (view === 'confirmation') {
      await begin(v);
      await v.press('この問題おかしい');
    } else {
      v.signIn('self_record'); await v.open();
      await v.press(view === 'result' ? '結果を見る' : '紋章');
    }
    v.respond = async () => nextDay();
    await v.advance(1000);
    assert.equal(v.calls.length, 1, view);
    await v.advance(11 * 3600000);
    assert.deepEqual(v.calls.map(p => p.action), ['today', 'today'], view);
    assert.equal(v.stage(), 'home', view);
    assert.match(v.text(), /新しい日のクエストに変わりました/);
    assert.equal(v.select('.dsg-confirm'), undefined);
  }
});

test('a frozen zero-question session opens with no quest to start', async () => {
  const v = screen();
  v.respond = async () => sessionPlan([], []);
  v.signIn('self_record'); await v.open();
  assert.equal(v.stage(), 'home');
  assert.match(v.text(), /夜のクエスト 0\/0/);
  assert.doesNotMatch(v.text(), /冒険に出る/);
  await v.press('結果を見る');
  assert.match(v.text(), /0\/0 正解/);
  assert.equal(v.calls.length, 1);
});

test('an answer response with released but unfrozen evening slots shows judgement and fetches on Home', async () => {
  const v = screen(undefined, beforeEvening), questions = planQuestions();
  v.respond = p => {
    if (p.action === 'answer') {
      questions[0].result = result(true);
      const pending = sessionPlan(questions.slice(0, 3), []);
      pending.schedule.sessions[1].count = 4;
      return pending;
    }
    return plan(v.calls.length > 1, questions);
  };
  await begin(v);
  await v.advance(1000);
  v.type('保存する回答');
  await v.submit();
  assert.equal(v.heading(), 'ヒット！');
  assert.equal(hp(v), 50);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'answer']);
  await v.press('もどる');
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'answer', 'today']);
  assert.match(v.text(), /夜のクエスト 0\/3/);
});

test('an evening refresh accepts a same-day preparing response and removes the old quests', async () => {
  const v = screen(undefined, beforeEvening);
  v.respond = async () => plan();
  v.signIn('self_record'); await v.open();
  v.respond = async () => ({...today([]), status: 'preparing'});
  await v.advance(1000);
  assert.equal(v.stage(), 'preparing');
  assert.doesNotMatch(v.text(), /冒険に出る|再読み込み/);
  await v.advance(60000);
  assert.deepEqual(v.calls.map(p => p.action), ['today', 'today']);
});

test('a one-question room displays its saved report on the Home card', async () => {
  const v = screen(undefined, beforeEvening), morning = [question(1, {kind: 'number', subject: '化学'})];
  v.respond = async p => {
    if (p.action === 'report') morning[0].reported = true;
    return sessionPlan(morning, null);
  };
  await begin(v);
  await v.press('この問題おかしい');
  await v.press('はい');
  assert.equal(v.heading(), '指摘済み');
  await v.press('もどる');
  assert.deepEqual(cardLabels(v), ['化学の間 1/1 指摘済み']);
});

test('legacy Home keeps the saved judgement for an answered room after it is reported', async () => {
  const v = screen();
  grade(v, [question(1, {subject: '化学', result: result(true)}),
    question(2, {subject: '科学', reported: true}), question(3, {subject: '公共'})]);
  v.signIn('self_record');
  await v.open();
  await v.press('撃破');
  await v.press('この問題おかしい');
  await v.press('はい');
  await v.press('もどる');
  assert.equal(v.calls.at(-1).action, 'report');
  assert.deepEqual(v.select('.dsg-stages').children.map(card => card.children.at(-1).textContent),
    ['撃破', '指摘済み', '挑戦できる']);
});

test('a correct timed-out draft keeps its saved hit, HP, score and floors after reopening', async () => {
  const v = screen(undefined, '2026-12-31T18:00:00+09:00');
  const questionSet = [question(1), question(2)];
  let saved = false;
  v.respond = p => {
    if (p.action === 'answer') {
      assert.equal(p.value, '正しい下書き');
      saved = true;
    }
    const rounds = saved ? [{...questionSet[0], result: result(true)}, questionSet[1]] : questionSet;
    return {...sessionPlan(rounds, null), badges: badges({badges: [badge('unit', 7, saved ? 7 : 6)]})};
  };
  await begin(v);
  v.type('正しい下書き');
  await v.advance(30000);
  assert.equal(v.heading(), 'ヒット！');
  assert.equal(hp(v), 50);
  assert.match(v.text(), /\+1階/);
  assert.doesNotMatch(v.text(), /時間切れ/);
  await v.press('もどる');
  assert.match(v.text(), /現在の階\|7階.*今日の正解\|1\/6/);
  await v.press('×');
  await v.open();
  assert.match(v.text(), /現在の階\|7階.*今日の正解\|1\/6/);
  await v.press('冒険に出る');
  assert.equal(hp(v), 50);
});

test('each session ends at its result, and results and review still cover the whole day', async () => {
  const v = screen(), questions = planQuestions();
  questions[0].result = result(true);
  const earned = badge('unit', 1, 1, '2026-12-31', '英検');
  let currentBadges = badges({badges: [{...earned, now: 0, day: null}]});
  v.respond = async p => {
    if (p.action === 'answer') {
      questions.find(q => q.slot === p.slot).result = result(![2, 5].includes(p.slot));
      if (p.slot === 4) currentBadges = badges({badges: [earned]});
    }
    return plan(true, questions, {badges: currentBadges});
  };
  await begin(v);
  for (const slot of [4, 5, 6]) {
    v.type('1'); await v.submit();
    assert.equal(v.calls.at(-1).slot, slot);
    if (slot === 4) assert.match(v.text(), /\+1階.*紋章を手に入れた！/);
    else assert.doesNotMatch(v.text(), /\+1階|紋章を手に入れた！/);
    await v.press(slot === 6 ? '結果へ' : '次の間へ');
  }
  assert.equal(v.stage(), 'result');
  assert.equal(v.heading(), '夜の冒険の結果');
  assert.match(v.text(), /3\/6 正解.*朝\|英検.*単元1.*単元2　未回答.*化学.*夜\|英検.*単元4.*科学.*公共/);
  await v.press('塔にもどる');
  assert.match(v.text(), /夜の冒険はクリア！/);
  assert.match(v.find('button').find(node => node.textContent === '朝の残り 2問へ').className, /dsg-primary/);
  await v.press('朝の残り 2問へ');
  assert.deepEqual(cardLabels(v), ['英検の間 1/2 途中', '化学の間 0/1 挑戦できる']);
  await v.press('冒険に出る');
  assert.equal(v.heading(), '英検の間 2/2');
  assert.equal(hp(v), 50);
  v.type('1'); await v.submit();
  assert.equal(v.calls.at(-1).slot, 2);
  await v.press('対戦の結果へ');
  assert.match(v.text(), /1\/2 ヒット/);
  assert.doesNotMatch(v.text(), /紋章を手に入れた！/);
  await v.press('次の間へ');
  v.type('1'); await v.submit();
  assert.equal(v.calls.at(-1).slot, 3);
  await v.press('結果へ');
  assert.equal(v.stage(), 'result');
  assert.equal(v.heading(), '朝の冒険の結果');
  assert.match(v.text(), /4\/6 正解.*今日の紋章.*朝\|英検.*単元1.*単元2.*化学.*夜\|英検.*単元4.*科学.*公共/);
  await v.press('復習の間'); assert.match(v.text(), /問題2/);
  await v.press('答えを見る'); await v.press('次へ'); assert.match(v.text(), /問題5/);
  await v.press('答えを見る'); await v.press('次へ');
  await v.press('塔にもどる'); assert.match(v.text(), /今日 6\/6.*今日の冒険はクリア！/);
});

test('returning to an open evening after finishing the morning takes an explicit switch', async () => {
  const v = screen();
  const morning = [question(2, {subject: '英検', kind: 'number'})];
  const evening = [question(9, {subject: '英検', kind: 'number'})];
  v.respond = async p => {
    if (p.action === 'answer') morning[0].result = result(true);
    return sessionPlan(morning, evening);
  };
  v.signIn('self_record'); await v.open();
  await v.press('朝の残り 1問');
  await v.press('冒険に出る');
  v.type('1'); await v.submit();
  assert.equal(v.calls.at(-1).slot, 2);
  await v.press('結果へ');
  assert.equal(v.heading(), '朝の冒険の結果');
  await v.press('塔にもどる');
  assert.deepEqual(cardLabels(v), ['英検の間 1/1 撃破']);
  assert.match(v.find('button').find(node => node.textContent === '夜の残り 1問へ').className, /dsg-primary/);
  await v.press('夜の残り 1問へ');
  assert.deepEqual(cardLabels(v), ['英検の間 0/1 挑戦できる']);
  assert.equal(v.calls.length, 2);
});

test('four choices validate selection, wrap long text, preserve a failed selection and send null on timeout', async () => {
  const options = ['<短い>', '次', '三', '四'];
  for (const timeout of [false, true]) {
    const v = screen(undefined, beforeEvening), questions = planQuestions();
    const items = timeout ? ['This English sentence needs to wrap inside the option.', ...options.slice(1)] : options;
    questions[0] = {...questions[0], kind: 'choice', items, prompt: 'A long question. '.repeat(40)};
    let fail = !timeout;
    v.respond = async p => {
      if (p.action === 'answer') {
        if (fail) { fail = false; throw new TypeError('network'); }
        questions[0].result = {...result(!timeout), given: timeout ? '' : items[p.value], note: timeout ? '時間切れ' : ''};
      }
      return plan(false, questions);
    };
    await begin(v);
    assert.match(v.text(), /あと 60 秒.*4択.*いちばん合うものを1つ選んでください。/);
    assert.equal(v.find('input').length, 0);
    assert.equal(Boolean(v.select('.dsg-choices-short')), !timeout);
    await v.submit();
    assert.equal(v.calls.length, 1);
    assert.match(v.text(), /1つ選んでから押してください。/);
    await v.press(items[0]);
    const choices = () => v.select('.dsg-choices').children;
    assert.deepEqual(choices().map(option => option.attributes['aria-pressed']), ['true', 'false', 'false', 'false']);
    assert.equal(choices()[0].children[0].textContent, '✓');
    assert.doesNotMatch(v.text(), /1つ選んでから押してください。/);
    if (timeout) {
      await v.advance(60000);
      assert.equal(v.calls.at(-1).value, null);
      assert.equal(v.heading(), '時間切れ！');
      assert.equal(hp(v), 100);
    } else {
      await v.submit();
      assert.match(v.text(), /通信できませんでした/);
      assert.equal(choices()[0].attributes['aria-pressed'], 'true');
      assert(choices().every(option => option.disabled));
      assert.equal(v.heading(), 'もう一度');
      await v.submit();
      assert.deepEqual(v.calls.slice(1).map(p => p.value), [0, 0]);
      assert.match(v.text(), /ヒット！/);
    }
  }
  for (const items of [options.slice(1), ['', ...options.slice(1)], [options[1], ...options.slice(1)]]) {
    assert.throws(() => api.validate(today([question(1, {kind: 'choice', items})])), {code: 'DAILY_STUDY_INVALID_RESPONSE'});
  }
  for (const value of [-1, 4, 0.5, '1', null]) assert.match(api.answerError({kind: 'choice', items: options}, value), /1つ選んで/);
});

for (const kind of ['term', 'formula', 'number', 'order', 'choice']) {
  test(`${kind}: a transport failure retries the same answer, while validation allows an edit`, async () => {
    const options = ['甲', '乙', '丙', '丁'];
    const items = kind === 'order' ? options.slice(0, 2) : kind === 'choice' ? options : [];
    const original = kind === 'order' ? [0, 1] : kind === 'choice' ? 0 : '1';
    const edited = kind === 'order' ? [1, 0] : kind === 'choice' ? 1 : '2';
    for (const validation of [false, true]) {
      const v = screen(), q = question(1, {kind, items});
      const answers = [];
      let saved;
      v.respond = p => {
        if (p.action === 'today') return today([q]);
        answers.push(p.value);
        if (answers.length === 1) {
          if (validation) throw Object.assign(new Error('validation'), {code: 'STUDY_ANSWER_INVALID'});
          saved = {...q, result: result(true)};
          throw new TypeError('response lost after saving');
        }
        return today([saved || {...q, result: result(true)}]);
      };
      await begin(v);
      const choose = async value => {
        if (kind === 'order') for (const i of value) await v.press(items[i]);
        else if (kind === 'choice') await v.press(items[value]);
        else v.type(value);
      };
      await choose(original);
      await v.submit();
      const controls = kind === 'order' ? v.select('.dsg-order').children
        : kind === 'choice' ? v.select('.dsg-choices').children : v.find('input');
      assert.equal(controls.every(control => control.disabled === !validation), true);
      assert.equal(v.heading(), 'もう一度');
      if (validation) {
        if (kind === 'order') await choose(original); // Clear the selected order before editing.
        await choose(edited);
      }
      await v.submit();
      assert.deepEqual(JSON.parse(JSON.stringify(answers)), [original, validation ? edited : original]);
      assert.equal(v.heading(), '撃破！');
    }
  });
}

test('a scheduled refresh can recover a lost reply while a same-day legacy morning probe leaves the quest alone', async () => {
  for (const scheduled of [true, false]) {
    const v = screen(undefined, scheduled ? beforeEvening : '2027-01-01T06:59:59+09:00');
    const q = question(1, {kind: 'choice', items: ['甲', '乙', '丙', '丁']});
    let saved = false;
    v.respond = p => {
      if (p.action === 'answer') {
        saved = true;
        throw new TypeError('response lost after saving');
      }
      const morning = [saved ? {...q, result: {...result(true), given: '甲'}} : q];
      return scheduled ? sessionPlan(morning, saved ? [question(2)] : null, 1) : today(morning);
    };
    await begin(v);
    await v.press('甲');
    await v.submit();
    assert.equal(v.heading(), 'もう一度');
    const quest = v.text();
    await v.advance(1000);
    if (scheduled) {
      v.hidden(true); v.hidden(false);
      await v.advance(0);
      assert.equal(v.stage(), 'judgement');
      assert.match(v.text(), /撃破！.*あなたの答え\|甲/);
    } else {
      assert.equal(v.stage(), 'quest');
      assert.equal(v.text(), quest);
    }
    assert.deepEqual(v.calls.map(p => p.action), ['today', 'answer', 'today']);
  }
});

test('admin record gives six released answers a line each', async () => {
  const v = screen();
  v.signIn('admin');
  v.respond = async () => ({released: true, bank_total: 42, days: [{day: '2026-12-31', opened_at: beforeEvening,
    results: planQuestions().map(q => ({subject: q.subject, correct: true}))}], badges: null});
  await v.open();
  assert.equal(v.findAdmin('li').length, 6);
  assert.doesNotMatch(v.adminText(), /20:00区切り/);
});

async function photoScreen(role = 'self_record', member = 'second_son') {
  const v = screen(undefined, undefined, {photo: true});
  v.respond = async () => ({...today(), trial: role === 'admin'});
  v.signIn(role, member);
  if (role === 'admin') { await v.open(); await v.press('本人の画面を試す', true); } else await v.open();
  await v.press('成績・小テスト');
  assert.equal(v.stage(), 'photo');
  return v;
}

test('the crest and the photo entry share one row under the full-width quest button', async () => {
  const v = screen(undefined, undefined, {photo: true});
  v.signIn('self_record', 'second_son'); await v.open();
  const crest = v.select('.dsg-fever-crest'), photo = v.select('.dsg-photo-entry');
  assert.equal(crest.parent, photo.parent);
  assert.equal(crest.parent.children.indexOf(photo), crest.parent.children.indexOf(crest) + 1);
  for (const el of [crest, photo]) assert.doesNotMatch(el.className, /dsg-full-row/);
  assert.match(v.find('button').find(el => el.textContent === '冒険に出る').parent.className, /^dsg-dock/);
});

test('photos are shown as submitted only after the server confirms, and a retry sends the same picture', async () => {
  const v = await photoScreen();
  await choosePhotos(v, []);
  assert.match(v.text(), /撮って出そう/);
  await choosePhotos(v, [{data: 'A'}]);
  assert.match(v.text(), /送信前/);
  assert.equal(v.sent.length, 0);
  for (const failure of [async () => { throw new TypeError('offline'); }, async () => ({}), async () => ({saved: false, duplicate: false})]) {
    v.receive = failure;
    await v.press(v.sent.length ? 'もう一度送る' : '提出する'); await settle();
    assert.match(v.text(), /未提出.*届いたか確認できませんでした/);
    assert.doesNotMatch(v.text(), /提出しました|ログイン/);
  }
  v.receive = async () => ({saved: true, duplicate: true});
  await v.press('もう一度送る'); await settle();
  assert.match(v.text(), /1枚 提出しました.*前に提出ずみ/);
  assert.deepEqual([...new Set(v.sent.map(p => p.image))], ['A-2100x2800']);
  assert.deepEqual(Object.keys(v.sent[0]).sort(), ['image', 'signal']);
});

test('a camera result that arrives after leaving or signing out is dropped', async () => {
  for (const leave of [v => v.press('もどる'), v => v.lock()]) {
    const v = await photoScreen(), input = v.find('input')[0];
    await leave(v); await settle();
    const stage = v.stage();
    input.files = [{data: 'A'}]; input.onchange(); await settle();
    assert.equal(v.stage(), stage);
    assert.equal(v.photoUrls().size, 0);
  }
});

test('a retake replaces only its own photo, and every picture is released on leaving', async () => {
  const v = await photoScreen();
  await choosePhotos(v, [{data: 'A'}, {data: 'B'}], true);
  await v.press('1枚目・送信前');
  await v.press('撮り直す');
  await choosePhotos(v, [{data: 'C'}]);
  await v.press('提出する（2枚）'); await settle();
  assert.deepEqual(v.sent.map(p => p.image[0]), ['C', 'B']);
  await v.press('塔にもどる'); await settle();
  assert.equal(v.photoUrls().size, 0);
});

test('several photos are sent in order and only the unsent ones are repeated', async () => {
  const v = await photoScreen();
  await choosePhotos(v, [{data: 'A'}, {bad: true}, {data: 'B'}, {data: 'C'}], true);
  assert.match(v.text(), /3\/3枚目.*1枚の写真を読めませんでした/);
  v.receive = async p => { if (p.image.startsWith('B')) throw Object.assign(new Error('x'), {code: 'BUSY'}); return {saved: true, duplicate: false}; };
  await v.press('提出する（3枚）'); await settle();
  assert.match(v.text(), /2\/3枚目・未提出.*保存先を今は使えません/);
  v.receive = async () => ({saved: true, duplicate: false});
  await v.press('もう一度送る（2枚）'); await settle();
  assert.match(v.text(), /3枚 提出しました/);
  assert.deepEqual(v.sent.map(p => p.image[0]), ['A', 'B', 'B', 'C']);
});

test('sending locks the screen, and signing out aborts it and drops every photo', async () => {
  const v = await photoScreen();
  await choosePhotos(v, [{data: 'A'}]);
  let finish;
  v.receive = () => new Promise(resolve => { finish = resolve; });
  await v.press('提出する'); await settle();
  assert(v.find('button').every(el => el.disabled));
  v.key('Escape');
  assert.equal(v.stage(), 'photo');
  v.lock();
  assert.equal(v.stage(), null);
  assert.equal(v.sent[0].signal.aborted, true);
  finish({saved: true, duplicate: false}); await settle();
  assert.equal(v.stage(), null);
  assert.equal(v.text(), '');
});

test('a new study day does not replace photos that are not sent yet', async () => {
  const v = await photoScreen();
  await choosePhotos(v, [{data: 'A'}]);
  await v.advance(24 * 60 * 60 * 1000);
  v.hidden(true); v.hidden(false); await settle();
  assert.equal(v.stage(), 'photo');
  assert.match(v.text(), /送信前/);
  await v.press('もどる'); await settle();
  assert.notEqual(v.stage(), 'photo');
  assert(v.calls.length > 1);
});

test('an administrator sends a test unless the learner is chosen', async () => {
  const v = await photoScreen('admin', 'father');
  assert.match(v.text(), /試し解きとは別の操作です/);
  assert.doesNotMatch(v.text(), /本人の記録には入りません/);
  await choosePhotos(v, [{data: 'A'}]);
  await v.press('テスト送信する'); await settle();
  assert.match(v.text(), /テストの写真を1枚保存しました.*成績には入りません/);
  await v.press('続けて出す');
  v.find('input').filter(el => el.type === 'radio')[1].onchange();
  await choosePhotos(v, [{data: 'B'}]);
  await v.press('次男の成績として提出する'); await settle();
  assert.deepEqual(v.sent.map(({target, test}) => [target, test]), [['second_son', true], ['second_son', undefined]]);
});

test('the photo request is limited to the learner and administrators and keeps to its fields', async () => {
  const source = read('app.js'), sent = [];
  const c = vm.createContext({appAuthenticationState: 'active_member', AbortController, setTimeout, clearTimeout,
    activeMembershipContext: null, callHomeControlApi: async body => { sent.push(body); return {saved: true}; }});
  for (const [start, end] of [['function isViewAllowed_(', '\nfunction getViewNavigationItems_'],
    ['function createHomeControlError(', '\nfunction buildHomeAgentPayload'],
    ['async function callAuthenticatedStudyPhoto_(', '\nasync function callAuthenticatedDailyStudy_']]) {
    vm.runInContext(source.slice(source.indexOf(start), source.indexOf(end)), c);
  }
  const as = (role, memberUserId, features) => { c.activeMembershipContext = {role, memberUserId, features, allowedViews: ['home']}; };
  for (const who of [['self_record', 'mother', {'daily-study': true}], ['guardian', 'x', {'daily-study': true}], ['self_record', 'second_son', {'daily-study': false}]]) {
    as(...who);
    await assert.rejects(c.callAuthenticatedStudyPhoto_({image: 'x'}), {code: 'FORBIDDEN'});
  }
  as('self_record', 'second_son');
  await c.callAuthenticatedStudyPhoto_({image: 'x', homeId: 'y'});
  assert.deepEqual({...sent[0]}, {action: 'studyPhoto.submit', image: 'x'});
  assert.equal(sent.length, 1);

  // Even a sign-in step that never answers ends at the deadline, so the screen can be used again.
  let expire;
  Object.assign(c, {setTimeout: (run, ms) => { assert.equal(ms, 90000); expire = run; }, clearTimeout() {}, callHomeControlApi: () => new Promise(() => {})});
  const pending = assert.rejects(c.callAuthenticatedStudyPhoto_({image: 'x'}), {code: 'STUDY_PHOTO_TIMEOUT'});
  expire();
  await pending;
});
