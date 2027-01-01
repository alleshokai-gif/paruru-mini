'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const configSource = fs.readFileSync(path.join(root, 'features/navigation/config.js'), 'utf8');
const pinsSource = fs.readFileSync(path.join(root, 'features/navigation/home-pins.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

class Element {
  constructor(tag) {
    this.tagName = tag;
    this.className = '';
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      replace: (from, to) => { this.className = this.className.replace(from, to); },
    };
    this.dataset = {};
    this.children = [];
    this.hidden = false;
  }
  append(...children) {
    for (const child of children) {
      if (child.parentElement) child.parentElement.children.splice(child.parentElement.children.indexOf(child), 1);
      child.previousElementSibling = this.children.at(-1) || null;
      child.parentElement = this;
      this.children.push(child);
    }
  }
  before(element) {
    element.parentElement = this.parentElement;
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 0, element);
  }
  replaceChildren() { this.children = []; }
  setAttribute(key, value) { (this.attributes ||= {})[key] = value; }
  removeAttribute(key) { if (this.attributes) delete this.attributes[key]; }
  addEventListener(name, callback) { (this.listeners ||= {})[name] = callback; }
  click() { this.listeners?.click?.(); }
  descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }
  cloneNode() {
    const copy = Object.assign(new Element(this.tagName), { className: this.className, dataset: { ...this.dataset }, textContent: this.textContent });
    copy.append(...this.children.map(child => child.cloneNode()));
    return copy;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  querySelectorAll(selector) {
    const id = selector.match(/^\[data-navigation-id="(.+)"\]$/)?.[1];
    return this.descendants().filter(child => id ? child.dataset.navigationId === id : child.classList.contains(selector.slice(1)));
  }
}

const launcher = new Element('div');
const menu = new Element('nav');
const today = new Element('section');
today.dataset = { navigationId: 'today', visibilityView: 'home', requiredCapability: 'home.read' };
const mounts = Object.fromEntries(['homePinsEdit', 'homePinsEmpty', 'homePinsEmptyMenu', 'homePinsEditActions', 'homePinsAdd', 'homePinsDone',
  'homePinsStatus', 'drawerPinsStatus', 'homePinsAnnouncement', 'drawerPinsHint'].map(id => [id, new Element('div')]));
const events = [];
const document = {
  readyState: 'complete',
  getElementById(id) { return id === 'homeFeatureLauncher' ? launcher : id === 'drawerFeatureMenu' ? menu : mounts[id]; },
  createElement(tag) { return new Element(tag); },
  addEventListener() {},
  dispatchEvent(event) { events.push(event); },
  querySelectorAll(selector) {
    if (selector === '[data-target-view], [data-visibility-view]') return [today, ...launcher.descendants(), ...menu.descendants()].filter(item => item.dataset.targetView || item.dataset.visibilityView);
    if (selector === '#drawerFeatureMenu .drawer-menu-section') return menu.children.filter(child => child.className === 'drawer-menu-section');
    return [];
  },
};

const context = { document, URL, URLSearchParams, AbortController, clearTimeout, setTimeout,
  CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } } };
context.globalThis = context;
vm.createContext(context);
vm.runInContext(configSource, context);
vm.runInContext(pinsSource, context);

const start = appSource.indexOf('function isViewAllowed_(viewName)');
const end = appSource.indexOf('function normalizeCalendarMemberSelection(value)', start);
assert(start >= 0 && end > start, 'membership visibility functions missing');
context.appAuthenticationState = 'active_member';
context.activeMembershipContext = null;
context.views = [];
context.hasMembershipCapability_ = capability => context.activeMembershipContext.capabilities.includes(capability);
vm.runInContext(appSource.slice(start, end), context);

const navigation = id => document.querySelectorAll('[data-target-view], [data-visibility-view]').filter(item => item.dataset.navigationId === id);
const kazSection = menu.children.find(child => child.className === 'drawer-menu-section' && child.querySelector('[data-navigation-id="kaz-os"]'));
assert(kazSection && kazSection.previousElementSibling?.textContent === 'やること・確認', 'Kaz category fixture missing');

function apply(role, allowedViews, capabilities = ['home.read', 'memo.self.create'], homePins) {
  context.activeMembershipContext = { role, allowedViews, capabilities };
  context.applyAllowedViews_();
  context.PALURUHomePins.setSession({ memberUserId: role, homePins });
}

apply('self_record', ['home', 'inbox', 'bus', 'nurse-okan', 'popio-health', 'kaz-os']);
assert(navigation('kaz-os').length === 1 && navigation('kaz-os')[0].hidden, 'non-admin saw Kaz OS');
assert(kazSection.hidden && kazSection.previousElementSibling.hidden, 'empty Kaz category remained visible');
assert(navigation('infection').length === 2 && navigation('infection').every(item => !item.hidden), 'available external link was hidden');
assert.deepEqual(launcher.children.map(item => item.dataset.navigationId),
  ['family-schedules', 'match-videos', 'shopping', 'infection', 'bus', 'nurse', 'family-health', 'popio'], 'launcher must render the permitted existing defaults in order');
assert(['study-sapuri', 'location-history'].every(id => navigation(id).length === 1 && navigation(id)[0].hidden), 'non-admin saw an admin-only item');
const nurse = launcher.children.find(item => item.dataset.navigationId === 'nurse');
assert.equal(nurse.attributes['aria-label'], 'ナースおかん');
nurse.click();
assert.equal(events.at(-1).type, 'paruru:view-request');
assert.deepEqual(JSON.parse(JSON.stringify(events.at(-1).detail)), { viewName: 'nurse-okan', anchorId: '', openMemo: false, navigationId: 'nurse' });
const infection = launcher.children.find(item => item.dataset.navigationId === 'infection');
assert.equal(menu.querySelector('[data-navigation-id="infection"]').target, '_blank');
assert(infection.classList.contains('is-external'), 'external shortcut lost its link styling');
assert(mounts.homePinsEdit.hidden && mounts.drawerPinsHint.hidden, 'old server exposed editing');

apply('admin', ['home', 'inbox', 'bus', 'nurse-okan', 'popio-health', 'settings', 'kaz-os']);
assert(navigation('kaz-os').every(item => !item.hidden), 'authorized admin cannot see Kaz OS');
assert(!kazSection.hidden && !kazSection.previousElementSibling.hidden, 'authorized Kaz category remained hidden');

apply('admin', ['home', 'inbox', 'bus', 'nurse-okan', 'popio-health', 'settings']);
assert(navigation('kaz-os').every(item => item.hidden), 'feature-unavailable admin saw Kaz OS');

apply('self_record', ['inbox', 'bus', 'nurse-okan', 'popio-health']);
assert(navigation('infection').every(item => item.hidden) && navigation('today').every(item => item.hidden), 'Home-dependent launcher or external link ignored Home visibility');

apply('self_record', ['home', 'inbox', 'bus', 'nurse-okan', 'popio-health'], ['home.read']);
assert(navigation('memo').every(item => item.hidden), 'memo item ignored existing create capability');
assert(navigation('today').every(item => !item.hidden), 'Home Today was hidden despite read capability');

context.PALURUHomePins.setSession(null);
const savedPins = { pins: ['kaz-os', 'location-history', 'study-sapuri', 'future-id', 'bus'], revision: '2026-12-26T09:00:00.000Z', profile: 'existing' };
apply('self_record', ['home', 'inbox', 'bus', 'kaz-os', 'settings'], ['home.read'], savedPins);
assert.deepEqual(launcher.children.map(item => item.dataset.navigationId), ['bus'], 'stored pins bypassed existing drawer permission gates');
const busPin = menu.querySelector('[data-navigation-id="bus"]').parentElement.children[1];
const inboxPin = menu.querySelector('[data-navigation-id="inbox"]').parentElement.children[1];
assert.equal(busPin.attributes.role, 'switch');
assert.equal(busPin.attributes['aria-label'], 'バスをホームに固定');
assert.equal(busPin.attributes['aria-checked'], 'true');
assert.equal(inboxPin.attributes['aria-checked'], 'false');
for (const id of ['kaz-os', 'location-history', 'study-sapuri']) {
  const row = menu.querySelector(`[data-navigation-id="${id}"]`).parentElement;
  assert(row.hidden && row.children[1].hidden, `denied item ${id} exposed its pin control`);
}
assert.equal(menu.querySelectorAll('.drawer-menu-item').length, context.PALURU_NAVIGATION_CONFIG.length, 'saving pins removed destinations from the menu');

console.log('PASS shared launcher/drawer visibility uses existing views, admin role, capability, and empty-category rules');
