import test from 'node:test';
import assert from 'node:assert/strict';
import family from './family-config.fixture.json' with { type: 'json' };
import { extractOdptLegs, extractOfficialStops, officialLeg, validateCommuteStatic } from '../rail/commute-static.js';
import { createCommuteRouteService } from '../rail/commute-route-service.js';

const DAY = Date.parse('2026-09-30T00:00:00+09:00') / 1000;
const artifact = family.commute.artifact;
const legs = artifact.legs.filter(leg => leg.calendarType === 'weekday');
const make = (segment, departure, stationTime, trainId, trainType) =>
  ({ segment, departure, stationTime, trainId, trainType, calendarType: 'weekday',
    stationTimeSource: 'arrival', destination: '架空終点', source: 'test' });
const setup = ({ artifact = family.commute.artifact, ...options }) =>
  createCommuteRouteService({ config: { ...family.commute, artifact }, ...options });
const at = (time) => DAY + Number(time.slice(0, 2)) * 3600 + Number(time.slice(3)) * 60;

test('official rows keep same-train stop times and reject missing stops', () => {
  const html = '<div class="stop-info"><div class="name">地点 I</div>'
    + '<span aria-hidden="true">17:00</span><span class="landing" aria-hidden="true">発</span>'
    + '</div><div class="stop-info"><div class="name">地点 K〔東急線〕</div>'
    + '<span aria-hidden="true">17:20</span><span class="landing" aria-hidden="true">着</span></div>';
  const stops = extractOfficialStops(html);
  assert.equal(officialLeg({ segment: 'segment_d', calendarType: 'weekday',
    trainId: 't1', trainType: '急行', destination: '地点 K', stops,
    fromName: '地点 I', toName: '地点 K〔東急線〕', source: 'official' }).stationTime, '17:20');
  assert.equal(officialLeg({ segment: 'segment_d', calendarType: 'weekday',
    trainId: 't1', trainType: '急行', destination: '地点 K', stops,
    fromName: '地点 I', toName: '駅 E', source: 'official' }), null);
});

test('ODPT train timetable requires ordered stops of the same train', () => {
  const rows = [{ 'odpt:calendar': 'odpt.Calendar:Weekday',
    'odpt:operator': 'odpt.Operator:TokyoMetro', 'odpt:train': 'metro-1',
    'odpt:trainType': 'odpt.TrainType:Local',
    'odpt:destinationStation': ['odpt.Station:Test.Test.SyntheticTerminal'],
    'odpt:trainTimetableObject': [
      { 'odpt:departureStation': 'odpt.Station:TokyoMetro.Chiyoda.TestStart',
        'odpt:departureTime': '17:34' },
      { 'odpt:arrivalStation': 'odpt.Station:TokyoMetro.Chiyoda.TestTransfer',
        'odpt:arrivalTime': '17:57' }]
  }];
  assert.equal(extractOdptLegs(rows, 'segment_k', { endpoints: ['TestStart', 'TestTransfer'] })[0].stationTime, '17:57');
  assert.equal(extractOdptLegs(rows, 'segment_j', { endpoints: ['TestStart', 'MissingStop'] }).length, 0);
});

test('Commute ranking uses arrival time and can prefer a transfer', async () => {
  const service = setup({ artifact, clock: () => at('17:28'),
    loadBuses: async ({ terminal }) => [{ queryId: family.commute.terminals[terminal].buses[0].queryId, provider: 'kawasaki', routeLabel: terminal === 'point_d'
      ? '登05' : '溝18', platform: '1番', departureAt: at('18:48'),
    estimatedArrival: terminal === 'point_d' ? at('19:02') : at('19:10'),
    recommendable: true, timingQuality: 'static_only', delayMinutes: null }] });
  const result = await service.evaluate('option_a');
  assert.equal(result.routes.length, 3);
  assert.equal(result.routes[0].id, 'corridor_d');
  assert.equal(result.routes[0].stationTimeAt, at('18:20'));
  assert.equal(result.routes[0].steps.some((step) => step.type === 'transfer'
    && step.station === '地点 C' && step.nextTrainType === '急行'), true);
  assert.equal(result.routes[0].homeArrivalAt, at('19:02'));
  assert.equal(result.routes[1].differenceMinutes, 8);
});

test('A rail-only mode avoids the bus provider', async () => {
  let busCalls = 0;
  const service = setup({ artifact, clock: () => at('17:28'),
    loadBuses: async () => { busCalls++; return []; } });
  const railOnly = await service.evaluate('rail_only');
  assert.equal(railOnly.routes.length, 1);
  assert.equal(railOnly.routes[0].stationTimeAt, at('18:20'));
  assert.equal(railOnly.routes[0].steps.some((step) => step.type === 'bus'), false);
  assert.equal(busCalls, 0);
  const optionB = await service.evaluate('option_b');
  assert.equal(optionB.routes.length, 1);
  assert.equal(optionB.routes[0].status, 'partial');
  assert.equal(busCalls, 1);
});

test('A uniquely timed continuation needs no transfer', async () => {
  const throughArtifact = { ...artifact, legs: [
    ...legs.filter((leg) => !['segment_k', 'segment_a'].includes(leg.segment)),
    { ...make('segment_k', '17:34', '17:57', 'metro-through', '急行'), destination: 'SyntheticTerminal' },
    { ...make('segment_a', '17:58', '18:12', 'odakyu-through', '急行'),
      destination: '架空終点' }
  ] };
  const result = await setup({ artifact: throughArtifact,
    clock: () => at('17:28'), loadBuses: async () => [] }).evaluate('rail_only');
  assert.equal(result.routes[0].stationTimeAt, at('18:12'));
  assert.equal(result.routes[0].steps.some((step) => step.type === 'through'
    && step.station === '地点 B'), true);
  assert.equal(result.routes[0].steps.some((step) => step.type === 'transfer'
    && step.station === '地点 B'), false);

  const mismatched = { ...throughArtifact, legs: throughArtifact.legs.map((leg) =>
    leg.segment === 'segment_k' ? { ...leg, destination: 'OtherTerminal' } : leg) };
  const fallback = await setup({ artifact: mismatched,
    clock: () => at('17:28'), loadBuses: async () => [] }).evaluate('rail_only');
  assert.equal(fallback.routes[0].steps.some((step) => step.type === 'through'), false);
  assert.equal(fallback.routes[0].stationTimeAt, at('18:20'));
});

test('corrupt timetable fails closed', () => {
  assert.throws(() => validateCommuteStatic({ ...artifact, legs: [...legs, legs[0]] }, family.commute.segments),
    /COMMUTE_RAIL_STATIC_INVALID/);
});

test('synthetic fixed corridors support both commute calendars', async () => {
  for (const date of ['2026-09-30', '2026-10-04']) {
    const service = setup({ clock: () => Date.parse(date + 'T17:28:00+09:00') / 1000,
      loadBuses: async ({ terminal, boardingAt }) => [{
        queryId: family.commute.terminals[terminal].buses[0].queryId,
        departureAt: boardingAt + 600, estimatedArrival: boardingAt + 1500, recommendable: true
      }] });
    for (const [mode, count] of [['option_a', 3], ['option_b', 1], ['rail_only', 1]]) {
      const result = await service.evaluate(mode);
      assert.equal(result.status, 'available');
      assert.equal(result.routes.length, count);
    }
  }
});

test('Each exit requires its own walking buffer', async () => {
  const service = setup({ artifact, clock: () => at('17:28'),
    loadBuses: async () => [{ queryId: 'demo_2',
      provider: 'kawasaki', routeLabel: 'DEMO', platform: '2番',
      departureAt: at('18:29'), estimatedArrival: at('18:45'), recommendable: true,
      timingQuality: 'static_only' }] });
  const result = await service.evaluate('option_a');
  const first = result.routes.find((route) => route.id === 'corridor_d');
  assert.equal(first.status, 'partial');
  assert.equal(first.reason, 'BUS_ARRIVAL_UNAVAILABLE');
  const catchable = setup({ artifact, clock: () => at('17:28'),
    loadBuses: async () => [{ queryId: 'demo_2',
      provider: 'kawasaki', routeLabel: 'DEMO', platform: '2番',
      departureAt: at('18:32'), estimatedArrival: at('18:48'), recommendable: true,
      timingQuality: 'static_only' }] });
  const route = (await catchable.evaluate('option_a')).routes.find((item) => item.id === 'corridor_d');
  assert.equal(route.steps.find((step) => step.type === 'walk').minutes, 11);
  assert.equal(route.steps.find((step) => step.type === 'bus').boardingPlace, family.commute.terminals.point_d.buses[1].boardingPlace);
});
