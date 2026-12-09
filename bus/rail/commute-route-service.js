import { minutes, validateCommuteStatic } from './commute-static.js';

const JST = 9 * 3600;
const localDate = (now) => new Date((now + JST) * 1000).toISOString().slice(0, 10);
const dateStart = (now) => Math.floor((now + JST) / 86400) * 86400 - JST;
const legTime = (day, value) => day + minutes(value) * 60;
const corridorStatus = (id, corridor) => ({ id, firstAction: corridor.firstAction,
  status: 'unavailable', rank: null, reason: 'RAIL_TIMETABLE_UNAVAILABLE',
  steps: [], homeArrivalAt: null, durationMinutes: null });

function throughTrain(states, leg, artifact, departureAt, { through, destinations, labels }) {
  if (!through?.toSegments.includes(leg.segment)) return null;
  const destination = destinations[leg.destination] || leg.destination;
  const matchingOdakyu = new Set(artifact.legs.filter((candidate) =>
    candidate.calendarType === leg.calendarType
    && through.toSegments.includes(candidate.segment)
    && candidate.departure === leg.departure
    && candidate.trainType === leg.trainType
    && (destinations[candidate.destination] || candidate.destination) === destination)
    .map((candidate) => candidate.trainId));
  if (matchingOdakyu.size !== 1) return null;
  const matches = states.filter((state) => state.leg?.segment === through.fromSegment
    && state.leg.stationTimeSource === 'arrival'
    && state.leg.trainType === leg.trainType
    && (destinations[state.leg.destination] || state.leg.destination) === destination
    && destination !== labels[through.transferStation]
    && departureAt >= state.at && departureAt - state.at <= 120);
  return matches.length === 1 ? matches[0] : null;
}

function findRailPath(artifact, calendarType, day, now, corridor, settings) {
  const { segments, transferMinutes, labels, destinations } = settings;
  const paths = [];
  for (const sequence of corridor.paths) {
    let states = [{ at: now + transferMinutes.access * 60, steps: [], trainId: null }];
    for (const segmentId of sequence) {
      const config = segments[segmentId];
      const candidates = artifact.legs.filter((leg) => leg.segment === segmentId
        && leg.calendarType === calendarType);
      const next = [];
      for (const leg of candidates) {
        const departureAt = legTime(day, leg.departure);
        const stationTimeAt = legTime(day, leg.stationTime)
          + (minutes(leg.stationTime) < minutes(leg.departure) ? 86400 : 0);
        if (stationTimeAt <= departureAt || stationTimeAt > now + 5 * 3600) continue;
        const through = throughTrain(states, leg, artifact, departureAt, settings);
        const previous = through || states.find((state) => departureAt >= state.at
          + (state.steps.length && state.trainId !== leg.trainId
            ? (transferMinutes[config.from] ?? 4) * 60 : 0));
        if (!previous) continue;
        const change = previous.steps.length && previous.trainId !== leg.trainId && !through;
        const transfer = change ? { type: 'transfer', station: labels[config.from],
          nextLine: config.line, nextTrainType: leg.trainType,
          nextDestination: destinations[leg.destination] || leg.destination } : null;
        const continuation = through ? { type: 'through', station: labels[config.from],
          nextLine: config.line } : null;
        next.push({ at: stationTimeAt, trainId: leg.trainId, leg,
          steps: [...previous.steps, ...(transfer ? [transfer] : []),
            ...(continuation ? [continuation] : []), {
            type: 'train', line: config.line, from: labels[config.from], to: labels[config.to],
            departureAt, stationTimeAt, stationTimeSource: leg.stationTimeSource,
            trainType: leg.trainType, destination: destinations[leg.destination] || leg.destination,
            quality: 'static' }] });
      }
      // One state per target train is sufficient: earlier arrival dominates later arrival.
      const byTrain = new Map();
      for (const state of next.sort((a, b) => a.at - b.at))
        if (!byTrain.has(state.trainId)) byTrain.set(state.trainId, state);
      states = [...byTrain.values()];
      if (!states.length) break;
    }
    paths.push(...states.filter((state) => state.steps.length));
  }
  return paths.sort((a, b) => a.at - b.at);
}

export function createCommuteRouteService({ config, loadBuses, clock = () => Date.now() / 1000 } = {}) {
  const { artifact, segments, corridors, modes, terminals, transferMinutes, labels } = config;
  validateCommuteStatic(artifact, segments);
  if (!Object.keys(modes).length || Object.values(modes).some(({ label, corridors: ids, railOnly }) =>
    !label || typeof railOnly !== 'boolean' || !ids?.length || ids.some(id => !Object.hasOwn(corridors, id))))
    throw Error('COMMUTE_RUNTIME_INVALID');
  for (const corridor of Object.values(corridors)) {
    if (!corridor.firstAction || !labels[corridor.terminal] || !Number.isFinite(transferMinutes[corridor.terminal])
      || !terminals[corridor.terminal]?.buses?.length || !corridor.paths?.length
      || corridor.paths.some(sequence => !sequence.length || sequence.some(id => !Object.hasOwn(segments, id))))
      throw Error('COMMUTE_RUNTIME_INVALID');
  }
  if (typeof loadBuses !== 'function' || typeof clock !== 'function')
    throw Error('COMMUTE_RUNTIME_INVALID');
  return Object.freeze({ hasMode: mode => Object.hasOwn(modes, mode), async evaluate(mode) {
    if (!Object.hasOwn(modes, mode)) throw Error('COMMUTE_MODE_INVALID');
    const now = clock();
    if (!Number.isFinite(now)) throw Error('COMMUTE_CLOCK_INVALID');
    const serviceDate = localDate(now);
    const calendarType = artifact.calendarOverrides?.[serviceDate]
      || ([0, 6].includes(new Date(`${serviceDate}T00:00:00Z`).getUTCDay())
        ? 'weekend' : 'weekday');
    const day = dateStart(now), { corridors: modeCorridors, railOnly } = modes[mode];
    const routes = await Promise.all(modeCorridors.map(async (id) => {
      const corridor = corridors[id];
      const railPaths = findRailPath(artifact, calendarType, day, now, corridor, config);
      const rail = railPaths[0];
      if (!rail) return corridorStatus(id, corridor);
      const terminal = corridor.terminal;
      const result = { id, firstAction: corridor.firstAction, status: 'available', rank: null,
        station: labels[terminal], hubId: terminals[terminal].hubId, stationTimeAt: rail.at, steps: rail.steps,
        homeArrivalAt: null, durationMinutes: null, quality: 'rail_static' };
      if (railOnly) return { ...result, durationMinutes: Math.ceil((rail.at - now) / 60) };
      const boardingAt = Math.max(now, rail.at) + transferMinutes[terminal] * 60;
      let buses;
      try { buses = await loadBuses({ terminal, boardingAt, now }); }
      catch { return { ...result, status: 'partial', reason: 'BUS_SOURCE_UNAVAILABLE' }; }
      const choices = [];
      for (const path of railPaths) for (const bus of Array.isArray(buses) ? buses : []) {
        const source = terminals[terminal].buses.find(row => row.queryId === bus?.queryId);
        if (!source) continue;
        const { transferMinutes, boardingPlace } = source;
        if (bus?.recommendable !== true || !Number.isFinite(bus.estimatedArrival)
          || !Number.isFinite(bus.departureAt)
          || bus.departureAt < path.at + transferMinutes * 60) continue;
        choices.push({ path, bus, transferMinutes, boardingPlace });
      }
      choices.sort((a, b) => a.bus.estimatedArrival - b.bus.estimatedArrival
        || a.path.at - b.path.at || a.bus.departureAt - b.bus.departureAt);
      const choice = choices[0];
      if (!choice) return { ...result, status: 'partial', reason: 'BUS_ARRIVAL_UNAVAILABLE' };
      const { path, bus, transferMinutes: boardingMinutes, boardingPlace } = choice;
      return { ...result, stationTimeAt: path.at, homeArrivalAt: bus.estimatedArrival,
        durationMinutes: Math.ceil((bus.estimatedArrival - now) / 60),
        quality: bus.timingQuality === 'realtime_arrival' ? 'bus_realtime' : 'bus_static',
        steps: [...path.steps, { type: 'walk', from: labels[terminal], to: boardingPlace,
          minutes: boardingMinutes }, { type: 'bus', provider: bus.provider,
          boardingPlace,
          routeLabel: bus.routeLabel, platform: bus.platform,
          departureAt: bus.departureAt, homeArrivalAt: bus.estimatedArrival,
          timingQuality: bus.timingQuality, delayMinutes: bus.delayMinutes }] };
    }));
    const available = routes.filter((route) => railOnly
      ? Number.isFinite(route.stationTimeAt) : Number.isFinite(route.homeArrivalAt))
      .sort((a, b) => (railOnly
        ? a.stationTimeAt - b.stationTimeAt : a.homeArrivalAt - b.homeArrivalAt));
    available.forEach((route, index) => { route.rank = index + 1; route.differenceMinutes = index
      ? Math.round(((railOnly ? route.stationTimeAt : route.homeArrivalAt)
        - (railOnly ? available[0].stationTimeAt : available[0].homeArrivalAt)) / 60) : 0; });
    return { mode, railOnly, generatedAt: new Date(now * 1000).toISOString(), serviceDate,
      calendarType, status: available.length === routes.length ? 'available'
        : available.length ? 'partial' : 'insufficient_data',
      firstAction: available[0]?.firstAction ?? null,
      routes: [...available, ...routes.filter((route) => !available.includes(route))] };
  } });
}
