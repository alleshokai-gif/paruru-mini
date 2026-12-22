(function (root) {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const shortcut = byId("notificationsShortcut");
  const badge = byId("notificationsBadge");
  const status = byId("notificationsStatus");
  const controls = byId("notificationsControls");
  const deviceStatus = byId("notificationsDeviceStatus");
  const actionStatus = byId("notificationsActionStatus");
  const subscribe = byId("notificationsSubscribe");
  const unsubscribe = byId("notificationsUnsubscribe");
  const sendTest = byId("notificationsSendTest");
  const readAll = byId("notificationsReadAll");
  const list = byId("notificationsList");
  const tokyoTime = new Intl.DateTimeFormat("ja-JP", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tokyo",
  });
  const sw = navigator.serviceWorker;
  const viewName = "notifications";
  const viewHash = "#" + viewName;
  let active = false;
  let session = null;

  function isLaunchTarget() {
    return root.location.hash === viewHash || new URLSearchParams(root.location.search).get("view") === viewName;
  }

  function requestView() {
    document.dispatchEvent(new CustomEvent("paruru:view-request", { detail: { viewName } }));
  }

  async function api(current, path, method = "GET", body) {
    const signal = current.controller.signal;
    signal.throwIfAborted();
    const auth = await current.getAuth();
    if (auth?.provider !== "firebase" || !auth.idToken) throw new HttpError(401);
    const headers = { Authorization: "Bearer " + auth.idToken };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(root.PALURU_NOTIFY_CONFIG.baseUrl + path, {
      method, headers, signal, cache: "no-store",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new HttpError(response.status);
    return response.json();
  }

  class HttpError extends Error {
    constructor(statusCode) {
      super("NOTIFY_REQUEST_FAILED");
      this.statusCode = statusCode;
    }
  }

  function showBadge(count) {
    badge.textContent = count ? String(count) : "";
    badge.hidden = count === 0;
    shortcut.setAttribute("aria-label", count ? "通知、未読" + count + "件" : "通知");
    try {
      const operation = count === 0 && navigator.clearAppBadge ? navigator.clearAppBadge() : navigator.setAppBadge?.(count);
      operation?.catch(() => {});
    } catch (_) {}
  }

  function setStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function setActionStatus(message) {
    actionStatus.textContent = message;
    actionStatus.hidden = !message;
  }

  function renderItems(items, recent) {
    const rows = items.map((item) => {
      const row = document.createElement("li");
      row.className = "notifications-item";
      const title = document.createElement("h2");
      title.textContent = item.title;
      const body = document.createElement("p");
      body.textContent = item.body;
      const time = document.createElement("time");
      time.dateTime = item.occurred_at;
      time.textContent = tokyoTime.format(new Date(item.occurred_at));
      row.append(title, time, body);
      if (!item.read || recent.has(item.event_id)) {
        row.classList.add("is-unread");
        const marker = document.createElement("span");
        marker.className = "notifications-new";
        marker.textContent = item.read ? "新着" : "未読";
        title.prepend(marker);
      }
      if (typeof item.ref?.href === "string" && item.ref.href.startsWith("https://github.com/")) {
        const link = document.createElement("a");
        link.href = item.ref.href;
        link.textContent = item.ref.label;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        row.append(link);
      }
      return row;
    });
    list.replaceChildren(...rows);
  }

  function pushSupported() {
    return Boolean(sw && root.Notification && root.PushManager);
  }

  async function updateDeviceStatus(current) {
    const registration = pushSupported() ? await sw.getRegistration() : null;
    const subscription = await registration?.pushManager?.getSubscription();
    if (current !== session) return;
    const permission = root.Notification?.permission;
    const denied = permission === "denied";
    deviceStatus.textContent = !pushSupported() ? "このブラウザはプッシュ通知に未対応です"
      : denied ? "通知が拒否されています。端末の設定から許可できます。"
      : !registration?.active ? "通知の準備中です"
      : subscription ? "この端末の通知は有効です" : "この端末の通知は未登録です";
    subscribe.hidden = !registration?.active || denied;
    subscribe.textContent = subscription ? "この端末の通知を再登録する" : "この端末で通知を受け取る";
    unsubscribe.hidden = !subscription;
  }

  function showDeviceStatusError(current) {
    if (current !== session) return;
    deviceStatus.textContent = "端末の通知設定を確認できませんでした";
    subscribe.hidden = true;
    unsubscribe.hidden = true;
  }

  function showError(current, error, message, output = setStatus) {
    if (current !== session || current.controller.signal.aborted) return;
    if (error.statusCode === 401 || error.statusCode === 403) {
      current.authorized = false;
      controls.hidden = true;
      list.replaceChildren();
      showBadge(0);
      setStatus(error.statusCode === 403 ? "この端末では利用できません" : "ログインしてください");
      return;
    }
    output(message);
  }

  const isViewing = () => active && document.visibilityState === "visible";

  async function refreshOnce(current) {
    const data = await api(current, "/v1/notifications?limit=30");
    if (current !== session) return;
    current.authorized = true;
    controls.hidden = false;
    showBadge(data.unreadCount);
    setStatus(data.items.length ? "" : "通知はありません");
    if (!isViewing()) return;
    renderItems(data.items, current.recent);
    await updateDeviceStatus(current).catch(() => showDeviceStatusError(current));
    if (current !== session || !isViewing()) return;
    const unread = data.items.filter((item) => !item.read);
    if (!unread.length) return;
    await api(current, "/v1/notifications/read", "POST", { event_ids: unread.map((item) => item.event_id) });
    if (current !== session) return;
    showBadge(Math.max(0, data.unreadCount - unread.length));
    if (isViewing()) {
      unread.forEach((item) => {
        current.recent.add(item.event_id);
        item.read = true;
      });
      renderItems(data.items, current.recent);
    }
  }

  function refresh(current = session) {
    if (!current || current !== session) return;
    current.refreshPending = true;
    if (current.refreshing) return current.refreshing;
    current.refreshing = Promise.resolve().then(async () => {
      while (current === session && current.refreshPending) {
        current.refreshPending = false;
        try {
          await refreshOnce(current);
        } catch (error) {
          showError(current, error, "通知を更新できませんでした");
        }
      }
    }).finally(() => {
      current.refreshing = null;
      if (current.refreshPending) refresh(current);
    });
    return current.refreshing;
  }

  function setSession(getAuth) {
    session?.controller.abort();
    controls.hidden = true;
    setActionStatus("");
    deviceStatus.textContent = "";
    subscribe.hidden = true;
    unsubscribe.hidden = true;
    list.replaceChildren();
    showBadge(0);
    session = getAuth ? { getAuth, controller: new AbortController(), recent: new Set() } : null;
    setStatus(session ? "通知を確認中…" : "ログインしてください");
    refresh();
  }

  function setActive(value) {
    if (active && !value) session?.recent.clear();
    active = value;
    if (active) {
      const url = new URL(root.location.href);
      if (url.searchParams.get("view") === viewName) {
        url.searchParams.delete("view");
        url.hash = viewHash;
        root.history.replaceState(root.history.state, "", url);
      }
      refresh();
    }
  }

  function decodeVapidKey(value) {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  }

  function action(button, handler, failure) {
    button.addEventListener("click", async () => {
      const current = session;
      if (!current?.authorized || current.actionRunning) return;
      current.actionRunning = true;
      setActionStatus("");
      const buttons = [subscribe, unsubscribe, sendTest, readAll];
      buttons.forEach((item) => { item.disabled = true; });
      try {
        await handler(current);
      } catch (error) {
        showError(current, error, failure, setActionStatus);
      } finally {
        current.actionRunning = false;
        if (!session?.actionRunning) buttons.forEach((item) => { item.disabled = false; });
      }
    });
  }

  action(subscribe, async (current) => {
    if (!pushSupported()) return;
    // Prompt while the user's tap is still active.
    const permission = root.Notification.permission === "default"
      ? await root.Notification.requestPermission() : root.Notification.permission;
    if (current !== session) return;
    if (permission !== "granted") return updateDeviceStatus(current);
    const registration = await sw.getRegistration();
    if (!registration?.active) throw new Error("NOTIFY_WORKER_NOT_READY");
    let subscription = await registration.pushManager.getSubscription();
    const created = !subscription;
    if (created) {
      const { vapidPublicKey } = await api(current, "/v1/config");
      current.controller.signal.throwIfAborted();
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: decodeVapidKey(vapidPublicKey),
      });
    }
    try {
      await api(current, "/v1/subscriptions", "POST", {
        subscription: subscription.toJSON(), deviceLabel: "PALURU PWA",
      });
    } catch (error) {
      if (created) await subscription.unsubscribe().catch(() => {});
      throw error;
    }
    await updateDeviceStatus(current);
  }, "この端末の通知を登録できませんでした");

  action(unsubscribe, async (current) => {
    const registration = await sw.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) {
      await api(current, "/v1/subscriptions", "DELETE", { endpoint: subscription.endpoint });
      const removed = await subscription.unsubscribe();
      if (!removed && await registration.pushManager.getSubscription()) throw new Error("NOTIFY_UNSUBSCRIBE_FAILED");
    }
    await updateDeviceStatus(current);
  }, "この端末の通知を解除できませんでした");

  action(sendTest, async (current) => {
    const result = await api(current, "/v1/test", "POST");
    await refresh(current);
    if (current !== session || !current.authorized) return;
    setActionStatus(result.delivered > 0 ? "テスト通知をプッシュサービスへ送りました"
      : result.failed > 0 ? "テスト通知を保存しました。プッシュ送信は失敗しました。"
      : "テスト通知を保存しました。送信先の端末はありません。");
  }, "テスト通知を送れませんでした");

  action(readAll, async (current) => {
    await api(current, "/v1/notifications/read", "POST", { all: true });
    current.recent.clear();
    await refresh(current);
  }, "通知を既読にできませんでした");

  shortcut.addEventListener("click", requestView);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
  root.addEventListener("hashchange", () => {
    if (root.location.hash === viewHash) requestView();
  });
  sw?.addEventListener("message", (event) => {
    if (event.data?.type === "PALURU_NOTIFY_PUSH") refresh();
    if (event.data?.type === "PALURU_NOTIFY_OPEN") {
      const url = new URL(root.location.href);
      url.hash = viewHash;
      root.history.replaceState(root.history.state, "", url);
      requestView();
    }
  });

  root.PALURUNotifications = Object.freeze({ isLaunchTarget, setSession, setActive });
})(globalThis);
