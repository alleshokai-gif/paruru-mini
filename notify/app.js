import { createHash, randomBytes, randomUUID } from "node:crypto";
import { bearerToken, createMemberResolver, verifyIngestToken } from "./auth.js";
import {
  NOTIFICATIONS_URL, SCAN_LIMIT, parseEvent, parseSubscription, validEndpoint, validEventId, validPushEndpoint,
} from "./contracts.js";

const MAX_BODY_BYTES = 16 * 1024;
const DEFAULT_LIMIT = 30;
const DEFAULT_TTL_SECONDS = 86400;
const HOME_FRESH_SECONDS = 600;
const EVENT_ORDER_PREFIX = "event-order/";
const INVERSE_TIME_BASE = 8_640_000_000_000_000;
const eventKey = (id) => "events/" + id + ".json";
const readKey = (member, id) => "reads/" + member + "/" + id + ".json";
const subscriptionPrefix = (member) => "subscriptions/" + member + "/";
const subscriptionKey = (member, endpoint) =>
  subscriptionPrefix(member) + createHash("sha256").update(endpoint).digest("hex") + ".json";

class RequestError extends Error {
  constructor(statusCode, code) {
    super(code);
    this.statusCode = statusCode;
  }
}

function badRequest() {
  throw new RequestError(400, "INVALID_REQUEST");
}

async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] || "")) {
    throw new RequestError(415, "JSON_REQUIRED");
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      request.resume();
      throw new RequestError(413, "REQUEST_TOO_LARGE");
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return badRequest();
  }
}

function listLimit(url) {
  const raw = url.searchParams.get("limit");
  if (raw === null) return DEFAULT_LIMIT;
  if (!/^[1-9]\d{0,2}$/.test(raw) || Number(raw) > SCAN_LIMIT) return badRequest();
  return Number(raw);
}

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

function indexKey(event) {
  const order = String(INVERSE_TIME_BASE - Date.parse(event.occurred_at)).padStart(16, "0");
  return EVENT_ORDER_PREFIX + order + "/" + event.event_id + ".json";
}

function pushStatus(value) {
  const status = value?.statusCode;
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : null;
}

async function deliver(store, sendPush, key, payload, options, logSkippedEndpoint) {
  const subscription = await store.getVersioned(key);
  if (!subscription) return null;
  const { endpoint, keys } = subscription.value ?? {};
  if (!validPushEndpoint(endpoint)) {
    logSkippedEndpoint();
    return null;
  }
  let statusCode;
  try {
    statusCode = pushStatus(await sendPush({ endpoint, keys }, payload, options));
  } catch (error) {
    statusCode = pushStatus(error);
  }
  const ok = statusCode >= 200 && statusCode < 300;
  const result = { subscriptionId: key.split("/").at(-1).slice(0, -5), statusCode, ok, at: new Date().toISOString() };
  if (!ok) result.error = statusCode ? "PUSH_REJECTED" : "PUSH_UNAVAILABLE";
  return { result, key, version: subscription.version };
}

export function createApp({
  store, sendPush, verifyFirebase, ownerEmail, ingestToken, vapidPublicKey, allowedOrigins,
  log = (entry) => console.log(JSON.stringify(entry)), now = Date.now,
}) {
  const resolveMember = createMemberResolver(ownerEmail);
  const origins = new Set(allowedOrigins);

  async function ingest(event) {
    const { event_id, category, status, title, body, url } = event;
    const correlationId = randomUUID();
    const key = eventKey(event_id);
    const created = await store.create(key, event);
    // Retrying an event can repair its list entry without sending another push.
    const stored = created ? event : await store.get(key);
    await store.create(indexKey(stored), { event_id });
    const result = { ok: true, event_id, duplicate: !created, delivered: 0, failed: 0, removed: 0 };
    if (created) {
      const payload = JSON.stringify({ event_id, title, body, url, category, status, tag: event_id });
      const home = category === "home";
      const urgency = home || ["failed", "needs_approval"].includes(status) ? "high" : "normal";
      const subscriptions = await store.list(subscriptionPrefix(event.target.member));
      // Home events (arrival/exit) expire 10 minutes after they happened, not after this send.
      const TTL = home
        ? Math.min(HOME_FRESH_SECONDS, Math.floor(HOME_FRESH_SECONDS - (now() - Date.parse(event.occurred_at)) / 1000))
        : DEFAULT_TTL_SECONDS;
      const options = { TTL, urgency };
      const keys = TTL >= 1 ? subscriptions : [];
      const logSkippedEndpoint = () => log({ correlationId, status: "push_endpoint_skipped" });
      const attempts = (await Promise.all(keys.map((key) =>
        deliver(store, sendPush, key, payload, options, logSkippedEndpoint)))).filter(Boolean);
      await store.put("deliveries/" + event_id + ".json", attempts.map((attempt) => attempt.result));
      const cleanup = await Promise.allSettled(attempts
        .filter(({ result }) => [404, 410].includes(result.statusCode))
        .map(({ key, version }) => store.remove(key, version)));
      result.delivered = attempts.filter(({ result }) => result.ok).length;
      result.failed = attempts.length - result.delivered;
      result.removed = cleanup.filter((outcome) => outcome.status === "fulfilled" && outcome.value).length;
      if (cleanup.some((outcome) => outcome.status === "rejected")) {
        log({ correlationId, status: "cleanup_failed", statusCode: 500 });
      }
    }
    log({ correlationId, status: created ? status : "duplicate", delivered: result.delivered, failed: result.failed, removed: result.removed });
    return result;
  }

  async function recentIds() {
    const orderedKeys = await store.list(EVENT_ORDER_PREFIX, SCAN_LIMIT);
    return orderedKeys.map((key) => key.split("/").at(-1).slice(0, -5));
  }

  async function listNotifications(member, limit) {
    const ids = await recentIds();
    const markers = await Promise.all(ids.map((id) => store.get(readKey(member, id))));
    const events = await Promise.all(ids.slice(0, limit).map((id) => store.get(eventKey(id))));
    const items = events.map(({ event_id, category, status, title, body, occurred_at, url, ref }, index) =>
      ({ event_id, category, status, title, body, occurred_at, url, ref, read: Boolean(markers[index]) }));
    return { items, unreadCount: markers.filter((marker) => !marker).length };
  }

  async function markRead(member, body) {
    const { all, event_ids } = body || {};
    if (all === true && event_ids === undefined) {
      const ids = await recentIds();
      await Promise.all(ids.map((id) => store.create(readKey(member, id), {})));
      return { ok: true };
    }
    if (all !== undefined || !Array.isArray(event_ids) || event_ids.length < 1
        || event_ids.length > SCAN_LIMIT || !event_ids.every(validEventId)) return badRequest();
    await Promise.all([...new Set(event_ids)].map(async (id) => {
      if (await store.get(eventKey(id))) await store.create(readKey(member, id), {});
    }));
    return { ok: true };
  }

  async function authenticate(request) {
    const token = bearerToken(request.headers.authorization);
    if (!token) throw new RequestError(401, "UNAUTHORIZED");
    let claims;
    try {
      claims = await verifyFirebase(token);
    } catch {
      throw new RequestError(401, "UNAUTHORIZED");
    }
    const member = resolveMember(claims);
    if (!member) throw new RequestError(403, "FORBIDDEN");
    return member;
  }

  async function route(request) {
    const url = new URL(request.url, "http://localhost");
    const action = request.method + " " + url.pathname;
    switch (action) {
      case "GET /health":
        return { status: "ok" };
      case "GET /v1/config":
        return { vapidPublicKey };
      case "POST /v1/events": {
        if (!verifyIngestToken(bearerToken(request.headers.authorization), ingestToken)) {
          throw new RequestError(401, "UNAUTHORIZED");
        }
        const event = parseEvent(await readJson(request));
        if (!event) return badRequest();
        return ingest(event);
      }
      case "POST /v1/subscriptions": {
        const member = await authenticate(request);
        const subscription = parseSubscription(await readJson(request));
        if (!subscription) return badRequest();
        const key = subscriptionKey(member, subscription.endpoint);
        const existing = await store.get(key);
        await store.put(key, {
          ...subscription,
          createdAt: existing?.createdAt || new Date().toISOString(),
          userAgent: String(request.headers["user-agent"] || "").slice(0, 160),
        });
        return { ok: true };
      }
      case "DELETE /v1/subscriptions": {
        const member = await authenticate(request);
        const { endpoint } = (await readJson(request)) || {};
        if (!validEndpoint(endpoint)) return badRequest();
        await store.remove(subscriptionKey(member, endpoint));
        return { ok: true };
      }
      case "GET /v1/notifications":
        return listNotifications(await authenticate(request), listLimit(url));
      case "POST /v1/notifications/read":
        return markRead(await authenticate(request), await readJson(request));
      case "POST /v1/test": {
        const member = await authenticate(request);
        return ingest({
          event_id: "test-" + Date.now() + "-" + randomBytes(8).toString("hex"),
          category: "system", status: "info", title: "PALURUのテスト通知",
          body: "タップすると通知一覧が開きます。", occurred_at: new Date().toISOString(),
          target: { member }, url: NOTIFICATIONS_URL, source: "paluru-notify",
        });
      }
      default:
        throw new RequestError(404, "NOT_FOUND");
    }
  }

  return async function handle(request, response) {
    const origin = request.headers.origin;
    response.setHeader("Vary", "Origin");
    if (origin !== undefined && !origins.has(origin)) {
      sendJson(response, 403, { ok: false, code: "FORBIDDEN_ORIGIN" });
      return;
    }
    if (origin !== undefined) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    }
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    try {
      sendJson(response, 200, await route(request));
    } catch (error) {
      if (error instanceof RequestError) {
        sendJson(response, error.statusCode, { ok: false, code: error.message });
        return;
      }
      log({ status: "internal_error", statusCode: 500 });
      sendJson(response, 500, { ok: false, code: "INTERNAL_ERROR" });
    }
  };
}
