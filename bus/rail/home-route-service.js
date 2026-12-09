import { validateRailStatic, listRailTrains, validTrainIdKey } from './static-provider.js';
import { attachJrNambuLocations, loadJrNambuLocations } from './jr-challenge-provider.js';
import { createHomeBusLoader } from '../journey/home-bus-loader.js';
import { compareHomeRoutes } from '../journey/home-route.js';
import { getFutureBuses } from '../journey/future-bus.js';
import { fetchTokyuJourneyTimetables, getFutureTokyuBuses } from '../providers/tokyu/journey-static.js';
const SCHOOL_SEARCH_SEC = 2 * 3600, DAY_SEC = 86400, JST_SEC = 9 * 3600;

export function createRailHomeRouteService({ config, futureIndex,
  futureQueries, providerContext, adapter, odptToken, challengeEnv = process.env,
  clock = () => Date.now() / 1000, loadAccessBuses = null,
  loadTokyuIndex = () => fetchTokyuJourneyTimetables(odptToken) } = {}) {
  const { routes, artifacts, templates, transferMinutes, rushTransferMinutes, schoolAccess, tokyuSourceId, stationAliases, trainIdKey } = config;
  for (const id of ['university', 'high_school']) {
    const route = routes[id];
    validateRailStatic(artifacts[id], { [id]: route });
    if (!Array.isArray(templates[id]) || !templates[id].length || templates[id].some((place) =>
      !route.candidates.some((candidate) => candidate.station === place.stationId)
      || !place.label || !place.sourceIds?.length || !Number.isFinite(transferMinutes[place.placeId])))
      throw Error('HOME_ROUTE_RUNTIME_INVALID');
  }
  const places = Object.values(templates).flat();
  if (!validTrainIdKey(trainIdKey) || !stationAliases || Object.values(stationAliases).some(station =>
    !places.some(place => place.stationId === station))) throw Error('HOME_ROUTE_RUNTIME_INVALID');
  const sourceIds = [...new Set(places.flatMap(place => place.sourceIds))];
  const kawasakiSources = sourceIds.filter(id => id.startsWith('kawasaki:'));
  if (sourceIds.some(id => !kawasakiSources.includes(id) && id !== tokyuSourceId))
    throw Error('HOME_ROUTE_RUNTIME_INVALID');
  const queries = new Map(futureQueries.map((query) => [query.id, query]));
  if (kawasakiSources.some((id) => !queries.has(id.slice(9))) || !adapter?.getRealtime || !odptToken)
    throw Error('HOME_ROUTE_RUNTIME_INVALID');
  let locationCache = null, tokyuCache = null, tokyuPending = null;

  async function locations(now) {
    if (locationCache && Date.now() - locationCache.at < 30000) return locationCache.rows;
    let rows = [];
    try { rows = (await loadJrNambuLocations({ now, env: challengeEnv }))?.rows ?? []; }
    catch { /* Missing or stale Challenge data keeps the Static train unchanged. */ }
    locationCache = { at: Date.now(), rows };
    return rows;
  }

  async function tokyuIndex() {
    if (tokyuCache && Date.now() - tokyuCache.at < 3600000) return tokyuCache.index;
    tokyuPending ??= Promise.resolve().then(loadTokyuIndex).then((index) => {
      tokyuCache = { at: Date.now(), index };
      return index;
    }).finally(() => { tokyuPending = null; });
    return tokyuPending;
  }

  async function getTrainChoices(journeyId, page = 0, now = clock()) {
    const artifact = Object.hasOwn(artifacts, journeyId) ? artifacts[journeyId] : null;
    if (!artifact) throw Error('HOME_ROUTE_JOURNEY_INVALID');
    const rows = journeyId === 'high_school' ? await locations(now) : [];
    return listRailTrains({ artifact, routes, trainIdKey, journeyId, now, page,
      enrichTrain: (train) => journeyId === 'high_school'
        ? attachJrNambuLocations([train], rows, now)[0] : train });
  }

  async function busLoader(now) {
    let realtime = null;
    try { realtime = await adapter.getRealtime(); }
    catch { /* The existing Future Bus Query retains a Static fallback. */ }
    const sourceLoaders = Object.fromEntries(kawasakiSources.map((id) => [
      id, ({ boardingAt }) => getFutureBuses({
        index: futureIndex, queries: [queries.get(id.slice(9))], providerContext,
        now, boardingAt, realtime
      }).results[0].arrivals
    ]));
    if (tokyuSourceId) sourceLoaders[tokyuSourceId] = async ({ boardingAt }) =>
      getFutureTokyuBuses({ index: await tokyuIndex(), now, boardingAt })
        .map(row => ({ ...row, queryId: tokyuSourceId.slice(6) }));
    return createHomeBusLoader(sourceLoaders);
  }

  function compare({ journeyId, selectedTrain, stationId, now, loadBuses }) {
    return compareHomeRoutes({ journeyId, selectedTrain, stationId,
      templates, transferMinutes, rushTransferMinutes,
      loadBuses, now });
  }

  async function evaluateSchool(journeyId, now) {
    const until = now + SCHOOL_SEARCH_SEC;
    const university = journeyId === 'university';
    if (!university && journeyId !== 'high_school') throw Error('HOME_ROUTE_JOURNEY_INVALID');
    const [accessBuses, liveTrains, loadBuses] = await Promise.all([
      university || !loadAccessBuses ? [] : loadAccessBuses({
        at: now, until, sourceId: schoolAccess.sourceId, walkMinutes: schoolAccess.seibuStops
      }).catch(() => []),
      university ? [] : locations(now),
      busLoader(now)
    ]);
    const bus = accessBuses[0] ?? null;
    const railReadyAt = university
      ? now + (schoolAccess.universityWalk + schoolAccess.universityPlatform) * 60
      : bus ? bus.arrivalAt + schoolAccess.accessBusToRailMinutes * 60 : null;
    const access = university
      ? { mode: 'walk', walkMinutes: schoolAccess.universityWalk, railReadyAt }
      : bus ? { mode: 'seibu', ...bus, railReadyAt } : null;
    const trains = [];
    if (railReadyAt != null && railReadyAt <= until) {
      const nextDay = Math.floor((railReadyAt + JST_SEC) / DAY_SEC + 1) * DAY_SEC - JST_SEC;
      for (const from of [railReadyAt, nextDay].filter((value) => value <= until)) {
        for (let page = 0; page <= 50; page++) {
          const choices = listRailTrains({ artifact: artifacts[journeyId], routes, trainIdKey,
            journeyId, now: from, page, enrichTrain: (train) => university
              ? train : attachJrNambuLocations([train], liveTrains, now)[0] });
          trains.push(...choices.trains.filter((train) => train.sourceDepartureAt <= until));
          if (!choices.hasNext || choices.trains.at(-1)?.sourceDepartureAt > until) break;
        }
      }
    }
    const results = await Promise.all(trains.map(async (train) => {
      const result = await compare({ journeyId, selectedTrain: train, now, loadBuses });
      return result.options.filter((row) => row.recommendable).map((row) => ({
        ...row, trainId: train.id, sourceDepartureAt: train.sourceDepartureAt
      }));
    }));
    const options = results.flat().sort((a, b) => (a.homeArrivalAt ?? Infinity) - (b.homeArrivalAt ?? Infinity)
      || (a.transferMode === 'rush') - (b.transferMode === 'rush')
      || a.departureAt - b.departureAt || a.sourceDepartureAt - b.sourceDepartureAt);
    const fastest = options.find((row) => row.homeArrivalAt != null) ?? null;
    const alternate = fastest ? options.find((row) => row.homeArrivalAt != null && row.stationId !== fastest.stationId) ?? null : null;
    return { journeyId, from: 'school', access, fastest, alternate, options };
  }

  async function evaluate({ journeyId, trainId, page = 0, stationId, from } = {}) {
    const now = clock();
    if (from === 'school') return evaluateSchool(journeyId, now);
    let selectedTrain;
    if (!stationId) {
      const choices = await getTrainChoices(journeyId, page, now);
      selectedTrain = choices.trains.find((train) => train.id === trainId);
      if (!selectedTrain) throw Error('HOME_ROUTE_TRAIN_INVALID');
    }
    return compare({ journeyId, selectedTrain, stationId, now, loadBuses: await busLoader(now) });
  }

  return Object.freeze({ getTrainChoices, evaluate,
    stationForAlias: alias => Object.hasOwn(stationAliases, alias) ? stationAliases[alias] : null });
}
