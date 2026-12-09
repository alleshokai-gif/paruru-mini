import test from 'node:test';
import assert from 'node:assert/strict';
import family from './family-config.fixture.json' with { type: 'json' };
import { createHttpHandler } from '../http/handler.js';
import { createRailHomeRouteService } from '../rail/home-route-service.js';
import { validateRailStatic, listRailTrains } from '../rail/static-provider.js';
import { KAWASAKI_CONTEXT } from '../providers/kawasaki/context.js';
import { indexFixture } from './fixtures.js';
import { CALENDARS as TOKYU_CALENDARS, MUKOUGAOKA_TO_KIBUKIHONCHO,
  PROVIDER_ID as TOKYU_PROVIDER } from '../providers/tokyu/config.js';

const { routes } = family.rail;
const { university: odakyuStatic, high_school: jrStatic } = family.rail.artifacts;
const now = Date.parse('2026-09-28T17:30:00+09:00') / 1000;
const SOURCE_FIXTURES = Object.freeze([
  Object.freeze({ id: 'demo_1', from: 'from-1', to: 'to-1', routeId: 'route-1',
    routeLabel: '試験バス', departure: '18:30:00', fromName: '架空のりば', toName: '架空停留所' }),
  Object.freeze({ id: 'demo_2', from: '365_2', to: '184_3',
    routeId: '10045', routeLabel: '試験バス', departure: '18:33:00',
    fromName: '架空のりば', toName: '架空停留所' }),
  Object.freeze({ id: 'demo_3', from: 'from-2', to: 'to-2', routeId: 'route-2',
    routeLabel: '試験バス', departure: '18:36:00', fromName: '架空のりば', toName: '架空停留所' }),
  Object.freeze({ id: 'demo_5', from: 'from-3', to: 'to-3', routeId: 'route-3',
    routeLabel: '試験バス', departure: '18:39:00', fromName: '架空のりば', toName: '架空停留所' })
]);
const futureQueries = SOURCE_FIXTURES.map(row => ({ id: row.id, provider: "kawasaki", type: "favorite",
  group: "demo", label: row.id, from: row.fromName, to: row.toName,
  fromStopIds: [row.from], toStopIds: [row.to], routeIds: [row.routeId] }));
const sourceFixtureById = new Map(SOURCE_FIXTURES.map((fixture) => [fixture.id, fixture]));
const seconds = (time) => {
  const [hours, minutes, remainder = '00'] = time.split(':');
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(remainder);
};
const dayStart = Math.floor((now + 9 * 3600) / 86400) * 86400 - 9 * 3600;

// Fixed synthetic GTFS rows are local test input only. They never enter released timetable artifacts.
function fixedBusIndex({ unknownSources = [], noCandidates = false } = {}) {
  const unknown = new Set(unknownSources), index = indexFixture();
  for (const fixture of SOURCE_FIXTURES) {
    index.stops[fixture.from] = { stopId: fixture.from, name: fixture.fromName };
    index.stops[fixture.to] = { stopId: fixture.to, name: fixture.toName };
    index.routes[fixture.routeId] = { routeId: fixture.routeId, label: fixture.routeLabel };
    const departure = noCandidates ? '23:59:00' : fixture.departure;
    const scheduledSeconds = seconds(departure);
    index.directions[fixture.id] = [{
      tripId: `home-route-${fixture.id}`, routeId: fixture.routeId,
      routeLabel: fixture.routeLabel, serviceId: 'weekday', directionId: '0',
      startTime: departure, fromStopId: fixture.from, toStopId: fixture.to,
      stopSequence: 1, alightSequence: 9, scheduledSeconds,
      scheduledArrivalSeconds: unknown.has(fixture.id) ? null : scheduledSeconds + 15 * 60,
      originStopId: fixture.from, originSequence: 1, isOrigin: true,
      headsign: fixture.toName
    }];
  }
  if (noCandidates) index.calendar = index.calendar.map(row => ({ ...row, monday: '0' }));
  return index;
}

function fixedTokyuIndex(noCandidates = false) {
  const departureSeconds = noCandidates ? seconds('23:59:00') : seconds('18:45:00');
  const row = Object.freeze({ tripId: 'home-route-tokyu', departureSeconds,
    arrivalSeconds: departureSeconds + 15 * 60 });
  return {
    provider: TOKYU_PROVIDER, queryId: MUKOUGAOKA_TO_KIBUKIHONCHO.sourceId,
    calendars: {
      [TOKYU_CALENDARS.weekday]: noCandidates ? [] : [row], [TOKYU_CALENDARS.saturday]: noCandidates ? [] : [row],
      'odpt.Calendar:Holiday': noCandidates ? [] : [row]
    }
  };
}

function createRuntimeService({ futureIndex = null, unknownSources = [], unavailableTokyu = false,
  noCandidates = false, realtime = null, realtimeFailure = false, loadAccessBuses = null, clock = () => now } = {}) {
  futureIndex ??= fixedBusIndex({ unknownSources, noCandidates });
  return createRailHomeRouteService({ config: family.rail, futureIndex, futureQueries,
    providerContext: KAWASAKI_CONTEXT,
    adapter: { getRealtime: async () => {
      if (realtimeFailure) throw Error('RT_DOWN');
      return realtime;
    } },
    odptToken: 'synthetic', challengeEnv: {}, clock, loadAccessBuses,
    loadTokyuIndex: async () => {
      if (unavailableTokyu) throw Error('TOKYU_DOWN');
      return fixedTokyuIndex(noCandidates);
    }
  });
}

test('school departures exclude trains before access and reuse the station comparison', async () => {
  const bus = { tripId: 'seibu-test', departureAt: now + 8 * 60, arrivalAt: now + 22 * 60 };
  const futureIndex = fixedBusIndex();
  for (const id of SOURCE_FIXTURES.map((row) => row.id)) {
    futureIndex.directions[id][0].scheduledSeconds = seconds('20:30:00');
    futureIndex.directions[id][0].scheduledArrivalSeconds = seconds('20:45:00');
  }
  const service = createRuntimeService({ futureIndex, loadAccessBuses: async ({ at, sourceId }) => {
    assert.equal(at, now);
    assert.equal(sourceId, 'demo_access');
    return [bus];
  } });
  for (const [journeyId, readyAt] of [['university', now + 23 * 60], ['high_school', bus.arrivalAt + 5 * 60]]) {
    const result = await service.evaluate({ journeyId, from: 'school' });
    assert.equal(result.access.railReadyAt, readyAt);
    assert.ok(result.options.length);
    assert.ok(result.options.every((row) => row.sourceDepartureAt >= readyAt));
  }
  const unavailable = await createRuntimeService().evaluate({ journeyId: 'high_school', from: 'school' });
  assert.deepEqual(unavailable.options, []);
});

test('confirmed station uses only its bus departures and existing walking allowances', async () => {
  const result = await createRuntimeService().evaluate({ stationId: 'station_e' });
  assert.equal(result.selectedTrainId, null);
  assert.equal(result.stationId, 'station_e');
  assert.ok(result.fastest);
  assert.equal(result.fastest.stationTimeSource, 'current_station');
  assert.ok(result.options.every((row) => row.stationId === 'station_e'
    && row.boardingAt > now && row.homeArrivalAt > row.departureAt));
  assert.equal(result.alternate, null);
});

function realtimeForMukougaoka(index) {
  const fixture = sourceFixtureById.get('demo_3');
  const row = index.directions[fixture.id][0], scheduledDeparture = dayStart + row.scheduledSeconds;
  return { timestamp: now, updates: [{
    trip: { tripId: row.tripId, routeId: row.routeId, startDate: '20260928',
      startTime: row.startTime, relationship: 0 }, timestamp: now,
    stops: [
      { stopId: row.fromStopId, sequence: row.stopSequence, relationship: 0,
        departure: { time: scheduledDeparture + 60, delay: 60 } },
      { stopId: row.toStopId, sequence: row.alightSequence, relationship: 0,
        arrival: { time: scheduledDeparture + 18 * 60, delay: 0 } }
    ]
  }] };
}

async function evaluateUniversity(service) {
  const choices = await service.getTrainChoices('university');
  return service.evaluate({ journeyId: 'university', trainId: choices.trains[0].id });
}

test('synthetic private Rail Static validates both calendars', () => {
  for (const [artifact, weekday, weekend] of [[jrStatic, 11, 5], [odakyuStatic, 12, 5]]) {
    validateRailStatic(artifact, routes);
    assert.equal(artifact.sample, false);
    assert.equal(artifact.trains.filter((train) => train.calendarType === 'weekday').length, weekday);
    assert.equal(artifact.trains.filter((train) => train.calendarType === 'weekend').length, weekend);
  }
});

test('configured service serves both Rail selectors and retains Static fallback', async () => {
  const service = createRuntimeService();
  const university = await service.getTrainChoices('university');
  const school = await service.getTrainChoices('high_school');
  assert.equal(university.trains.length, 5);
  assert.equal(school.trains.length, 5);
  assert.ok(university.trains.every((train) => train.provider === 'odakyu'));
  assert.ok(university.trains.every(train => /^[0-9a-f]{32}$/.test(train.id)));
  assert.ok(school.trains.every((train) => train.provider === 'jr_east'
    && train.railRealtimeState === 'static_fallback'));
});

test('departure-only Static options remain in the DTO but cannot create a recommendation', async () => {
  const service = createRuntimeService({ unknownSources: SOURCE_FIXTURES.map(({ id }) => id),
    unavailableTokyu: true });
  const result = await evaluateUniversity(service);
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.fastest, null);
  assert.ok(result.options.length >= 3);
  assert.ok(result.options.every((option) => option.homeArrivalAt === null
    && option.timingQuality === 'arrival_unknown' && option.recommendable === false));
  assert.ok(result.unavailableSources.includes('tokyu:demo_4'));
});

test('Static known and unknown arrivals coexist without changing the existing status contract', async () => {
  const service = createRuntimeService({ unknownSources: [
    'demo_2', 'demo_3'
  ] });
  const result = await evaluateUniversity(service);
  assert.equal(result.status, 'available');
  assert.ok(result.fastest);
  assert.ok(result.options.some((option) => Number.isFinite(option.homeArrivalAt)));
  assert.ok(result.options.some((option) => option.homeArrivalAt === null
    && option.timingQuality === 'arrival_unknown' && option.recommendable === false));
});

test('a rankable Static candidate plus a failed source is partial', async () => {
  const service = createRuntimeService({ unknownSources: [
    'demo_2', 'demo_3'
  ], unavailableTokyu: true });
  const result = await evaluateUniversity(service);
  assert.equal(result.status, 'partial');
  assert.ok(result.fastest && Number.isFinite(result.fastest.homeArrivalAt));
  assert.ok(result.unavailableSources.includes('tokyu:demo_4'));
});

test('available sources with no buses produce an empty candidate list', async () => {
  const result = await evaluateUniversity(createRuntimeService({ noCandidates: true }));
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.fastest, null);
  assert.deepEqual(result.options, []);
  assert.deepEqual(result.unavailableSources, []);
});

test('Realtime correction and Static rows keep their distinct timing quality in one result', async () => {
  const futureIndex = fixedBusIndex({ unknownSources: [
    'demo_2', 'demo_3'
  ] });
  const service = createRuntimeService({ futureIndex, realtime: realtimeForMukougaoka(futureIndex) });
  const result = await evaluateUniversity(service);
  const qualities = new Set(result.options.map((option) => option.timingQuality));
  assert.equal(result.status, 'available');
  assert.ok(qualities.has('static_only'));
  assert.ok(qualities.has('realtime_arrival'));
  assert.ok(qualities.has('arrival_unknown'));
  assert.ok(result.options.some((option) => option.timingQuality === 'realtime_arrival'
    && option.recommendable && Number.isFinite(option.homeArrivalAt)));
});

test('Odakyu and Nambu both page backward into selectable past trains', async () => {
  const service = createRuntimeService({ clock: () => now + 4500 });
  for (const [journeyId, artifact] of [['university', odakyuStatic], ['high_school', jrStatic]]) {
    const pageNow = now + 4500;
    const current = listRailTrains({ trainIdKey: family.rail.trainIdKey, artifact, routes, journeyId, now: pageNow });
    const previous = listRailTrains({ trainIdKey: family.rail.trainIdKey, artifact, routes, journeyId, now: pageNow, page: -1 });
    assert.equal(current.trains.length, 5);
    assert.equal(previous.trains.length, 5);
    assert.ok(previous.trains.every((train) => train.sourceDepartureAt < pageNow));
    assert.ok(previous.trains.at(-1).sourceDepartureAt < current.trains[0].sourceDepartureAt);
    const evaluated = await service.evaluate({ journeyId, page: -1, trainId: previous.trains.at(-1).id });
    assert.ok(['available', 'partial', 'insufficient_data'].includes(evaluated.status));
    const earlier = listRailTrains({ trainIdKey: family.rail.trainIdKey, artifact, routes, journeyId, now: pageNow, page: -1 });
    const historical = await service.evaluate({ journeyId, page: -1, trainId: earlier.trains[0].id });
    assert.ok(['available', 'partial', 'insufficient_data'].includes(historical.status));
  }
});

test('GET-only Rail endpoints retain CORS and reject malformed requests', async () => {
  const service = createRuntimeService();
  const handler = createHttpHandler(() => ({ getArrivals: async () => ({}) }), {
    health: true, authorizeFamily: async () => 200, familyServices: () => ({ rail: service })
  });
  const env = { ALLOWED_ORIGINS: 'https://alleshokai-gif.github.io', ODPT_ACCESS_TOKEN: 'synthetic' };
  const request = (path, origin = env.ALLOWED_ORIGINS, method = 'GET') =>
    handler.fetch(new Request(`https://bus.invalid${path}`, { method, headers: { Origin: origin } }), env);
  const trains = await request('/api/bus/trains?journeyId=high_school&page=0');
  assert.equal(trains.status, 200);
  assert.equal(trains.headers.get('access-control-allow-origin'), env.ALLOWED_ORIGINS);
  assert.equal((await trains.json()).trains.length, 5);
  assert.equal((await request('/api/bus/trains?journeyId=university', 'https://other.invalid')).status, 403);
  assert.equal((await request('/api/bus/trains?journeyId=university&trainId=foo')).status, 404);
  assert.equal((await request('/api/bus/trains?journeyId=university&page=-1')).status, 200);
  assert.equal((await request('/api/bus/trains?journeyId=university&page=-51')).status, 404);
  assert.equal((await request('/api/bus/trains?journeyId=university', env.ALLOWED_ORIGINS, 'POST')).status, 405);
});
