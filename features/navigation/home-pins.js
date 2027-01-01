(function registerHomePins(global) {
  "use strict";

  const PIN_LIMIT = 24;
  const FAILURE = "保存できませんでした。元に戻しました";
  const CONFLICT = "別の端末の変更を読み込みました。もう一度操作してください。";
  const RELOAD_WAIT_MS = 3000;
  const RELOAD_UNCONFIRMED = "ホームの変更を保存できたか確認できませんでした。固定した機能をご確認ください。";
  const RELOAD_NOTICE = "paluruHomePinsReloadNotice";

  function isSaveSnapshot(snapshot) {
    return typeof snapshot?.revision === "string" && ["existing", "new"].includes(snapshot.profile)
      && (snapshot.pins === null ? snapshot.revision === "" : Boolean(snapshot.revision) && Array.isArray(snapshot.pins)
        && snapshot.pins.length <= PIN_LIMIT && new Set(snapshot.pins).size === snapshot.pins.length
        && snapshot.pins.every(id => typeof id === "string" && /^[a-z0-9-]{1,40}$/.test(id)));
  }

  function createStore({ defaults, save, changed, delay = 600 }) {
    let session = null;

    function cancelTimer(current) {
      clearTimeout(current.timer);
      current.timer = null;
    }

    function adopt(current, snapshot) {
      current.snapshot = snapshot && { ...snapshot, pins: snapshot.pins?.slice() ?? null };
      if (snapshot?.revision) current.latestRevision = snapshot.revision;
      const fallback = current.memberUserId === "youngest_daughter" && defaults.youngest_daughter
        ? defaults.youngest_daughter : defaults[snapshot?.profile || "existing"];
      current.pins = (snapshot?.pins ?? fallback).slice();
    }

    function setSession(context, status = "") {
      if (session && context?.memberUserId === session.memberUserId) {
        refresh(context);
        return;
      }
      if (session) {
        cancelTimer(session);
        session.controller.abort();
      }
      session = context?.memberUserId ? {
        memberUserId: context.memberUserId, controller: new AbortController(), timer: null, inFlight: null,
        reloading: false, status, latestRevision: "",
      } : null;
      if (session) adopt(session, context.homePins);
      changed(true);
    }

    function refresh(context) {
      if (!session || (context?.memberUserId && context.memberUserId !== session.memberUserId)) return;
      const snapshot = context?.homePins;
      if (!snapshot || session.inFlight || session.timer !== null) return;
      if (snapshot.available !== false && (snapshot.revision < session.latestRevision
          || (snapshot.revision && snapshot.revision === session.snapshot?.revision))) return;
      if (JSON.stringify(snapshot) === JSON.stringify(session.snapshot)) return;
      adopt(session, snapshot);
      session.status = "";
      changed(true);
    }

    function flush(current) {
      if (session !== current || current.controller.signal.aborted) return;
      if (current.inFlight) return current.inFlight;
      const pins = current.pins.slice();
      const revision = current.snapshot.revision;
      if (JSON.stringify(pins) === JSON.stringify(current.snapshot.pins)) return;
      current.inFlight = Promise.resolve().then(() => saveSnapshot(current, pins, revision));
      return current.inFlight;
    }

    async function saveSnapshot(current, pins, revision) {
      if (session !== current || current.controller.signal.aborted) return;
      let saved = false;
      try {
        const result = await save({ pins, revision }, current.controller.signal);
        if (session !== current) return;
        if (result?.success === true && isSaveSnapshot(result.data) && JSON.stringify(result.data.pins) === JSON.stringify(pins)) {
          current.snapshot = result.data;
          current.latestRevision = result.data.revision;
          saved = true;
        } else if (result?.error?.code === "PINS_CONFLICT" && isSaveSnapshot(result.data)) {
          cancelTimer(current);
          adopt(current, result.data);
          current.status = CONFLICT;
          changed(true);
        } else {
          throw new Error("PINS_SAVE_FAILED");
        }
      } catch (_) {
        if (session !== current) return;
        cancelTimer(current);
        adopt(current, current.snapshot);
        current.status = FAILURE;
        changed(true);
      } finally {
        current.inFlight = null;
      }
      if (session !== current || current.controller.signal.aborted) return;
      const moreEdits = JSON.stringify(current.pins) !== JSON.stringify(pins);
      if (saved && !moreEdits) current.status = "保存しました";
      changed(false);
      if (saved && moreEdits && current.timer === null) return flush(current);
    }

    async function flushBeforeReload(timeoutMs = RELOAD_WAIT_MS) {
      const current = session;
      if (!current || (current.timer === null && !current.inFlight)) return "";

      current.reloading = true;
      cancelTimer(current);
      let timer;
      const deadline = new Promise(resolve => { timer = setTimeout(resolve, timeoutMs, false); });
      try {
        const saved = Promise.resolve(flush(current)).then(() => true);
        const settled = await Promise.race([saved, deadline]);
        if (session !== current) return "";
        if (!settled) {
          current.controller.abort();
          return RELOAD_UNCONFIRMED;
        }
        if (current.status === FAILURE || current.status === CONFLICT) return current.status;
        return "";
      } finally {
        clearTimeout(timer);
      }
    }

    function update(transform, isVisible) {
      if (!session?.snapshot || session.snapshot.available === false || session.reloading) return false;
      const current = session;
      const pins = current.snapshot.pins === null && !current.inFlight && current.timer === null
        ? current.pins.filter(isVisible) : current.pins.slice();
      const next = transform(pins);
      if (next.length > PIN_LIMIT) return false;
      current.pins = next;
      current.status = "";
      cancelTimer(current);
      current.timer = setTimeout(() => {
        current.timer = null;
        void flush(current);
      }, delay);
      changed(true);
      return true;
    }

    function state() {
      return {
        pins: session?.pins.slice() || [],
        editable: Boolean(session?.snapshot && session.snapshot.available !== false),
        status: session?.status || "",
      };
    }

    return { setSession, refresh, update, state, flushBeforeReload };
  }

  function mount() {
    const launcher = document.getElementById("homeFeatureLauncher");
    const menu = document.getElementById("drawerFeatureMenu");
    const edit = document.getElementById("homePinsEdit");
    if (!launcher || !menu || !edit) return;

    const empty = document.getElementById("homePinsEmpty");
    const emptyMenu = document.getElementById("homePinsEmptyMenu");
    const actions = document.getElementById("homePinsEditActions");
    const add = document.getElementById("homePinsAdd");
    const done = document.getElementById("homePinsDone");
    const status = document.getElementById("homePinsStatus");
    const menuStatus = document.getElementById("drawerPinsStatus");
    const announcement = document.getElementById("homePinsAnnouncement");
    const hint = document.getElementById("drawerPinsHint");
    const options = new Map();
    let editing = false;
    let savePins;
    let memberUserId;

    const store = createStore({
      defaults: global.PALURU_HOME_PIN_DEFAULTS,
      save: (payload, signal) => savePins(payload, signal),
      changed(renderItems) {
        const text = store.state().status;
        if (status.textContent !== text) status.textContent = text;
        if (menuStatus.textContent !== text) menuStatus.textContent = text;
        if (renderItems) render();
      },
    });

    function button(text, label, listener) {
      const element = document.createElement("button");
      element.type = "button";
      element.textContent = text;
      if (label) element.setAttribute("aria-label", label);
      element.addEventListener("click", listener);
      return element;
    }

    for (const item of global.PALURU_NAVIGATION_CONFIG.filter(item => item.pinnable)) {
      const destination = menu.querySelector(`[data-navigation-id="${item.id}"]`);
      if (!destination) continue;
      const row = document.createElement("div");
      row.className = "drawer-pin-row";
      destination.before(row);
      const pin = button("", `${item.label}をホームに固定`, () => {
        if (isVisible(item.id)) store.update(pins => pins.includes(item.id)
          ? pins.filter(id => id !== item.id) : [...pins, item.id], isVisible);
      });
      pin.className = "member-access-switch drawer-pin-control";
      pin.setAttribute("role", "switch");
      const track = document.createElement("span");
      track.className = "member-access-track";
      track.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.className = "drawer-pin-label";
      pin.append(track, label);
      row.append(destination, pin);
      options.set(item.id, { item, destination, row, pin, label });
    }

    function isVisible(id) {
      const option = options.get(id);
      return Boolean(option && !option.destination.hidden && !option.row.parentElement.hidden);
    }

    function tile({ item, destination }) {
      const element = destination.cloneNode(true);
      element.classList.replace("drawer-menu-item", "home-feature-item");
      element.removeAttribute("aria-current");
      element.setAttribute("aria-label", item.label);
      element.querySelector(".navigation-item-label").textContent = item.short;
      if (!item.external) {
        element.addEventListener("click", () => {
          if (!isVisible(item.id)) return;
          if (item.page) {
            destination.click();
            return;
          }
          document.dispatchEvent(new CustomEvent("paruru:view-request", {
            detail: { viewName: item.view, anchorId: item.anchor || "", openMemo: false, navigationId: item.id },
          }));
        });
      }
      return element;
    }

    function focusRow(id) {
      const row = id && launcher.querySelector(`[data-pin-row="${id}"]`);
      (row || (editing ? done : emptyMenu)).focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
    }

    function editRow({ item, destination }, index, visible) {
      const row = document.createElement("li");
      row.dataset.pinRow = item.id;
      row.className = "home-pin-edit-row";
      row.tabIndex = -1;
      row.setAttribute("aria-label", item.label);
      const name = document.createElement("span");
      name.textContent = item.label;
      const move = (arrow, direction, offset) => {
        const other = visible[index + offset];
        const control = button(arrow, `${item.label}を${direction}へ`, () => {
          if (store.update(pins => {
            const from = pins.indexOf(item.id);
            const to = pins.indexOf(other);
            [pins[from], pins[to]] = [pins[to], pins[from]];
            return pins;
          }, isVisible)) {
            focusRow(item.id);
            announcement.textContent = `${item.label}を${index + offset + 1}番目に移動しました`;
          }
        });
        control.disabled = !other;
        return control;
      };
      row.append(destination.querySelector(".navigation-item-icon").cloneNode(true), name,
        move("↑", "上", -1), move("↓", "下", 1), button("外す", `${item.label}をホームから外す`, () => {
          if (store.update(pins => pins.filter(id => id !== item.id), isVisible)) {
            focusRow(visible[index + 1] || visible[index - 1]);
            announcement.textContent = `${item.label}をホームから外しました`;
          }
        }));
      return row;
    }

    function render() {
      const { pins, editable } = store.state();
      const visible = pins.filter(isVisible);
      if (!editable || visible.length === 0) editing = false;
      for (const [id, { item, destination, row, pin, label }] of options) {
        const pinned = pins.includes(id);
        // A pinned entry stays listed so that it can still be unpinned.
        row.hidden = destination.hidden || Boolean(!pinned && item.mergedInto && isVisible(item.mergedInto));
        pin.hidden = !editable || !isVisible(id);
        pin.disabled = !pinned && pins.length >= PIN_LIMIT;
        label.textContent = pinned ? "固定中" : "固定";
        pin.setAttribute("aria-checked", String(pinned));
      }
      hint.hidden = !editable;
      edit.hidden = !editable || editing || visible.length === 0;
      empty.hidden = visible.length > 0 || editing || !editable;
      actions.hidden = !editing;
      launcher.replaceChildren();
      if (editing && visible.length) {
        const list = document.createElement("ol");
        list.className = "home-pin-edit-list";
        visible.forEach((id, index) => list.append(editRow(options.get(id), index, visible)));
        launcher.append(list);
      } else if (!editing) {
        visible.forEach(id => launcher.append(tile(options.get(id))));
      }
    }

    function beginEdit() {
      editing = true;
      render();
      focusRow(store.state().pins.find(isVisible));
    }

    const openMenu = () => document.getElementById("menuToggleButton")?.click();
    edit.addEventListener("click", beginEdit);
    emptyMenu.addEventListener("click", openMenu);
    add.addEventListener("click", openMenu);
    done.addEventListener("click", () => {
      editing = false;
      announcement.textContent = "";
      render();
      edit.focus();
    });
    document.addEventListener("paruru:membership-refreshed", event => store.refresh(event.detail?.context));
    global.PALURUHomePins = Object.freeze({
      setSession(context, save) {
        let notice = "";
        if (memberUserId !== context?.memberUserId) {
          editing = false;
          announcement.textContent = "";
          const previous = global.history?.state?.[RELOAD_NOTICE];
          if (context && previous) {
            if (previous.memberUserId === context.memberUserId) notice = previous.message;
            const { [RELOAD_NOTICE]: discarded, ...historyState } = global.history.state;
            global.history.replaceState(historyState, "");
          }
        }
        memberUserId = context?.memberUserId;
        savePins = save;
        store.setSession(context, notice);
      },
      async flushBeforeReload() {
        const expectedMember = memberUserId;
        const message = await store.flushBeforeReload();
        if (message && expectedMember === memberUserId) {
          global.history.replaceState({ ...global.history.state, [RELOAD_NOTICE]: { memberUserId, message } }, "");
        }
      },
      syncVisibility: render,
    });
    render();
  }

  if (typeof module === "object" && module.exports) module.exports = { createStore };
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
    else mount();
  }
})(globalThis);
