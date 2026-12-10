// Production Cloud Run service; validation uses its separate IAM-protected service.
const PALURU_BUS_PRODUCTION_URL = 'https://paluru-bus-api-jwnmkrlyha-an.a.run.app/api/bus/arrivals';
globalThis.PALURU_BUS_API_URL = PALURU_BUS_PRODUCTION_URL;
globalThis.PALURU_BUS_HUB_UI_ENABLED = true;
globalThis.PALURU_BUS_POSITION_SHADOW_ENABLED = true;
globalThis.PALURU_BUS_HOME_ROUTE_ENABLED = true;
async function fetchFamilyBusRoute(path, query, unavailable) {
  const auth = await globalThis.PALURU_BUS_GET_AUTH?.();
  if (auth?.provider !== 'firebase' || !auth.idToken) throw Error('BUS_FAMILY_ACCESS_DENIED');
  const url = new URL(path, PALURU_BUS_PRODUCTION_URL);
  url.search = new URLSearchParams(query);
  const response = await fetch(url, { cache: 'no-store', redirect: 'error',
    headers: { Authorization: `Bearer ${auth.idToken}` } });
  if (response.status === 401 || response.status === 403) throw Error('BUS_FAMILY_ACCESS_DENIED');
  if (!response.ok) throw Error(unavailable);
  return response.json();
}
globalThis.PALURU_BUS_HOME_ROUTE_SOURCE = Object.freeze({
  getTrainChoices(journeyId, page = 0) {
    return fetchFamilyBusRoute('/api/bus/trains', { journeyId, page: String(page) }, 'BUS_TRAIN_CHOICES_UNAVAILABLE');
  },
  evaluate({ journeyId, trainId, page = 0 }) {
    return fetchFamilyBusRoute('/api/bus/home-route', { journeyId, trainId, page: String(page) }, 'BUS_HOME_ROUTE_UNAVAILABLE');
  },
  evaluateCommute(mode) {
    return fetchFamilyBusRoute('/api/bus/commute-route', { mode }, 'BUS_COMMUTE_ROUTE_UNAVAILABLE');
  }
});
globalThis.PALURU_BUS_LEGACY_UI_ENABLED = false;
globalThis.PALURU_BUS_JOURNEY_UI_ENABLED = true;
globalThis.PALURU_BUS_JOURNEYS = Object.freeze([
  Object.freeze({ id: 'noborito-mukougaoka', label: '登戸・遊園' })
]);
globalThis.PALURU_BUS_HUBS = Object.freeze([
  Object.freeze({ id: 'kibukihoncho', label: '神木本町', selectorLabel: '神木本町' }),
  Object.freeze({ id: 'mizonokuchi-minamiguchi', label: '溝の口駅南口', selectorLabel: '溝の口' }),
  Object.freeze({ id: 'tachikawa-ekikitaguchi', label: '立川駅北口', selectorLabel: '立川駅' }),
  Object.freeze({ id: 'showa-daiichi-gakuen', label: '昭和第一学園', selectorLabel: '学校' }),
  Object.freeze({ id: 'noborito-mukougaoka', label: '登戸・遊園', selectorLabel: '登戸・遊園', kind: 'journey' })
]);
