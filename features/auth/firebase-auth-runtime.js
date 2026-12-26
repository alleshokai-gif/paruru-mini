(function(root) {
  'use strict';

  const FIREBASE_VERSION = '12.19.0';
  const READ_ONLY_REQUEST_TIMEOUT_MS = 8000;
  const PUBLIC_CONFIG_CACHE_KEY = 'paluru-auth-public-config-v1';
  const PUBLIC_CONFIG_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

  async function createRuntime(options) {
    const settings = options || {};
    const gasWebAppUrl = String(settings.gasWebAppUrl || '').trim();
    if (!gasWebAppUrl || !root.PALURUFirebaseAuth) throw codedError_('AUTH_RUNTIME_UNAVAILABLE');

    let config;
    try {
      config = await loadPublicConfig_(gasWebAppUrl);
    } catch (error) {
      if (safeCode_(error) === 'TRANSPORT_FAILURE') throw error;
      throw codedError_('AUTH_CONFIG_LOAD_FAILED');
    }

    let modules;
    try {
      modules = await loadFirebase_();
    } catch (_) {
      throw codedError_('FIREBASE_SDK_LOAD_FAILED');
    }

    try {
      await loadGis_();
    } catch (_) {
      throw codedError_('GIS_LOAD_FAILED');
    }

    let service;
    try {
      service = root.PALURUFirebaseAuth.create({
        firebase: modules,
        gis: root.google.accounts.id,
        firebaseConfig: config.firebaseConfig,
        googleClientId: config.googleClientId,
        resolveActor: function(auth) { return resolveActor_(gasWebAppUrl, auth); },
        registerUser: function(auth, profile) { return registerUser_(gasWebAppUrl, auth, profile); },
        invalidateSession: function(auth) { return invalidateSession_(gasWebAppUrl, auth); },
        onState: function(value) {
          // Sign-in errors may come from outdated identifiers; refetch on the next start.
          if (value && value.state === 'error' && value.safeCode !== 'TRANSPORT_FAILURE') clearCachedPublicConfig_();
          if (typeof settings.onState === 'function') settings.onState(value);
        },
      });
      await service.initialize();
    } catch (_) {
      // A stale config must not survive the user's reload.
      clearCachedPublicConfig_();
      throw codedError_('AUTH_INITIALIZE_FAILED');
    }
    return service;
  }

  // auth.config.get only returns public client identifiers, but every GAS round
  // trip has a multi-second tail. Start from the last good copy and refresh it
  // in the background; the actor is still resolved by the server every time.
  async function loadPublicConfig_(url) {
    const cached = readCachedPublicConfig_(url);
    if (!cached) return fetchPublicConfig_(url);
    fetchPublicConfig_(url).catch(function(error) {
      if (safeCode_(error) !== 'TRANSPORT_FAILURE') clearCachedPublicConfig_();
    });
    return cached;
  }

  async function fetchPublicConfig_(url) {
    const payload = await readOnlyRequest_(url, { action: 'auth.config.get' }, 'AUTH_CONFIGURATION_ERROR');
    const value = payload.data || {};
    if (!value.firebaseConfig || !value.googleClientId) throw codedError_('AUTH_CONFIGURATION_ERROR');
    writeCachedPublicConfig_(url, value);
    return value;
  }

  function readCachedPublicConfig_(url) {
    try {
      const entry = JSON.parse(root.localStorage.getItem(PUBLIC_CONFIG_CACHE_KEY) || 'null');
      const age = Date.now() - Number(entry && entry.savedAt);
      if (!entry || entry.url !== url || !(age >= 0 && age <= PUBLIC_CONFIG_CACHE_MAX_AGE_MS)) return null;
      const config = entry.firebaseConfig;
      if (!config || !config.apiKey || !config.authDomain || !config.projectId || !config.appId
          || !entry.googleClientId) return null;
      return { firebaseConfig: config, googleClientId: entry.googleClientId };
    } catch (_) {
      return null;
    }
  }

  function writeCachedPublicConfig_(url, value) {
    try {
      root.localStorage.setItem(PUBLIC_CONFIG_CACHE_KEY, JSON.stringify({
        url: url,
        savedAt: Date.now(),
        firebaseConfig: value.firebaseConfig,
        googleClientId: value.googleClientId,
      }));
    } catch (_) {
      // Storage is optional; the next start simply fetches again.
    }
  }

  function clearCachedPublicConfig_() {
    try { root.localStorage.removeItem(PUBLIC_CONFIG_CACHE_KEY); } catch (_) {}
  }

  async function resolveActor_(url, auth) {
    const payload = await readOnlyRequest_(url, { action: 'auth.session.resolve', auth: auth }, 'AUTHENTICATION_FAILED');
    return payload.data;
  }

  async function readOnlyRequest_(url, body, fallbackCode) {
    const diagnostics = root.PALURUTransportDiagnostics;
    const requestId = diagnostics && typeof diagnostics.requestId === 'function' ? diagnostics.requestId() : '';
    const requestBody = Object.assign({}, body, requestId ? { request_id: requestId } : {});
    const diagnostic = diagnostics && typeof diagnostics.start === 'function'
      ? diagnostics.start('auth_read', body && body.action, requestId)
      : null;
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const attemptStartedAt = Date.now();
      try {
        const result = await fetchWithTimeout_(url, {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(Object.assign({}, requestBody, { transport_attempt: attempt + 1 })),
        }, READ_ONLY_REQUEST_TIMEOUT_MS, async function(response) {
          if (response.status >= 500 && response.status <= 599) {
            throw codedError_('TRANSPORT_FAILURE', { transportClassification: 'http', httpStatus: response.status });
          }
          return { status:response.status, payload:await parseEnvelope_(response, fallbackCode) };
        });
        recordDiagnostic_(diagnostics, diagnostic, attempt, attemptStartedAt, null, 'success', result.status);
        return result.payload;
      } catch (error) {
        const code = safeCode_(error);
        if (code !== 'TRANSPORT_FAILURE' && !(error instanceof TypeError)) {
          recordDiagnostic_(diagnostics, diagnostic, attempt, attemptStartedAt, error, 'unresolved');
          throw error;
        }
        lastError = code === 'TRANSPORT_FAILURE' ? error : codedError_('TRANSPORT_FAILURE', { transportClassification: 'network' });
        if (attempt === 0) {
          recordDiagnostic_(diagnostics, diagnostic, attempt, attemptStartedAt, lastError, 'retry');
          await shortDelay_();
          continue;
        }
        recordDiagnostic_(diagnostics, diagnostic, attempt, attemptStartedAt, lastError, 'unresolved');
        throw lastError;
      }
    }
    throw lastError || codedError_('TRANSPORT_FAILURE');
  }

  function shortDelay_() {
    return new Promise(function(resolve) { setTimeout(resolve, 120); });
  }

  async function fetchWithTimeout_(url, options, timeoutMs, readResponse) {
    const controller = new AbortController();
    let timer;
    const deadline = new Promise(function(_resolve, reject) {
      timer = setTimeout(function() {
        controller.abort();
        reject(codedError_('TRANSPORT_FAILURE', { transportClassification:'timeout' }));
      }, timeoutMs);
    });
    try {
      // Read-only bootstrap is complete only after the response body is parsed.
      return await Promise.race([deadline, (async function() {
        const response = await fetch(url, Object.assign({}, options, { signal:controller.signal }));
        return readResponse ? await readResponse(response) : response;
      })()]);
    } catch (error) {
      if (controller.signal.aborted || error && error.name === 'AbortError') throw codedError_('TRANSPORT_FAILURE', { transportClassification: 'timeout' });
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function registerUser_(url, auth, profile) {
    const response = await fetch(url, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'auth.registration.create',
        auth: auth,
        displayName: String(profile && profile.displayName || '').trim(),
      }),
    });
    const payload = await parseEnvelope_(response, 'REGISTRATION_FAILED');
    return payload.data || {};
  }

  async function invalidateSession_(url, auth) {
    const response = await fetchWithTimeout_(url, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'auth.session.invalidate', auth: auth }),
    }, READ_ONLY_REQUEST_TIMEOUT_MS);
    await parseEnvelope_(response, 'AUTHENTICATION_FAILED');
  }

  async function parseEnvelope_(response, fallbackCode) {
    let payload;
    try { payload = await response.json(); } catch (_) {
      throw codedError_('TRANSPORT_FAILURE', { transportClassification: 'parse', httpStatus: response && response.status });
    }
    if (!response.ok || !payload || payload.success !== true) {
      throw codedError_(payload && payload.error && payload.error.code || fallbackCode, {
        transportClassification: 'business',
        httpStatus: response && response.status,
        registeredAt: payload && payload.data && payload.data.registeredAt
      });
    }
    return payload;
  }

  async function loadFirebase_() {
    const base = 'https://www.gstatic.com/firebasejs/' + FIREBASE_VERSION + '/';
    const modules = await Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-auth.js')]);
    return {
      initializeApp: modules[0].initializeApp,
      initializeAuth: modules[1].initializeAuth,
      browserLocalPersistence: modules[1].browserLocalPersistence,
      GoogleAuthProvider: modules[1].GoogleAuthProvider,
      signInWithCredential: modules[1].signInWithCredential,
      onIdTokenChanged: modules[1].onIdTokenChanged,
      getIdToken: modules[1].getIdToken,
      signOut: modules[1].signOut,
    };
  }

  function loadGis_() {
    if (root.google && root.google.accounts && root.google.accounts.id) return Promise.resolve();
    return new Promise(function(resolve, reject) {
      const existing = document.querySelector('script[data-paluru-gis]');
      if (existing) {
        existing.addEventListener('load', resolve, { once: true });
        existing.addEventListener('error', function() { reject(codedError_('GIS_LOAD_FAILED')); }, { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.dataset.paluruGis = 'true';
      script.onload = resolve;
      script.onerror = function() { reject(codedError_('GIS_LOAD_FAILED')); };
      document.head.appendChild(script);
    });
  }

  function safeCode_(error) {
    return String(error && error.code || '').replace(/[^A-Z0-9_]/g, '').slice(0, 80);
  }

  function recordDiagnostic_(diagnostics, context, attempt, startedAt, error, outcome, httpStatus) {
    try {
      if (!diagnostics || typeof diagnostics.record !== 'function' || !context) return;
      diagnostics.record(context, {
        attempt: attempt + 1,
        elapsedMs: Math.max(0, Date.now() - startedAt),
        classification: error && typeof diagnostics.classifyError === 'function' ? diagnostics.classifyError(error) : 'none',
        httpStatus: Number.isFinite(Number(httpStatus)) ? Number(httpStatus)
          : Number.isFinite(Number(error && error.httpStatus)) ? Number(error.httpStatus) : null,
        backendStage: error ? 'AUTH_RESPONSE' : 'AUTH_COMPLETE',
        outcome: outcome,
        errorCode: error && error.code
      });
    } catch (_) {
      // Diagnostics must never change authentication.
    }
  }

  function codedError_(code, details) {
    const error = new Error(String(code || 'AUTH_UNAVAILABLE'));
    error.code = String(code || 'AUTH_UNAVAILABLE');
    const input = details || {};
    if (input.registeredAt) error.registeredAt = String(input.registeredAt);
    if (input.transportClassification) error.transportClassification = input.transportClassification;
    if (Number.isFinite(Number(input.httpStatus))) error.httpStatus = Number(input.httpStatus);
    return error;
  }

  root.PALURUFirebaseAuthRuntime = Object.freeze({ create: createRuntime });
})(typeof globalThis !== 'undefined' ? globalThis : this);
