(function(root) {
  'use strict';

  const VISIBILITY_INTERVAL_MS = 60_000;

  function featureMapChanged(previous, next) {
    const before = previous || {};
    const after = next || {};
    return Object.keys({ ...before, ...after }).some(id => before[id] !== after[id]);
  }

  function createMembershipRefresh({ current, resolve, apply, beforeReload, reload, now = Date.now }) {
    let inFlight;
    let lastVisibility = -Infinity;
    let visibilityMember;
    let reloading = false;

    return function refresh(reason) {
      const previous = current();
      if (!previous || reloading) return;
      if (visibilityMember !== previous.memberUserId) {
        visibilityMember = previous.memberUserId;
        lastVisibility = -Infinity;
      }
      if (reason === 'visible') {
        const time = now();
        if (time - lastVisibility < VISIBILITY_INTERVAL_MS) return;
        lastVisibility = time;
      }
      if (inFlight) return inFlight;

      inFlight = Promise.resolve().then(resolve).then(async next => {
        if (!next || current() !== previous || next.memberUserId !== previous.memberUserId) return;
        const changed = featureMapChanged(previous.features, next.features);
        reloading = changed;
        apply(next, changed);
        if (changed) {
          const applied = current();
          try {
            await beforeReload?.();
          } finally {
            if (applied && current() === applied) reload();
            else reloading = false;
          }
        }
      }).catch(() => {
        // An unsuccessful background resolution leaves the current session intact.
      }).finally(() => { inFlight = null; });
      return inFlight;
    };
  }

  root.PALURUMembershipRefresh = Object.freeze({ create: createMembershipRefresh });
  if (typeof module === 'object') module.exports = { createMembershipRefresh };
})(globalThis);
