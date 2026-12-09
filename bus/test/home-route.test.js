import test from 'node:test';
import assert from 'node:assert/strict';
import { compareHomeRoutes } from '../journey/home-route.js';
import family from './family-config.fixture.json' with { type: 'json' };


const epoch = (time) => Date.parse(`2026-09-28T${time}:00+09:00`) / 1000;
const base = { now: epoch('18:00'), selectedTrain: { id: 'selected-by-user',
  arrivals: { station_e: epoch('18:18'), station_c: epoch('18:21'), station_a: epoch('18:30') } },
transferMinutes: family.rail.transferMinutes };
const bus = (provider, queryId, departure, home, changes = {}) => ({ provider, queryId,
  tripId: `${provider}:${queryId}:${departure}`, routeLabel: provider === 'tokyu' ? 'T1' : 'K1',
  platform: '2番', departureAt: epoch(departure), estimatedArrival: epoch(home),
  timingQuality: 'realtime_arrival', departureState: 'scheduled', recommendable: true, ...changes });
const loaded = (sourceIds, arrivals, unavailable = []) => ({ arrivals,
  sourceStates: Object.fromEntries(sourceIds.map((id) =>
    [id, unavailable.includes(id) ? 'unavailable' : 'available'])) });

test('University compares selected train arrivals plus separate station transfer times', async () => {
  const sources = {
    'place_b': [bus('kawasaki', 'demo_1', '18:31', '18:44')],
    'place_a': [bus('kawasaki', 'demo_2', '18:32', '18:46')],
    place_d: [bus('tokyu', 'demo_4', '18:27', '18:39',
      { timingQuality: 'static_only' })]
  };
  const result = await compareHomeRoutes({ ...base, templates: family.rail.templates, journeyId: 'university',
    loadBuses: async ({ placeId, sourceIds }) => loaded(sourceIds, sources[placeId]) });
  assert.equal(result.status, 'available');
  assert.equal(result.fastest.placeId, 'place_d');
  assert.equal(result.fastest.homeArrivalAt, epoch('18:39'));
  assert.equal(result.fastest.timingQuality, 'static_only');
  assert.equal(result.alternate.placeId, 'place_b');
  assert.equal(result.differenceMinutes, 5);
  assert.equal(result.options.find((row) => row.placeId === 'place_a').boardingAt, epoch('18:29'));
});

test('High school compares the configured stations without assuming a train from GPS', async () => {
  const result = await compareHomeRoutes({ ...base, templates: family.rail.templates, journeyId: 'high_school',
    loadBuses: async ({ placeId, sourceIds }) => loaded(sourceIds, ({ 'place_b': [bus('kawasaki', 'demo_1', '18:31', '18:44')],
      'place_a': [], place_c: [bus('kawasaki', 'demo_5', '18:41', '18:54')]
    })[placeId]) });
  assert.deepEqual([result.fastest.placeId, result.alternate.placeId, result.differenceMinutes],
    ['place_b', 'place_c', 10]);
});

test('a train that has already reached both stations is evaluated without suggesting a past bus', async () => {
  const boarding = {};
  const result = await compareHomeRoutes({ ...base, templates: family.rail.templates, journeyId: 'university',
    selectedTrain: { id: 'earlier-train', arrivals: {
      station_e: epoch('17:30'), station_c: epoch('17:25') } },
    loadBuses: async ({ placeId, sourceIds, boardingAt }) => {
      boarding[placeId] = boardingAt;
      const queryId = placeId === 'place_d' ? 'demo_3'
        : placeId === 'place_a' ? 'demo_2'
          : 'demo_1';
      return loaded(sourceIds, [bus('kawasaki', queryId, '17:45', '17:58'),
        bus('kawasaki', queryId, '18:20', '18:36')]);
    } });
  assert.deepEqual(boarding, { 'place_b': epoch('18:08'),
    'place_a': epoch('18:11'), place_d: epoch('18:05') });
  assert.equal(result.status, 'available');
  assert.ok(result.options.every((option) => option.departureAt >= epoch('18:00')));
});

test('A station keeps a close bus when the normal 8-minute transfer misses but a 6-minute rush can catch it', async () => {
  const result = await compareHomeRoutes({ ...base, templates: family.rail.templates, journeyId: 'university',
    selectedTrain: { id: 'rush-train', arrivals: {
      station_e: epoch('19:54'), station_c: epoch('19:50') } },
    rushTransferMinutes: { 'place_b': 6 },
    loadBuses: async ({ placeId, sourceIds, boardingAt }) => {
      if (placeId === 'place_b') {
        assert.equal(boardingAt, epoch('20:00'));
        return loaded(sourceIds, [
          bus('kawasaki', 'demo_1', '20:00', '20:08'),
          bus('kawasaki', 'demo_1', '20:21', '20:29')
        ]);
      }
      return loaded(sourceIds, []);
    } });
  const rush = result.options.find((row) => row.placeId === 'place_b' && row.departureAt === epoch('20:00'));
  assert.ok(rush);
  assert.equal(rush.transferMode, 'rush');
  assert.equal(rush.rushTransferMinutes, 6);
  assert.equal(rush.normalBoardingAt, epoch('20:02'));
  assert.equal(result.fastest.departureAt, epoch('20:00'));
  assert.equal(result.fastest.homeArrivalAt, epoch('20:08'));
});

test('Uncertain buses are retained as explanation but never selected as fastest', async () => {
  const result = await compareHomeRoutes({ ...base, templates: family.rail.templates, journeyId: 'university',
    loadBuses: async ({ placeId, sourceIds }) => loaded(sourceIds, placeId === 'place_d'
      ? [bus('kawasaki', 'demo_3', '18:27', '18:37',
        { departureState: 'departure_uncertain', recommendable: false })]
      : placeId === 'place_b' ? [bus('kawasaki', 'demo_1', '18:31', '18:44')] : []) });
  assert.equal(result.fastest.placeId, 'place_b');
  assert.equal(result.alternate, null);
  assert.equal(result.options.find((row) => row.placeId === 'place_d').recommendable, false);
});

test('A failed source is explicitly partial and unknown home arrival is not ranked', async () => {
  const result = await compareHomeRoutes({ ...base, templates: family.rail.templates, journeyId: 'high_school',
    loadBuses: async ({ placeId, sourceIds }) => {
      if (placeId === 'place_c') throw Error('UPSTREAM_UNAVAILABLE');
      return loaded(sourceIds, placeId === 'place_b'
        ? [bus('kawasaki', 'demo_1', '18:31', '18:44')]
        : [bus('kawasaki', 'demo_2', '18:32', '18:46',
          { estimatedArrival: null, recommendable: false })]);
    } });
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.unavailablePlaces, ['place_c']);
  assert.equal(result.fastest.placeId, 'place_b');
  assert.equal(result.alternate, null);
});

test('A missing Tokyu source remains partial while Kawasaki options survive', async () => {
  const result = await compareHomeRoutes({ ...base, templates: family.rail.templates, journeyId: 'university',
    loadBuses: async ({ placeId, sourceIds }) => placeId === 'place_d'
      ? loaded(sourceIds, [bus('kawasaki', 'demo_3', '18:30', '18:42')],
        ['tokyu:demo_4'])
      : loaded(sourceIds, placeId === 'place_b'
        ? [bus('kawasaki', 'demo_1', '18:31', '18:44')] : []) });
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.unavailableSources, ['tokyu:demo_4']);
  assert.deepEqual(result.unavailablePlaces, []);
  assert.equal(result.fastest.placeId, 'place_d');
});

test('A loader without explicit source evidence fails closed for that place', async () => {
  const result = await compareHomeRoutes({ ...base, templates: family.rail.templates, journeyId: 'university',
    loadBuses: async ({ placeId, sourceIds }) => placeId === 'place_d'
      ? [bus('tokyu', 'demo_4', '18:27', '18:39')]
      : loaded(sourceIds, placeId === 'place_b'
        ? [bus('kawasaki', 'demo_1', '18:31', '18:44')] : []) });
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.unavailablePlaces, ['place_d']);
  assert.equal(result.fastest.placeId, 'place_b');
});

test('Missing transfer evidence fails before any source call', async () => {
  let calls = 0;
  await assert.rejects(compareHomeRoutes({ ...base, templates: family.rail.templates, journeyId: 'university',
    transferMinutes: { ...base.transferMinutes, 'place_a': undefined },
    loadBuses: async () => { calls++; return []; } }), /HOME_ROUTE_INPUT_INVALID/);
  assert.equal(calls, 0);
  assert.equal(family.rail.templates.university.length, 3);
});
