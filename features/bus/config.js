// Production Cloud Run service; validation uses its separate IAM-protected service.
globalThis.PALURU_BUS_API_URL = 'https://paluru-bus-api-jwnmkrlyha-an.a.run.app/api/bus/arrivals';
globalThis.PALURU_BUS_HUB_UI_ENABLED = true;
globalThis.PALURU_BUS_POSITION_SHADOW_ENABLED = true;
globalThis.PALURU_BUS_HOME_ROUTE_ENABLED = true;
globalThis.PALURU_BUS_HOME_ROUTE_SOURCE = (() => {
  const baseUrl = globalThis.PALURU_BUS_API_URL;
  let getAuth;
  async function request(path, params, signal) {
    const auth = await getAuth?.();
    if (auth?.provider !== 'firebase' || !auth.idToken) throw Error('BUS_AUTH_REQUIRED');
    const url = new URL(baseUrl);
    url.pathname = path;
    url.search = new URLSearchParams(params);
    const response = await fetch(url, { signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', headers: { Authorization: 'Bearer ' + auth.idToken } });
    if (response.status === 401) throw Error('BUS_AUTH_REQUIRED');
    if (response.status === 403) throw Error('BUS_MEMBER_REQUIRED');
    if (!response.ok) throw Error('BUS_FAMILY_ROUTE_UNAVAILABLE');
    return response.json();
  }
  return Object.freeze({
    setAuthProvider(provider) { getAuth = provider; },
    getOptions: () => request('/api/bus/home-route', { options: '1' }),
    getHub: (id, signal) => request('/api/bus/family-hub', { id }, signal),
    getJourney: (id, signal) => request('/api/bus/family-journey', { id }, signal),
    getTrainChoices: (journeyId, page = 0) => request('/api/bus/trains', { journeyId, page: String(page) }),
    evaluate: ({ journeyId, trainId, page = 0 }) => request('/api/bus/home-route', { journeyId, trainId, page: String(page) }),
    evaluateCommute: mode => request('/api/bus/commute-route', { mode })
  });
})();
globalThis.PALURU_BUS_LEGACY_UI_ENABLED = false;
globalThis.PALURU_BUS_JOURNEY_UI_ENABLED = true;
globalThis.PALURU_BUS_HUBS = Object.freeze([
  Object.freeze({ id: 'kibukihoncho', label: '神木本町', selectorLabel: '神木本町' }),
  Object.freeze({ id: 'mizonokuchi-minamiguchi', label: '溝の口駅南口', selectorLabel: '溝の口' })
]);
