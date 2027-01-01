import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import { createApp } from "../app.js";
import { createFirebaseVerifier } from "../auth.js";
import { parseEvent } from "../contracts.js";

const ORIGIN = "https://paluru.example";
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/fixture";
const OWNER = "owner@example.test";
const INGEST = "fixture-ingest";
const AUTH = "fixture-owner";
const TEST_DATE = "2026-12-08T12:30:00+09:00";
const key = "subscriptions/owner/" + createHash("sha256").update(ENDPOINT).digest("hex") + ".json";

function event(fields = {}) {
  return {
    event_id: "dispatch:001", category: "dev", status: "started", title: "作業開始", body: "テスト用",
    occurred_at: TEST_DATE, target: { member: "owner" }, url: "./#notifications", source: "kurando",
    ref: { label: "Issue", href: "https://github.com/example/example/issues/1" },
    ...fields,
  };
}

function subscription(endpoint = ENDPOINT) {
  return {
    subscription: {
      endpoint,
      keys: { p256dh: Buffer.concat([Buffer.of(4), Buffer.alloc(64, 1)]).toString("base64url"), auth: Buffer.alloc(16).toString("base64url") },
    },
    deviceLabel: "test-device",
  };
}

function makeStore() {
  const values = new Map();
  let generation = 0;
  return {
    async create(key, value) {
      if (values.has(key)) return false;
      values.set(key, { value: structuredClone(value), version: ++generation });
      return true;
    },
    async put(key, value) { values.set(key, { value: structuredClone(value), version: ++generation }); },
    async get(key) { return structuredClone(values.get(key)?.value ?? null); },
    async getVersioned(key) { return structuredClone(values.get(key) ?? null); },
    async remove(key, version) {
      return (version === undefined || values.get(key)?.version === version) && values.delete(key);
    },
    async list(prefix, limit) {
      return [...values.keys()].filter((key) => key.startsWith(prefix)).sort().slice(0, limit);
    },
  };
}

function fixture(options = {}) {
  const store = options.store || makeStore();
  const sends = [];
  const logs = [];
  const handle = createApp({
    now: options.now,
    store, ownerEmail: OWNER, ingestToken: INGEST, allowedOrigins: [ORIGIN], vapidPublicKey: "fixture-public",
    verifyFirebase: async (token) => {
      if (token === "invalid") throw new Error("verifier details");
      return {
        email: token === "wrong-email" ? "other@example.test" : OWNER.toUpperCase(),
        email_verified: token === "unverified" ? "true" : true,
        firebase: { sign_in_provider: token === "wrong-provider" ? "password" : "google.com" },
      };
    },
    sendPush: async (subscription, payload, pushOptions) => {
      sends.push({ subscription, payload: JSON.parse(payload), pushOptions });
      return options.sendPush ? options.sendPush(subscription) : { statusCode: 201 };
    },
    log: (entry) => logs.push(entry),
  });
  async function request(method, url, body, { token, origin, headers = {} } = {}) {
    const request = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(request, {
      method, url,
      headers: {
        ...(token === undefined ? {} : { authorization: "Bearer " + token }),
        ...(origin === undefined ? {} : { origin }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
    });
    const responseHeaders = {};
    let statusCode;
    let json;
    const response = {
      setHeader(name, value) { responseHeaders[name.toLowerCase()] = value; },
      writeHead(code, headers = {}) {
        statusCode = code;
        for (const [name, value] of Object.entries(headers)) this.setHeader(name, value);
        return this;
      },
      end(body) { json = body === undefined ? undefined : JSON.parse(body); },
    };
    await handle(request, response);
    return { statusCode, json, headers: responseHeaders };
  }
  return {
    store, sends, logs, request,
    ingest: (body) => request("POST", "/v1/events", body, { token: INGEST }),
    list: (query = "") => request("GET", "/v1/notifications" + query, undefined, { token: AUTH }),
    subscribe: (body = subscription()) => request("POST", "/v1/subscriptions", body, {
      token: AUTH, headers: { "user-agent": "x".repeat(180) },
    }),
    mark: (body) => request("POST", "/v1/notifications/read", body, { token: AUTH }),
  };
}

test("validates the event contract and drops unknown fields, including nested fields", async () => {
  const f = fixture();
  const valid = event({ extra: true, ref: { ...event().ref, extra: true }, target: { member: "owner", extra: true } });
  assert.deepEqual(parseEvent(valid), event());
  assert.ok(parseEvent(event({ title: "🔔".repeat(80), body: "" })));
  for (const fields of [
    { event_id: "../escape" }, { event_id: "too-few" }, { category: "other" }, { status: "new" },
    { title: "🔔".repeat(81) }, { body: "a".repeat(201) }, { source: "a".repeat(41) },
    { occurred_at: "2026-02-29T01:00:00Z" }, { occurred_at: "2026-12-08T24:00:00Z" },
    { occurred_at: "2026-12-08T12:30:00" }, { target: { member: "family" } },
    { url: "https://evil.example/" }, { url: "//evil.example/" }, { url: "./../outside" },
    { url: "./%2E%2E/outside" }, { url: "./%2foutside" }, { url: "./\\outside" },
    { ref: null }, { ref: { label: "Issue", href: "https://github.com.evil.example/a" } },
    { ref: { label: "a".repeat(41), href: "https://github.com/a" } },
  ]) assert.equal(parseEvent(event(fields)), null, JSON.stringify(fields));
  assert.equal((await f.ingest(event({ status: "bad" }))).statusCode, 400);
  assert.equal((await f.ingest({ unknown: "x".repeat(20_000) })).statusCode, 413);
  assert.equal((await f.ingest(valid)).json.delivered, 0);
  assert.deepEqual(await f.store.get("events/dispatch:001.json"), event());
  assert.deepEqual(await f.store.get("deliveries/dispatch:001.json"), []);
});

test("concurrent duplicate IDs send once and keep the originally stored event", async () => {
  const f = fixture();
  const reply = await f.subscribe();
  assert.deepEqual(reply.json, { ok: true });
  assert.equal((await f.store.get(key)).userAgent.length, 160);
  const results = await Promise.all([f.ingest(event()), f.ingest(event())]);
  assert.deepEqual(results.map(({ json }) => json.duplicate).sort(), [false, true]);
  assert.equal(f.sends.length, 1);
  assert.deepEqual(f.sends[0].pushOptions, { TTL: 86400, urgency: "normal" });
  assert.deepEqual(f.sends[0].payload, {
    event_id: "dispatch:001", title: "作業開始", body: "テスト用", url: "./#notifications",
    category: "dev", status: "started", tag: "dispatch:001",
  });
  assert.equal((await f.ingest(event({ occurred_at: "2027-01-01T00:00:00Z" }))).json.duplicate, true);
  assert.ok(f.logs.some(({ status }) => status === "duplicate"));
  assert.ok(!JSON.stringify(f.logs).includes("dispatch:001"));
  assert.equal((await f.list()).json.items.length, 1);
  assert.equal((await f.list()).json.items[0].occurred_at, TEST_DATE);
});

test("home pushes expire 10 minutes after the event, however late they are sent", async () => {
  const at = Date.parse(TEST_DATE);
  for (const [ageMs, TTL] of [[0, 600], [2_500, 597], [599_000, 1], [599_500, null], [3_600_000, null], [-3_600_000, 600]]) {
    const f = fixture({ now: () => at + ageMs });
    await f.subscribe();
    const { json } = await f.ingest(event({ category: "home", status: "info" }));
    assert.deepEqual(f.sends.map(({ pushOptions }) => pushOptions), TTL === null ? [] : [{ TTL, urgency: "high" }], String(ageMs));
    assert.deepEqual([json.ok, json.delivered, json.failed], [true, TTL === null ? 0 : 1, 0]);
    assert.equal((await f.list()).json.items.length, 1);
  }
});

test("old events of other categories and invalid times keep their existing handling", async () => {
  const f = fixture({ now: () => Date.parse(TEST_DATE) + 3_600_000 });
  await f.subscribe();
  assert.equal((await f.ingest(event({ category: "home", occurred_at: "2026-12-24 09:00" }))).statusCode, 400);
  await f.ingest(event());
  assert.deepEqual(f.sends.map(({ pushOptions }) => pushOptions), [{ TTL: 86400, urgency: "normal" }]);
});

test("a failed index write can be repaired without resending the event", async () => {
  const store = makeStore();
  const create = store.create;
  let fail = true;
  store.create = (key, value) => {
    if (fail && key.startsWith("event-order/")) throw new Error("storage details");
    return create(key, value);
  };
  const f = fixture({ store });
  await f.subscribe();
  assert.equal((await f.ingest(event())).statusCode, 500);
  fail = false;
  assert.equal((await f.ingest(event())).json.duplicate, true);
  assert.equal((await f.list()).json.unreadCount, 1);
  assert.equal(f.sends.length, 0);
  assert.deepEqual(f.logs[0], { status: "internal_error", statusCode: 500 });
});

test("410 removes the subscription and stores only allowlisted delivery fields", async () => {
  const f = fixture({
    sendPush: async () => { throw Object.assign(new Error("provider response"), { statusCode: 410, body: "private" }); },
  });
  await f.subscribe();
  const reply = await f.ingest(event({ status: "needs_approval" }));
  assert.deepEqual(reply.json, { ok: true, event_id: "dispatch:001", duplicate: false, delivered: 0, failed: 1, removed: 1 });
  assert.equal(f.sends[0].pushOptions.urgency, "high");
  assert.equal(await f.store.get(key), null);
  const [delivery] = await f.store.get("deliveries/dispatch:001.json");
  assert.deepEqual(delivery, {
    subscriptionId: key.split("/").at(-1).slice(0, -5),
    statusCode: 410, ok: false, error: "PUSH_REJECTED", at: delivery.at,
  });
  assert.ok(Number.isFinite(Date.parse(delivery.at)));
  const [{ correlationId }] = f.logs;
  assert.match(correlationId, /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/);
  assert.deepEqual(f.logs, [{ correlationId, status: "needs_approval", delivered: 0, failed: 1, removed: 1 }]);
});

test("cleanup does not delete a newer registration at the same endpoint", async () => {
  const store = makeStore();
  const f = fixture({
    store,
    sendPush: async () => {
      const old = await store.get(key);
      await store.put(key, { ...old, deviceLabel: "re-registered" });
      return { statusCode: 410 };
    },
  });
  await f.subscribe();
  assert.equal((await f.ingest(event())).json.removed, 0);
  assert.equal((await store.get(key)).deviceLabel, "re-registered");
});

test("registration allows only supported push service authorities", async () => {
  const f = fixture();
  for (const endpoint of [
    "https://push.example/fixture",
    "http://fcm.googleapis.com/fixture",
    "https://fcm.googleapis.com:8443/fixture",
    "https://user:pass@fcm.googleapis.com/fixture",
    "https://@fcm.googleapis.com/fixture",
    "https://fcm.googleapis.com/fixture#fragment",
    "https://127.0.0.1/fixture",
    "https://[::1]/fixture",
    "https://fcm.googleapis.com.example/fixture",
    "https://example.notify.windows.com.example/fixture",
    "https://example-notify.windows.com/fixture",
    "https://notify.windows.com/fixture",
  ]) {
    const reply = await f.subscribe(subscription(endpoint));
    assert.equal(reply.statusCode, 400, endpoint);
    assert.deepEqual(reply.json, { ok: false, code: "INVALID_REQUEST" });
  }
  assert.deepEqual(await f.store.list("subscriptions/owner/"), []);

  for (const endpoint of [
    ENDPOINT,
    "https://updates.push.services.mozilla.com/fixture",
    "https://push.services.mozilla.com/fixture",
    "https://WEB.PUSH.APPLE.COM:443/fixture",
    "https://wns-region.notify.windows.com/fixture",
  ]) {
    assert.equal((await f.subscribe(subscription(endpoint))).statusCode, 200, endpoint);
  }
});

test("subscription validation rejects invalid keys and DELETE is idempotent", async () => {
  const f = fixture();
  const badKeys = subscription();
  badKeys.subscription.keys.p256dh = "abc";
  assert.equal((await f.subscribe(badKeys)).statusCode, 400);
  await f.subscribe();
  for (let i = 0; i < 2; i++) {
    const reply = await f.request("DELETE", "/v1/subscriptions", { endpoint: ENDPOINT }, { token: AUTH });
    assert.equal(reply.statusCode, 200);
    assert.equal(await f.store.get(key), null);
  }
});

test("legacy endpoints are skipped and logged without personal fields, but can still be removed", async () => {
  const f = fixture();
  const endpoint = "https://push.example/legacy-fixture";
  const legacyKey = "subscriptions/owner/" + createHash("sha256").update(endpoint).digest("hex") + ".json";
  const legacy = subscription(endpoint).subscription;
  await f.store.put(legacyKey, legacy);
  await f.subscribe();

  const { json } = await f.ingest(event());
  assert.deepEqual(json, { ok: true, event_id: "dispatch:001", duplicate: false, delivered: 1, failed: 0, removed: 0 });
  assert.deepEqual(f.sends.map(({ subscription }) => subscription.endpoint), [ENDPOINT]);
  assert.equal((await f.store.get("deliveries/dispatch:001.json")).length, 1);
  assert.deepEqual(await f.store.get(legacyKey), legacy);
  const [{ correlationId }] = f.logs;
  assert.match(correlationId, /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/);
  assert.deepEqual(f.logs, [
    { correlationId, status: "push_endpoint_skipped" },
    { correlationId, status: "started", delivered: 1, failed: 0, removed: 0 },
  ]);

  assert.equal((await f.request("DELETE", "/v1/subscriptions", { endpoint }, { token: AUTH })).statusCode, 200);
  assert.equal(await f.store.get(legacyKey), null);
});

test("normal and all-read actions update unread totals independently of display limit", async () => {
  const f = fixture();
  await f.ingest(event());
  await f.ingest(event({ event_id: "dispatch:002", occurred_at: "2026-12-08T07:00:00Z", ref: undefined }));
  const initial = (await f.list("?limit=1")).json;
  assert.equal(initial.unreadCount, 2);
  assert.equal(initial.items[0].event_id, "dispatch:002");
  assert.equal(initial.items[0].read, false);
  assert.equal(initial.items[0].source, undefined);
  assert.equal((await f.mark({ all: true, event_ids: ["dispatch:002"] })).statusCode, 400);
  assert.equal((await f.mark({ event_ids: ["dispatch:002", "dispatch:002", "not-created"] })).statusCode, 200);
  assert.equal(await f.store.get("reads/owner/not-created.json"), null);
  const marked = (await f.list()).json;
  assert.deepEqual(marked.items.map(({ read }) => read), [true, false]);
  assert.equal(marked.unreadCount, 1);
  assert.equal((await f.mark({ all: true })).statusCode, 200);
  assert.equal((await f.list()).json.unreadCount, 0);
});

test("the newest 200 events are indexed by time independently of event ID or arrival order", async () => {
  const f = fixture();
  for (let i = 201; i >= 0; i--) {
    const result = await f.ingest(event({
      event_id: "opaque:" + String(999 - i),
      occurred_at: new Date(Date.parse(TEST_DATE) + i * 1000).toISOString(),
    }));
    assert.equal(result.statusCode, 200);
  }
  const data = (await f.list("?limit=200")).json;
  assert.equal(data.unreadCount, 200);
  assert.equal(data.items.length, 200);
  assert.equal(data.items[0].event_id, "opaque:798");
  assert.equal(data.items.at(-1).event_id, "opaque:997");
  assert.equal((await f.list("?limit=201")).statusCode, 400);
});

test("separates ingest and Firebase owner authorization and refuses invalid claims", async () => {
  const f = fixture();
  assert.equal((await f.request("POST", "/v1/events", event(), { token: AUTH })).statusCode, 401);
  assert.equal((await f.request("POST", "/v1/events", event(), { token: INGEST + "x" })).statusCode, 401);
  assert.equal((await f.request("POST", "/v1/events", event(), { token: INGEST.slice(0, -1) + "x" })).statusCode, 401);
  for (const path of ["/v1/subscriptions", "/v1/test", "/v1/notifications/read"]) {
    assert.equal((await f.request("POST", path, {}, { token: "invalid" })).statusCode, 401);
    assert.equal((await f.request("POST", path, {}, { token: "wrong-email" })).statusCode, 403);
  }
  assert.equal((await f.request("GET", "/v1/notifications")).statusCode, 401);
  for (const token of ["unverified", "wrong-provider"]) {
    assert.equal((await f.request("GET", "/v1/notifications", undefined, { token })).statusCode, 403);
  }
  assert.equal((await f.list()).statusCode, 200);
  assert.equal(f.logs.length, 0);
});

test("Firebase verifier pins its JWKS, issuer, audience, RS256 and required expiry", async () => {
  const jwks = {};
  const verify = createFirebaseVerifier({
    projectId: "project-test",
    createRemoteJWKSet(url) {
      assert.equal(url.href, "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
      return jwks;
    },
    async jwtVerify(token, keys, options) {
      assert.equal(token, AUTH);
      assert.equal(keys, jwks);
      assert.deepEqual(options, {
        issuer: "https://securetoken.google.com/project-test", audience: "project-test",
        algorithms: ["RS256"], requiredClaims: ["exp"],
      });
      return { payload: { email: OWNER } };
    },
  });
  assert.deepEqual(await verify(AUTH), { email: OWNER });
});

test("CORS allows only listed origins and keeps public routes available without an Origin", async () => {
  const f = fixture();
  const preflight = await f.request("OPTIONS", "/v1/subscriptions", undefined, { origin: ORIGIN });
  assert.equal(preflight.statusCode, 204);
  assert.equal(preflight.headers["access-control-allow-origin"], ORIGIN);
  assert.match(preflight.headers["access-control-allow-methods"], /DELETE/);
  assert.match(preflight.headers["access-control-allow-headers"], /Authorization/);
  for (const method of ["GET", "OPTIONS"]) {
    const denied = await f.request(method, "/v1/config", undefined, { origin: ORIGIN + ".evil.example" });
    assert.equal(denied.statusCode, 403);
    assert.equal(denied.headers["access-control-allow-origin"], undefined);
    assert.equal(denied.headers.vary, "Origin");
  }
  assert.equal((await f.request("GET", "/v1/config", undefined, { origin: "" })).statusCode, 403);
  assert.deepEqual((await f.request("GET", "/health")).json, { status: "ok" });
  assert.deepEqual((await f.request("GET", "/v1/config", undefined, { origin: ORIGIN })).json, { vapidPublicKey: "fixture-public" });
  assert.equal((await f.request("GET", "/v1/notifications", undefined, { token: AUTH })).headers["cache-control"], "no-store");
});

test("the owner test endpoint persists a system event using the PWA notification route", async () => {
  const f = fixture();
  await f.subscribe();
  const { json } = await f.request("POST", "/v1/test", undefined, { token: AUTH });
  assert.match(json.event_id, /^test-\d+-[0-9a-f]+$/);
  assert.equal(json.delivered, 1);
  assert.equal(f.sends[0].payload.url, "./#notifications");
  assert.equal(f.sends[0].payload.category, "system");
  assert.equal(f.sends[0].payload.status, "info");
  assert.equal((await f.list()).json.items[0].event_id, json.event_id);
});
