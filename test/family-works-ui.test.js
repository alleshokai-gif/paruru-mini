'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const meta = { workId: 'w-20260101-abcd', title: '見本クイズ "<b>例</b>" &quot;', contentVersion: 1, publishedAt: '2025-12-31T15:00:00Z' };
const html = '<!doctype html>\r\n<p>&quot; &amp;lt;</p><!-- "></iframe><script> --><script>document.title="見本";</script>\n';
const cspPrefix = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'">`;
const frameStyle = '<style>html,body{margin:0;height:100%}iframe{display:block;border:0;width:100%;height:100%}</style>';
const turn = () => new Promise(resolve => setImmediate(resolve));

function events() {
  const handlers = new Map();
  return {
    addEventListener: (name, fn) => handlers.set(name, fn),
    fire(type, event = {}) { return handlers.get(type)?.(event); },
    dispatchEvent(event) { this.fire(event.type, event); },
  };
}

function element(tagName) {
  return {
    ...events(),
    tagName, children: [], attributes: {}, textContent: '', hidden: false,
    setAttribute(key, value) { this.attributes[key] = value; },
    removeAttribute(key) { delete this.attributes[key]; delete this[key]; },
    append(...nodes) { this.children.push(...nodes); for (const node of nodes) node.parent = this; },
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); },
    remove() { this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; },
    focus() { this.focused = true; },
    get firstChild() { return this.children[0]; },
  };
}

function fixture() {
  const nodes = Object.fromEntries(['View', 'List', 'Panel', 'Rows', 'Skipped', 'ListStatus', 'Reload', 'Player', 'Title',
    'PlayerStatus', 'Frame', 'Back', 'Home'].map(id => ['familyWorks' + id, element('div')]));
  nodes.familyWorksPlayer.hidden = true;
  const document = Object.assign(events(), { getElementById: id => nodes[id], createElement: element });
  const browser = Object.assign(events(), { document, AbortController, TextEncoder, scrollTo() {}, location: { hash: '#family-works' } });
  vm.runInNewContext(read('features/family-works/page.js'), browser);
  const node = id => nodes['familyWorks' + id];
  const emit = (type, detail) => document.fire(type, { detail });
  return {
    node, emit, browser,
    signIn(api, context = { role: 'guardian', memberUserId: 'fixture' }) {
      emit('paruru:authenticated', { context, familyWorksApi: api });
    },
    open() { let pending; emit('family-works:opened', { waitUntil: value => { pending = value; } }); return pending; },
    play() { node('Rows').children[0].children[1].fire('click'); },
    frame: () => node('Frame').firstChild,
  };
}

function reply({ action }) {
  if (action === 'familyWorks.list') return { works: [meta], skipped: 2 };
  return { work: { ...meta, html } };
}

test('list displays plain text, JST timestamps, and separate empty and network states', async () => {
  const f = fixture();
  let response = reply;
  f.signIn(payload => response(payload));
  await f.open();
  const row = f.node('Rows').firstChild;
  assert.equal(row.children[0].children[0].textContent, meta.title);
  assert.equal(row.children[0].children[1].textContent, '1月1日に掲載');
  assert.equal(f.node('Skipped').textContent, '読めなかった作品：2件');
  response = () => ({ works: [], skipped: 0 });
  f.node('Reload').fire('click');
  await turn();
  assert.equal(f.node('ListStatus').textContent, 'まだ作品はありません');
  response = () => { throw Object.assign(new Error('fixture'), { code: 'HOME_CONTROL_UNAVAILABLE' }); };
  f.node('Reload').fire('click');
  await turn();
  assert.match(f.node('ListStatus').textContent, /通信できませんでした/);
  assert.doesNotMatch(f.node('ListStatus').textContent, /権限|ログイン/);
});

test('both frames use only allow-scripts; the inner srcdoc preserves the CSP and work verbatim', async () => {
  const f = fixture();
  const actions = [];
  f.signIn(request => { actions.push(request.action); return reply(request); });
  await f.open();
  f.play();
  await turn();
  const frame = f.frame();
  assert.deepEqual(frame.attributes, { sandbox: 'allow-scripts', referrerpolicy: 'no-referrer', allow: '', title: meta.title });
  assert(frame.srcdoc.startsWith(cspPrefix + frameStyle));
  const inner = /^<iframe sandbox="allow-scripts" allow="" referrerpolicy="no-referrer" title="([^"]*)" srcdoc="([^"]*)"><\/iframe>$/.exec(frame.srcdoc.slice((cspPrefix + frameStyle).length));
  assert(inner);
  const decodeAttribute = value => value.replace(/&(?:quot|amp);/g, entity => entity === '&quot;' ? '"' : '&');
  assert.equal(decodeAttribute(inner[1]), meta.title);
  assert.equal(decodeAttribute(inner[2]), cspPrefix + html);
  assert.deepEqual(actions, ['familyWorks.list', 'familyWorks.get']);
  frame.fire('load');
  assert.equal(f.frame(), frame);
  frame.fire('load');
  assert.equal(f.frame(), undefined);
  assert.equal(frame.srcdoc, undefined);
  assert.equal(f.node('PlayerStatus').textContent, '作品を止めました');
  f.node('Back').fire('click');
  assert.equal(f.node('List').hidden, false);
  assert.equal(f.node('Rows').firstChild.children[1].focused, true);
});

test('view close, pagehide, logout and permission loss discard loaded HTML', async () => {
  for (const leave of [
    f => f.emit('family-works:closed'),
    f => f.browser.fire('pagehide'),
    f => f.emit('kaz-os:locked'),
    f => f.emit('family-works:access-revoked'),
    f => f.signIn(reply, { role: '', memberUserId: 'fixture' }),
    f => f.signIn(reply, { role: 'guardian', memberUserId: 'fixture', features: { 'family-works': false } }),
  ]) {
    const f = fixture();
    f.signIn(reply);
    await f.open();
    f.play();
    await turn();
    const frame = f.frame();
    assert(frame);
    leave(f);
    assert.equal(f.frame(), undefined);
    assert.equal(frame.srcdoc, undefined);
    assert.equal(f.node('Rows').children.length, 0);
    assert.equal(f.node('Title').textContent, '');
  }
});

test('late work response after navigating away, going back, or locking cannot mount a frame', async () => {
  for (const leave of [f => f.emit('family-works:closed'), f => f.node('Back').fire('click'), f => f.emit('kaz-os:locked')]) {
    const f = fixture();
    let resolveWork, signal;
    f.signIn((request, pending) => {
      if (request.action === 'familyWorks.list') return reply(request);
      signal = pending;
      return new Promise(resolve => { resolveWork = resolve; });
    });
    await f.open();
    f.play();
    leave(f);
    assert.equal(signal.aborted, true);
    resolveWork(reply({ action: 'familyWorks.get' }));
    await turn();
    assert.equal(f.frame(), undefined);
  }
});

test('PWA routes use the existing auth and feature gates without default shortcut or API cache', async () => {
  const app = read('app.js'), index = read('index.html'), sw = read('sw.js'), nav = read('features/navigation/config.js');
  assert.match(nav, /id: "family-works"[^\n]+pinnable: true[^\n]+menu: true, section: "毎日のこと"/);
  assert.doesNotMatch(nav, /existing:[^\n]+family-works/);
  assert.match(index, /id="familyWorksView"[^>]+data-view="family-works"/);
  for (const asset of ['page.js', 'view.css']) {
    assert(index.includes(`features/family-works/${asset}?v=${/BUILD_ID = "([^"]+)"/.exec(fs.readFileSync(path.join(__dirname, "..", "build.js"), "utf8"))[1]}`));
    assert(sw.includes(`versioned("features/family-works/${asset}")`));
  }
  assert.match(sw, /request\.method !== "GET"/);
  assert.match(app, /familyWorksApi: callAuthenticatedFamilyWorks_/);
  assert.match(app, /hash === "#family-works".+isViewAllowed_\("family-works"\)/);
  assert.match(app, /standaloneHashes = [^\n]+"family-works"/);
  const payload = { action: 'familyWorks.get', workId: meta.workId };
  const calls = [];
  const context = vm.createContext({
    appAuthenticationState: 'active_member',
    activeMembershipContext: { allowedViews: ['home'] },
    AbortController, setTimeout, clearTimeout,
    callHomeControlApi: async (body, options) => calls.push([body, options.signal.aborted]),
    createHomeControlError: code => Object.assign(new Error(code), { code }),
  });
  vm.runInContext(
    app.slice(app.indexOf('function isViewAllowed_('), app.indexOf('function getViewNavigationItems_('))
    + app.slice(app.indexOf('async function callAuthenticatedFamilyWorks_('), app.indexOf('async function callAuthenticatedDailyStudy_(')),
    context,
  );
  for (const role of ['admin', 'guardian', 'self_record']) {
    context.activeMembershipContext.role = role;
    await context.callAuthenticatedFamilyWorks_(payload);
  }
  assert.deepEqual(calls, Array(3).fill([payload, false]));
  context.activeMembershipContext.features = { 'family-works': false };
  await assert.rejects(context.callAuthenticatedFamilyWorks_(payload), { code: 'FORBIDDEN' });
  context.activeMembershipContext.features['family-works'] = true;
  context.activeMembershipContext.role = '';
  await assert.rejects(context.callAuthenticatedFamilyWorks_(payload), { code: 'FORBIDDEN' });
  context.appAuthenticationState = 'locked';
  await assert.rejects(context.callAuthenticatedFamilyWorks_(payload), { code: 'UNAUTHENTICATED' });
  assert.equal(calls.length, 3);
});
