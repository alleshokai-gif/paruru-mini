'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// The SDK import is the first step after the config is available, so it marks
// "startup is no longer waiting for auth.config.get" without touching the network.
const source = fs.readFileSync(path.join(__dirname, '..', 'features', 'auth', 'firebase-auth-runtime.js'), 'utf8')
  .replace(/import\(base \+ '([^']+)'\)/g, "globalThis.__sdk('$1')");
const URL_A = 'https://example.invalid/exec';
const KEY = 'paluru-auth-public-config-v1';
const config = id => ({
  firebaseConfig: { apiKey: 'k-' + id, authDomain: 'd', projectId: 'p', appId: 'a' },
  googleClientId: 'client-' + id,
});
const ok = value => ({ status: 200, ok: true, json: async () => ({ success: true, data: value }) });
const business = () => ({ status: 200, ok: true, json: async () => ({ success: false, error: { code: 'AUTH_CONFIGURATION_ERROR' } }) });
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

function harness({ fetchImpl, store = new Map(), initialize = async () => {}, storage }) {
  const seen = [];
  const context = {
    Object, String, Number, Error, TypeError, Promise, JSON, Date, setTimeout, clearTimeout, AbortController,
    fetch: fetchImpl,
    localStorage: storage || {
      getItem: key => store.has(key) ? store.get(key) : null,
      setItem: (key, value) => { store.set(key, value); },
      removeItem: key => { store.delete(key); },
    },
    __sdk: async () => ({}),
    google: { accounts: { id: {} } },
    PALURUFirebaseAuth: { create(options) { seen.push(options); return { initialize }; } },
  };
  context.globalThis = context;
  vm.createContext(context);
  new vm.Script(source).runInContext(context);
  return { store, seen, create: (url = URL_A) => context.PALURUFirebaseAuthRuntime.create({ gasWebAppUrl: url }) };
}

(async () => {
  const store = new Map();
  {
    let calls = 0;
    const h = harness({ store, fetchImpl: async () => { calls++; return ok(config('1')); } });
    await h.create();
    assert.equal(calls, 1);
    assert.equal(h.seen[0].googleClientId, 'client-1');
    assert.deepEqual(Object.keys(JSON.parse(store.get(KEY))).sort(), ['firebaseConfig', 'googleClientId', 'savedAt', 'url']);
  }
  {
    // A hung config request must not delay a later start.
    let release, calls = 0;
    const h = harness({ store, fetchImpl: () => { calls++; return new Promise(resolve => { release = () => resolve(ok(config('2'))); }); } });
    await h.create();
    assert.equal(h.seen[0].googleClientId, 'client-1', 'start uses the saved config');
    assert.equal(calls, 1, 'one background refresh');
    release(); await settle();
    assert.equal(JSON.parse(store.get(KEY)).googleClientId, 'client-2', 'refresh is used by the next start');
  }
  {
    const h = harness({ store: new Map(store), fetchImpl: async () => ({ status: 503, ok: false, json: async () => ({}) }) });
    await h.create(); await new Promise(resolve => setTimeout(resolve, 200));
    assert(h.store.has(KEY), 'transport failure keeps the saved config');
  }
  {
    const h = harness({ store: new Map(store), fetchImpl: async () => business() });
    await h.create(); await settle();
    assert(!h.store.has(KEY), 'server-side config error drops the saved config');
  }
  {
    const h = harness({ store: new Map(store), fetchImpl: () => new Promise(() => {}), initialize: async () => { throw new Error('bad'); } });
    await assert.rejects(h.create(), error => error.code === 'AUTH_INITIALIZE_FAILED');
    assert(!h.store.has(KEY), 'failed initialization drops the saved config');
  }
  for (const [safeCode, kept] of [['TRANSPORT_FAILURE', true], ['AUTH_INVALID_CREDENTIAL', false]]) {
    const h = harness({ store: new Map(store), fetchImpl: () => new Promise(() => {}) });
    await h.create();
    h.seen[0].onState({ state: 'error', safeCode });
    assert.equal(h.store.has(KEY), kept, safeCode + ' cache handling');
  }
  for (const [name, mutate, url] of [
    ['other endpoint', entry => entry, 'https://example.invalid/other'],
    ['expired', entry => Object.assign(entry, { savedAt: Date.now() - 31 * 864e5 })],
    ['future clock', entry => Object.assign(entry, { savedAt: Date.now() + 864e5 })],
    ['incomplete', entry => { delete entry.firebaseConfig.apiKey; return entry; }],
    ['corrupt', () => 'not-an-entry'],
  ]) {
    const copy = new Map([[KEY, JSON.stringify(mutate(JSON.parse(store.get(KEY))))]]);
    const h = harness({ store: copy, fetchImpl: async () => ok(config('3')) });
    await h.create(url);
    assert.equal(h.seen[0].googleClientId, 'client-3', name + ' cache must be ignored');
  }
  {
    const broken = () => { throw new Error('storage blocked'); };
    const h = harness({ storage: { getItem: broken, setItem: broken, removeItem: broken }, fetchImpl: async () => ok(config('4')) });
    await h.create();
    assert.equal(h.seen[0].googleClientId, 'client-4');
  }
  console.log('PASS auth public config cache');
  process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
