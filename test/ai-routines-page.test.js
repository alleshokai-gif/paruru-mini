'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const LABELS = { pururu: 'ぷるる', chiinii: 'ちぃ兄', kurando: '蔵人', codeo: 'コデオ', kurobe: 'くろべー',
  tsunakichi: 'つな吉', olmori: 'オルモリ' };
const NOW = Date.parse('2027-01-05T00:00:00Z');

function pure() {
  const sandbox = { Intl, Date };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('features/ai-routines/page.js'), sandbox);
  return sandbox.PALURUAiRoutines;
}
const row = (id, title, extra = {}) => ({ id, title, purpose: '', frequency: 'daily', when: '毎日 7:00', time: '07:00', notify: '',
  runs_on: '', kind: 'request', state: 'active', source: null, confirmed_at: '2027-01-01T00:00:00Z', confirmed_by: 'claude', proxy: false, ...extra });
function sample(routines = {}, extra = {}) {
  return { schema_version: 'kaz-ai-routines-v1', fetched_at: '2027-01-04T23:50:00Z', drift: null,
    owners: Object.entries(LABELS).map(([owner, label]) => ({ owner, label, declared: owner === 'pururu' ? 15 : null,
      updated_at: null, broken: false, routines: routines[owner] || [] })), ...extra };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('the contract is strict', () => {
  const { validate } = pure();
  const good = sample({ kurando: [row('a', '見本')] });
  assert.equal(validate(good), good);
  const yearly = sample({ chiinii: [row('a', '見本', { frequency: 'yearly', when: '毎年 4/20 9:00' })] });
  assert.equal(validate(yearly), yearly);
  const bad = [value => { value.schema_version = 'x'; }, value => { value.owners = []; }, value => { value.owners[1].owner = 'pururu'; },
    value => { delete value.owners[1].owner; }, value => { value.owners[1] = null; },
    value => { value.fetched_at = null; }, value => { value.owners[2].routines[0].state = 'other'; },
    value => { value.owners[2].routines[0].frequency = 'hourly'; }, value => { value.owners[2].routines[0].time = '25:00'; },
    value => { value.owners[2].routines[0].notify = null; }, value => { value.owners[0].declared = -1; }, value => { delete value.drift; },
    value => { value.owners[2].routines[0].state = ['retired']; }, value => { value.owners[2].routines[0].time = ['07:00']; },
    value => { delete value.owners[2].updated_at; }];
  for (const change of bad) {
    const value = plain(good);
    change(value);
    assert.throws(() => validate(value), error => error.code === 'ROUTINES_CONTRACT_INVALID');
  }
});

test('the server decides the roster, so adding or removing an AI keeps the page working', () => {
  const { validate, checks } = pure();
  const more = sample();
  more.owners.push({ owner: 'newcomer', label: '見本の新人', declared: null, updated_at: null, broken: false, routines: [] });
  assert.equal(validate(more), more);
  assert.match(checks(more, NOW)[1].text, /見本の新人/);
  const fewer = sample({}, { drift: { checked_at: '2027-01-04T00:00:00Z', unregistered: [], unchecked: [], missing: [{ owner: 'gone', id: 'a', title: '前の仕事' }] } });
  fewer.owners.pop();
  assert.equal(validate(fewer), fewer);
});

test('search covers folded and retired work, width and every word', () => {
  const { search } = pure();
  const data = sample({ kurando: [row('lunch', '給食献立の取り込み', { notify: 'Ｓｌａｃｋ' }), row('bg', '裏の同期', { kind: 'background' }),
    row('old', '給食の旧取り込み', { state: 'retired' })] });
  const ids = query => plain(search(data, query).map(item => item.id)).sort();
  assert.deepEqual(ids('給食'), ['lunch', 'old']);
  assert.deepEqual(ids('給食　slack'), ['lunch']);
  assert.deepEqual(ids('蔵人 裏'), ['bg']);
  assert.deepEqual(ids('ゴルフ'), []);
});

test('the check list names gaps, old confirmations and drift without claiming zero', () => {
  const { checks } = pure();
  const data = sample({ kurando: [row('a', '古い', { confirmed_at: '2026-11-30T00:00:00Z' }), row('b', '新しい')],
    pururu: [row('c', '未定', { state: 'unset' }), row('d', '終了', { state: 'retired' })] },
  { drift: { checked_at: '2027-01-04T00:00:00Z', unregistered: ['win:T1', 'gcs:sample/T2'], missing: [{ owner: 'kurando', id: 'a', title: '古い' }], unchecked: [] } });
  data.owners[3].broken = true;
  assert.deepEqual(plain(checks(data, NOW)).map(line => line.text), ['ぷるる 登録 1/15件', 'コデオ 登録を読めません',
    '未登録：ちぃ兄、くろべー、つな吉、オルモリ', '必要だが未設定 1件', '1か月以上、確認していない 1件',
    '動いているのに未登録 2件', '登録にあるのに見つからない 1件']);
  assert.deepEqual(plain(checks(data, NOW)[5].names), ['T1（家のPC）', 'sample/T2（クラウド）']);
});

test('only GitHub sources become links', () => {
  const { sourceUrl } = pure();
  assert.equal(sourceUrl('sample/repo#12'), 'https://github.com/sample/repo/issues/12');
  assert.equal(sourceUrl('https://github.com/sample/repo/pull/3'), 'https://github.com/sample/repo/pull/3');
  for (const value of [null, 'javascript:alert(1)', 'https://github.com.evil.example/a', 'http://github.com/a']) assert.equal(sourceUrl(value), null);
});

test('times are Japan time, with the date only when it is not today', () => {
  const { stamp } = pure();
  assert.equal(stamp('2027-01-04T23:50:00Z', NOW).clock, '08:50');
  assert.equal(stamp('2027-01-03T23:50:00Z', NOW).clock, '1/4 08:50');
});

test('page is admin only in the menu, the view and the API, and never writes HTML', () => {
  const app = read('app.js');
  assert.match(app, /viewName === "ai-routines"\) return activeMembershipContext\?\.role === "admin"/);
  assert.match(app, /if \(!isViewAllowed_\("ai-routines"\) \|\| selectedKazOsReadTransport_\("routines"\) !== "DIRECT_V2"\) throw/);
  assert.match(read('features/navigation/config.js'), /id: "ai-routines".*adminOnly: true/);
  assert.match(read('sw.js'), /features\/ai-routines\/page\.js[\s\S]*features\/ai-routines\/view\.css/);
  assert.doesNotMatch(read('features/ai-routines/page.js'), /innerHTML|insertAdjacentHTML|localStorage/);
});

function mounted(api) {
  // Just enough DOM for the page's own state handling.
  class Node {
    constructor() { this.children = []; this.dataset = {}; this.listeners = {}; this.value = ''; this.textContent = ''; this.hidden = false; this.classes = new Set();
      this.classList = { toggle: (name, on) => { on ? this.classes.add(name) : this.classes.delete(name); }, contains: name => this.classes.has(name) }; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute() {}
    addEventListener(type, listener) { this.listeners[type] = listener; }
    querySelector() { return null; }
    get all() { return this.textContent + this.children.map(child => child.all).join('|'); }
  }
  const parts = {};
  const listeners = {};
  let tick;
  let now = NOW;
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const view = { querySelector: selector => (parts[selector] ||= new Node()) };
  const sandbox = { Intl, Date: Clock, setInterval: run => { tick = run; }, document: { getElementById: () => view, createElement: () => new Node(),
    addEventListener: (type, listener) => { listeners[type] = listener; } } };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('features/ai-routines/page.js'), sandbox);
  listeners['paruru:authenticated']({ detail: { context: { role: 'admin', memberUserId: 'sample' }, aiRoutinesApi: api } });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return { part: name => parts[`[data-routines-${name}]`], listeners, advance(ms) { now += ms; tick(); },
    async open() { listeners['paruru:ai-routines-opened'](); await settle(); } };
}

test('a failed refresh keeps the old list, a refusal removes it, and age shows without a reload', async () => {
  let outcome = null;
  const page = mounted(async () => { if (outcome) throw Object.assign(new Error('x'), { code: outcome }); return sample({ kurando: [row('a', '見本の仕事')] }); });
  await page.open();
  assert.match(page.part('list').all, /見本の仕事/);
  assert.equal(page.part('status').textContent, '08:50 に取得');
  page.advance(3600000);
  assert.equal(page.part('status').textContent, '更新できていません。08:50 の内容です');
  outcome = 'ROUTINES_UNAVAILABLE';
  await page.open();
  assert.match(page.part('list').all, /見本の仕事/);
  outcome = 'FORBIDDEN';
  await page.open();
  assert.equal(page.part('list').all, '');
  assert.equal(page.part('body').hidden, true);
  assert.equal(page.part('retry').hidden, false);
});

test('leaving the administrator clears the list', async () => {
  const page = mounted(async () => sample({ kurando: [row('a', '見本の仕事')] }));
  await page.open();
  page.listeners['paruru:membership-refreshed']({ detail: { context: { role: 'guardian' } } });
  assert.equal(page.part('list').all, '');
});

test('the read goes to the v3 host with the strict validator', async () => {
  const sandbox = { Intl, Date, URL, AbortController, setTimeout, clearTimeout, Promise, crypto: globalThis.crypto, console };
  sandbox.globalThis = sandbox;
  for (const name of ['features/ai-routines/page.js', 'features/transport/read-v2.js']) vm.runInNewContext(read(name), sandbox);
  const calls = [];
  let body = sample();
  const client = sandbox.PALURUReadTransportV2.create({
    config: { mode: 'DIRECT_V2', baseUrl: 'https://v2.example.invalid', v3BaseUrl: 'https://v3.example.invalid', routeModes: { routines: 'DIRECT_V2' } },
    timeoutMs: 1000, retryDelayMs: 0, diagnostics: { requestId: () => 'synthetic-request', start() {} },
    getAuthEnvelope: async () => ({ provider: 'firebase', idToken: 'sample' }),
    fetchImpl: async url => { calls.push(url); return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }); },
  });
  assert.equal((await client.routines()).owners.length, 7);
  assert.equal(calls[0], 'https://v3.example.invalid/v2/read/routines');
  body = { ...body, owners: [] };
  await assert.rejects(client.routines(), error => error.code === 'ROUTINES_CONTRACT_INVALID');
});
