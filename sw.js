importScripts("./build.js?v=v20270102-gardener-cards-v34");
const CACHE_NAME = `paruru-mini-${globalThis.BUILD_ID}`;
const versioned = (path) => `${path}?v=${globalThis.BUILD_ID}`;
const DEBUG = false;

const APP_SHELL_RUNTIME_ASSETS = [
  "./",
  "index.html",
  versioned("build.js"),
  versioned("style.css"),
  versioned("features/transport/diagnostics.js"),
  versioned("features/transport/read-v2-config.js"),
  versioned("features/transport/read-v2.js"),
  versioned("app.js"),
  versioned("features/match-videos/page.js"),
  versioned("features/match-videos/media.js"),
  versioned("features/match-videos/integration.js"),
  versioned("features/match-videos/view.css"),
  versioned("features/study/page.js"),
  versioned("features/study/view.css"),
  versioned("features/study-reward/page.js"),
  versioned("features/study-reward/admin.js"),
  versioned("features/study-reward/view.css"),
  versioned("features/family-health/page.js"),
  versioned("features/family-health/view.css"),
  versioned("features/family-works/page.js"),
  versioned("features/family-works/view.css"),
  versioned("features/finance/page.js"),
  versioned("features/finance/view.css"),
  versioned("features/daily-study/page.js"),
  versioned("features/daily-study/view.css"),
  versioned("features/daily-study/game.js"),
  versioned("features/daily-study/game.css"),
  versioned("features/daily-study/photo.js"),
  versioned("features/daily-study/photo.css"),
  versioned("features/family-schedules/page.js"),
  versioned("features/family-schedules/view.css"),
  versioned("features/shopping/supermarket-poc.js"),
  versioned("features/shopping/page.js"),
  versioned("features/shopping/view.css"),
  versioned("features/auth/firebase-auth.js"),
  versioned("features/auth/firebase-auth-runtime.js"),
  versioned("features/member-access/session.js"),
  versioned("features/member-access/page.js"),
  versioned("features/member-access/view.css"),
  versioned("features/ai-routines/page.js"),
  versioned("features/ai-routines/view.css"),
  versioned("features/navigation/config.js"),
  versioned("features/navigation/home-pins.js"),
  versioned("features/notifications/config.js"),
  versioned("features/notifications/page.js"),
  versioned("features/notifications/view.css"),
  versioned("features/nurse-okan/health-routine.js"),
  versioned("features/nurse-okan/nurse-okan.js"),
  versioned("features/popio-health/popio-health.js"),
  versioned("features/bus/config.js"),
  versioned("features/bus/bus.js"),
  versioned("features/bus/bus.css"),
  versioned("features/bus/journey.js"),
  versioned("features/bus/journey.css"),
  versioned("features/bus/hub.js"),
  versioned("features/bus/hub.css"),
  versioned("features/bus/home-route.js"),
  versioned("features/bus/home-route.css"),
  versioned("features/kaz-os/inbox.js"),
  versioned("features/kaz-os/location-history.js"),
  versioned("features/kaz-os/location-history.css"),
  versioned("features/kaz-os/personal.js"),
  versioned("features/kaz-os/personal.css"),
  versioned("features/kaz-os/navigation.js"),
  versioned("features/kaz-os/autonomous-work.js"),
  versioned("features/kaz-os/overview.js"),
  versioned("features/kaz-os/time-fit.js"),
  versioned("features/kaz-os/v3-component-data.js"),
  "manifest.json",
];

const STATIC_IMAGE_ASSETS = [
  versioned("assets/icons/favicon.png"),
  versioned("assets/icons/icon-192.png"),
  versioned("assets/icons/icon-512.png"),
  versioned("assets/icons/paw-menu.svg"),
  versioned("assets/icons/paw-close.svg"),
  versioned("assets/character/paluru/official/paruru_face.png"),
  versioned("assets/character/paluru/official/paruru_bust.png"),
  versioned("assets/character/paluru/official/paruru_stand.png"),
  versioned("assets/character/paluru/expressions/paruru_bust_normal.png"),
  versioned("assets/character/paluru/expressions/paruru_bust_smile.png"),
  versioned("assets/character/paluru/expressions/paruru_bust_angry.png"),
  versioned("assets/character/paluru/expressions/paruru_bust_sleepy.png"),
  versioned("assets/character/paluru/expressions/paruru_bust_happy.png"),
  versioned("assets/character/okan/expressions/okan_bust_gentle.png"),
];

self.addEventListener("install", (event) => {
  debugLog("[Paruru SW] install", globalThis.BUILD_ID);
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_IMAGE_ASSETS))
  );
});

self.addEventListener("activate", (event) => {
  debugLog("[Paruru SW] activate", globalThis.BUILD_ID);
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.map((key) => {
        if (key !== CACHE_NAME) {
          return caches.delete(key);
        }
        return Promise.resolve(false);
      }))
    )
      .then(() => warmAppShellCache())
      .then(() => self.clients.claim())
      .then(() => notifyTransportDiagnostic({
        action: "service_worker.update",
        classification: "none",
        backendStage: "ACTIVATED",
        outcome: "updated"
      }))
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    debugLog("[Paruru SW] SKIP_WAITING message");
    self.skipWaiting();
  }
});

const NOTIFICATION_LIST_URL = "./#notifications";
const NOTIFICATION_ICON = "assets/icons/icon-192.png";
const NOTIFICATION_ID = /^[A-Za-z0-9._:-]{8,160}$/;
const NOTIFICATION_CATEGORIES = new Set(["dev", "school", "home", "energy", "system", "approval"]);
const NOTIFICATION_STATUSES = new Set(["started", "completed", "failed", "needs_approval", "info"]);

function isInNotificationScope(url) {
  const scope = new URL(self.registration.scope);
  return url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
}

function notificationTarget(url) {
  if (typeof url === "string" && url.startsWith("./")
      && !/[\s\\]/u.test(url) && !/[\x00-\x1f\x7f]/.test(url)
      && !/%2f|%5c/i.test(url.split(/[?#]/, 1)[0])
      && isInNotificationScope(new URL(url, self.registration.scope))) return url;
  return NOTIFICATION_LIST_URL;
}

function notificationData(event) {
  try {
    const data = event.data?.json();
    if (typeof data?.event_id === "string" && NOTIFICATION_ID.test(data.event_id)
        && data.tag === data.event_id
        && NOTIFICATION_CATEGORIES.has(data.category) && NOTIFICATION_STATUSES.has(data.status)
        && typeof data.title === "string" && data.title.trim() && [...data.title].length <= 80
        && typeof data.body === "string" && [...data.body].length <= 200
        && notificationTarget(data.url) === data.url) return data;
  } catch (_) {}
  return { title: "PALURUからのお知らせ", body: "", event_id: "", url: NOTIFICATION_LIST_URL };
}

self.addEventListener("push", (event) => {
  const { title, body, event_id, url } = notificationData(event);
  event.waitUntil(Promise.all([
    self.registration.showNotification(title, {
      body, tag: event_id || "paluru-notification", icon: NOTIFICATION_ICON, badge: NOTIFICATION_ICON,
      data: { url, event_id },
    }),
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      clients.forEach((client) => client.postMessage({ type: "PALURU_NOTIFY_PUSH", event_id }));
    }),
  ]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = notificationTarget(event.notification.data?.url);
  const id = event.notification.data?.event_id;
  const event_id = typeof id === "string" && NOTIFICATION_ID.test(id) ? id : "";
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const client = clients.find((item) => {
      try { return isInNotificationScope(new URL(item.url)); } catch (_) { return false; }
    });
    if (client) {
      try {
        const focused = await client.focus();
        (focused || client).postMessage({ type: "PALURU_NOTIFY_OPEN", url, event_id });
        return;
      } catch (_) {}
    }
    await self.clients.openWindow(new URL(url, self.registration.scope).href);
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") {
    return;
  }

  // Bus owns freshness and explicit stale states. Never replay an API response from the PWA cache.
  if (["/api/bus/arrivals", "/api/bus/hub", "/api/bus/journey", "/v1/progress", "/api/kaz-os/progress"].includes(new URL(request.url).pathname)) {
    event.respondWith(fetch(request, { cache: "no-store" }));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, getAppShellFallbackUrl()));
    return;
  }

  if (isAppShellRequest(request)) {
    event.respondWith(networkFirst(request));
    return;
  }

  if (isImageRequest(request)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  event.respondWith(networkFirst(request));
});

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(CACHE_NAME);

  try {
    const response = await fetch(request, { cache: "no-store" });
    if (response && response.ok && isCacheableSameOrigin(request)) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request, { ignoreSearch: shouldIgnoreSearch(request) });
    if (cached) {
      await notifyTransportDiagnostic({
        action: "service_worker.cache",
        classification: "cache",
        backendStage: "NETWORK_FIRST_CACHE_HIT",
        outcome: "cache_fallback"
      });
      return cached;
    }

    if (fallbackUrl) {
      const fallback = await cache.match(fallbackUrl, { ignoreSearch: true });
      if (fallback) {
        await notifyTransportDiagnostic({
          action: "service_worker.cache",
          classification: "cache",
          backendStage: "NAVIGATION_FALLBACK",
          outcome: "cache_fallback"
        });
        return fallback;
      }
    }

    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }

  const response = await fetch(request);
  if (response && response.ok && isCacheableSameOrigin(request)) {
    await cache.put(request, response.clone());
  }
  return response;
}

async function warmAppShellCache() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.allSettled(APP_SHELL_RUNTIME_ASSETS.map(async (path) => {
    const request = new Request(new URL(path, self.registration.scope).toString(), {
      cache: "no-store",
    });
    const response = await fetch(request);
    if (response && response.ok) {
      await cache.put(request, response.clone());
    }
  }));
}

async function notifyTransportDiagnostic(detail) {
  try {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    clients.forEach((client) => client.postMessage({ type: "PALURU_TRANSPORT_DIAGNOSTIC", detail }));
  } catch (_) {
    // Diagnostics never change cache behavior.
  }
}

function debugLog(...args) {
  if (DEBUG) {
    console.log(...args);
  }
}

function getAppShellFallbackUrl() {
  return new URL("./", self.registration.scope).toString();
}

function isAppShellRequest(request) {
  const url = new URL(request.url);
  const pathname = url.pathname.toLowerCase();
  return (
    pathname.endsWith("/") ||
    pathname.endsWith(".html") ||
    pathname.endsWith(".js") ||
    pathname.endsWith(".css") ||
    pathname.endsWith(".json") ||
    pathname.endsWith("/manifest.webmanifest")
  );
}

function isImageRequest(request) {
  if (request.destination === "image") {
    return true;
  }

  const pathname = new URL(request.url).pathname.toLowerCase();
  return /\.(png|jpg|jpeg|webp|gif|svg|ico)$/.test(pathname);
}

function isCacheableSameOrigin(request) {
  return new URL(request.url).origin === self.location.origin;
}

function shouldIgnoreSearch(request) {
  const url = new URL(request.url);
  // Never satisfy a versioned script/style from a different release.
  // Navigation fallback is intentionally separate and retains offline support.
  return isAppShellRequest(request) && url.origin === self.location.origin && !url.searchParams.has("v");
}




