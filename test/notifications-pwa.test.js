"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const sw = read("sw.js");
const scope = "https://alleshokai-gif.github.io/paruru-mini/";
const route = "./#notifications";
const eventId = "dispatch:abc123";
const payload = {
  event_id: eventId, title: "承認待ち", body: "確認してください", url: route,
  category: "approval", status: "needs_approval", tag: eventId,
};

function workerFixture(clients = []) {
  const handlers = new Map();
  const notifications = [];
  const windows = [];
  const self = {
    addEventListener(type, handler) { handlers.set(type, handler); },
    registration: {
      scope,
      async showNotification(title, options) { notifications.push({ title, options }); },
    },
    clients: {
      async matchAll() { return clients; },
      async openWindow(url) { windows.push(url); },
    },
  };
  vm.runInNewContext(sw, { self, URL, importScripts() {} }, { filename: "sw.js" });
  function dispatch(type, event) {
    let pending;
    handlers.get(type)({ ...event, waitUntil(promise) { pending = promise; } });
    assert.ok(pending, "event must extend the worker lifetime");
    return pending;
  }
  return {
    notifications, windows, handlers,
    push: (data) => dispatch("push", { data }),
    async click(data) {
      let closed = false;
      await dispatch("notificationclick", { notification: { close() { closed = true; }, data } });
      assert.equal(closed, true);
    },
  };
}

test("worker retains its lifecycle handlers and displays and broadcasts a valid push", async () => {
  const messages = [[], []];
  const f = workerFixture(messages.map((inbox) => ({ postMessage: (message) => inbox.push(message) })));
  for (const type of ["install", "activate", "message", "fetch"]) assert.ok(f.handlers.has(type));
  await f.push({ json: () => payload });
  const { title, options } = f.notifications[0];
  assert.equal(title, payload.title);
  assert.equal(options.body, payload.body);
  assert.equal(options.tag, eventId);
  assert.equal(options.icon, "assets/icons/icon-192.png");
  assert.equal(options.badge, options.icon);
  assert.equal(options.data.event_id, eventId);
  assert.equal(options.data.url, route);
  for (const inbox of messages) {
    assert.equal(inbox[0].type, "PALURU_NOTIFY_PUSH");
    assert.equal(inbox[0].event_id, eventId);
  }
});

test("undecodable, incomplete and unsafe push payloads show a generic notification", async () => {
  const f = workerFixture();
  for (const data of [undefined, { json() { throw new SyntaxError(); } }, { json: () => ({}) },
    { json: () => ({ ...payload, url: "https://evil.example/" }) }, { json: () => ({ ...payload, tag: "other" }) }]) {
    await f.push(data);
  }
  assert.equal(f.notifications.length, 5);
  for (const { title, options } of f.notifications) {
    assert.equal(title, "PALURUからのお知らせ");
    assert.equal(options.data.url, route);
    assert.equal(options.data.event_id, "");
  }
});

test("notification click focuses a client in the same PWA scope and posts the route", async () => {
  const messages = [];
  const chosen = {
    url: scope + "index.html#shopping",
    async focus() { messages.push("focused"); return this; },
    postMessage(message) { messages.push(message); },
  };
  const f = workerFixture([
    { url: scope.replace("/paruru-mini/", "/other/"), focus() { assert.fail("out-of-scope client"); } },
    { url: "https://other.example/paruru-mini/", focus() { assert.fail("different origin"); } },
    chosen,
  ]);
  await f.click({ url: route, event_id: eventId });
  assert.equal(messages[0], "focused");
  assert.equal(messages[1].type, "PALURU_NOTIFY_OPEN");
  assert.equal(messages[1].url, route);
  assert.equal(messages[1].event_id, eventId);
  assert.deepEqual(f.windows, []);
});

test("notification click opens a scoped URL when cold and rejects scope escape variants", async () => {
  const f = workerFixture();
  await f.click({ url: "./?view=notifications", event_id: eventId });
  assert.deepEqual(f.windows, [scope + "?view=notifications"]);
  for (const url of [
    "javascript:alert(1)", "https://evil.example", "//evil.example", "/other/",
    "./../outside", "./%2e%2E/outside", "./\\outside", "./x%2f..%2foutside", "./x%5c..%5coutside",
    "./\n../outside", scope + "#notifications",
  ]) {
    await f.click({ url });
    assert.equal(f.windows.at(-1), scope + "#notifications", url);
  }
});

function element() {
  const events = new Map();
  return {
    events, children: [], hidden: false, classList: { add() {} },
    setAttribute(name, value) { this[name] = value; },
    append(...nodes) { this.children.push(...nodes); },
    prepend(node) { this.children.unshift(node); },
    replaceChildren(...nodes) { this.children = nodes; },
    addEventListener(type, handler) { events.set(type, handler); },
  };
}

function pageFixture() {
  const ids = new Map();
  const documentEvents = new Map();
  const swEvents = new Map();
  const requests = [];
  const badges = [];
  const routes = [];
  let permissionRequests = 0;
  let unread = true;
  let subscription = null;
  const browserSubscription = {
    endpoint: "https://push.example/fixture",
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "fixture", auth: "fixture" } }; },
    async unsubscribe() { subscription = null; return true; },
  };
  const document = {
    visibilityState: "visible",
    getElementById(id) {
      if (!ids.has(id)) ids.set(id, element());
      return ids.get(id);
    },
    createElement: element,
    addEventListener(type, handler) { documentEvents.set(type, handler); },
    dispatchEvent(event) { routes.push(event.detail.viewName); },
  };
  const context = {
    document, URL, URLSearchParams, AbortController, Intl, Date, atob,
    location: new URL(scope + "?view=notifications"),
    history: { replaceState(state, title, url) { context.location = new URL(url); } },
    addEventListener() {},
    CustomEvent: class { constructor(type, { detail }) { this.type = type; this.detail = detail; } },
    PushManager: class {},
    Notification: {
      permission: "default",
      async requestPermission() {
        permissionRequests++;
        this.permission = "granted";
        return this.permission;
      },
    },
    navigator: {
      async setAppBadge(count) { badges.push(count); },
      async clearAppBadge() { badges.push(0); },
      serviceWorker: {
        addEventListener(type, handler) { swEvents.set(type, handler); },
        async getRegistration() {
          return {
            active: {},
            pushManager: {
              async getSubscription() { return subscription; },
              async subscribe(options) {
                assert.equal(options.userVisibleOnly, true);
                assert.equal(options.applicationServerKey.length, 2);
                subscription = browserSubscription;
                return subscription;
              },
            },
          };
        },
      },
    },
    async fetch(url, options) {
      const path = new URL(url).pathname;
      const auth = options.headers.Authorization;
      const body = options.body ? JSON.parse(options.body) : undefined;
      requests.push({ path, auth, method: options.method, body });
      if (auth === "Bearer fixture-family") return { ok: false, status: 403 };
      let data = { ok: true };
      if (path === "/v1/notifications") data = {
        items: [{ event_id: eventId, title: "作業", body: "テスト", occurred_at: "2026-12-08T00:00:00Z", read: !unread,
          ref: { href: "https://github.com/example/example", label: "参照" } }],
        unreadCount: Number(unread),
      };
      if (path === "/v1/notifications/read") unread = false;
      if (path === "/v1/config") data = { vapidPublicKey: "AAE" };
      if (path === "/v1/test") data = { ok: true, delivered: 1, failed: 0 };
      return { ok: true, async json() { return data; } };
    },
  };
  vm.createContext(context);
  for (const file of ["config.js", "page.js"]) vm.runInContext(read("features/notifications/" + file), context, { filename: file });
  return {
    context, requests, badges, routes, ids, documentEvents, swEvents,
    get permissionRequests() { return permissionRequests; },
    async settle() { await new Promise(setImmediate); },
    click(id) { return ids.get(id).events.get("click")(); },
  };
}

test("page integrates Firebase, the badge, displayed-item reads, and push navigation", async () => {
  const f = pageFixture();
  const api = f.context.PALURUNotifications;
  assert.equal(api.isLaunchTarget(), true);
  assert.equal(f.ids.get("notificationsStatus").textContent, undefined);
  api.setSession(null);
  assert.equal(f.ids.get("notificationsStatus").textContent, "ログインしてください");
  assert.equal(f.requests.length, 0);
  api.setSession(async () => ({ provider: "firebase", idToken: "fixture-owner" }));
  await f.settle();
  assert.equal(f.badges.at(-1), 1);
  assert.equal(f.permissionRequests, 0);
  assert.equal(f.requests[0].auth, "Bearer fixture-owner");
  f.swEvents.get("message")({ data: { type: "PALURU_NOTIFY_OPEN", url: route, event_id: eventId } });
  assert.deepEqual(f.routes, ["notifications"]);
  api.setActive(true);
  await f.settle();
  assert.equal(f.context.location.href, scope + "#notifications");
  assert.deepEqual(f.requests.find((request) => request.method === "POST")?.body, { event_ids: [eventId] });
  assert.equal(f.badges.at(-1), 0);
  const item = f.ids.get("notificationsList").children[0];
  assert.match(item.children[1].textContent, /9:00/);
  assert.equal(item.children.at(-1).href, "https://github.com/example/example");
  const count = f.requests.length;
  f.swEvents.get("message")({ data: { type: "PALURU_NOTIFY_PUSH", event_id: eventId } });
  await f.settle();
  f.documentEvents.get("visibilitychange")();
  await f.settle();
  assert.equal(f.requests.length, count + 2);
});

test("page only asks for push permission on user action and blocks non-owner actions", async () => {
  const f = pageFixture();
  const api = f.context.PALURUNotifications;
  api.setSession(async () => ({ provider: "firebase", idToken: "fixture-family" }));
  api.setActive(true);
  await f.settle();
  assert.equal(f.ids.get("notificationsStatus").textContent, "この端末では利用できません");
  assert.equal(f.ids.get("notificationsControls").hidden, true);
  await f.click("notificationsSubscribe");
  assert.equal(f.permissionRequests, 0);
  api.setSession(async () => ({ provider: "firebase", idToken: "fixture-owner" }));
  await f.settle();
  assert.equal(f.permissionRequests, 0);
  await f.click("notificationsSubscribe");
  assert.equal(f.permissionRequests, 1);
  assert.ok(f.requests.some((request) => request.path === "/v1/subscriptions" && request.method === "POST"));
  await f.click("notificationsSendTest");
  assert.ok(f.requests.some((request) => request.path === "/v1/test"));
  await f.click("notificationsReadAll");
  assert.ok(f.requests.some((request) => request.path === "/v1/notifications/read" && request.body?.all));
  await f.click("notificationsUnsubscribe");
  assert.ok(f.requests.some((request) => request.path === "/v1/subscriptions" && request.method === "DELETE"));
});

test("notification runtime is versioned and integrated with the existing PWA view", () => {
  const build = read("build.js").match(/BUILD_ID = "([^"]+)"/)[1];
  const html = read("index.html");
  assert.ok(sw.includes('importScripts("./build.js?v=' + build + '")'));
  for (const asset of ["config.js", "page.js", "view.css"]) {
    const path = "features/notifications/" + asset;
    assert.ok(html.includes("./" + path + "?v=" + build));
    assert.ok(sw.includes('versioned("' + path + '")'));
  }
  assert.match(html, /data-view="notifications"/);
  assert.ok(read("features/navigation/config.js").includes('view: "notifications", menu: true'));
  assert.ok(read("app.js").includes('firebaseAuthService?.getAuthEnvelope(false)'));
});
