export const OWNER = "owner";
export const SCAN_LIMIT = 200;
export const NOTIFICATIONS_URL = "./#notifications";
const EVENT_ID = /^[A-Za-z0-9._:-]{8,160}$/;
const CATEGORIES = new Set(["dev", "school", "home", "energy", "system", "approval"]);
const STATUSES = new Set(["started", "completed", "failed", "needs_approval", "info"]);
const PUSH_SERVICE_HOSTS = new Set([
  "fcm.googleapis.com", "updates.push.services.mozilla.com", "push.services.mozilla.com", "web.push.apple.com",
]);
const WINDOWS_PUSH_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+notify\.windows\.com$/;
const RELATIVE_URL_BASE = new URL("https://paluru.invalid/pwa/");
const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value, max, allowEmpty = false) {
  return typeof value === "string" && (allowEmpty || Boolean(value.trim())) && [...value].length <= max;
}

function validTimestamp(value) {
  if (typeof value !== "string") return false;
  const parts = TIMESTAMP.exec(value);
  if (!parts) return false;
  const [year, month, day, hour, minute, second] = parts.slice(1, 7).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= monthDays[month - 1]
    && hour < 24 && minute < 60 && second < 60 && Number.isFinite(Date.parse(value));
}

function validRelativeUrl(value) {
  if (typeof value !== "string" || value.length > 2048 || !value.startsWith("./")
      || /[\s\\]/u.test(value) || /[\x00-\x1f\x7f]/.test(value)
      || /%2f|%5c/i.test(value.split(/[?#]/, 1)[0])) return false;
  const url = new URL(value, RELATIVE_URL_BASE);
  return url.origin === RELATIVE_URL_BASE.origin && url.pathname.startsWith(RELATIVE_URL_BASE.pathname);
}

export function validEventId(value) {
  return typeof value === "string" && EVENT_ID.test(value);
}

export function parseEvent(value) {
  if (!record(value)) return null;
  const { event_id, category, status, title, body, occurred_at, target, url, source, ref } = value;
  if (!validEventId(event_id) || !CATEGORIES.has(category) || !STATUSES.has(status)
      || !text(title, 80) || !text(body, 200, true) || !validTimestamp(occurred_at)
      || !record(target) || target.member !== OWNER || !validRelativeUrl(url) || !text(source, 40)) return null;
  const event = { event_id, category, status, title, body, occurred_at, target: { member: OWNER }, url, source };
  if (ref !== undefined) {
    if (!record(ref) || !text(ref.label, 40) || typeof ref.href !== "string"
        || !ref.href.startsWith("https://github.com/") || ref.href.length > 2048
        || /[\s\\]/u.test(ref.href) || /[\x00-\x1f\x7f]/.test(ref.href)) return null;
    event.ref = { label: ref.label, href: ref.href };
  }
  return event;
}

export function validEndpoint(endpoint) {
  if (typeof endpoint !== "string" || endpoint.length > 2048 || !endpoint.startsWith("https://")
      || /[\s\\]/u.test(endpoint) || /[\x00-\x1f\x7f]/.test(endpoint)) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

export function validPushEndpoint(endpoint) {
  if (!validEndpoint(endpoint)) return false;
  // Require a literal DNS authority because the push client receives the original URL.
  const authority = /^https:\/\/([a-z0-9.-]+)(?::443)?(?:[/?]|$)/i.exec(endpoint);
  if (!authority) return false;
  const hostname = authority[1].toLowerCase();
  return PUSH_SERVICE_HOSTS.has(hostname) || WINDOWS_PUSH_HOST.test(hostname);
}

function validPushKey(value, byteLength) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value) || value.length !== Math.ceil(byteLength * 4 / 3)) return false;
  const bytes = Buffer.from(value, "base64url");
  return bytes.length === byteLength && bytes.toString("base64url") === value && (byteLength !== 65 || bytes[0] === 4);
}

export function parseSubscription(value) {
  const subscription = value?.subscription;
  const { endpoint, keys } = subscription || {};
  if (!record(value) || !record(subscription) || !validPushEndpoint(endpoint) || !record(keys)
      || !validPushKey(keys.p256dh, 65) || !validPushKey(keys.auth, 16)) return null;
  const deviceLabel = value.deviceLabel ?? "";
  if (!text(deviceLabel, 80, true)) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, deviceLabel };
}
