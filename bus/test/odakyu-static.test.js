import test from 'node:test';
import assert from 'node:assert/strict';
import family from './family-config.fixture.json' with { type: 'json' };
import { buildOdakyuStatic, extractOdakyuDetail,
  extractOdakyuDetailLinks } from '../rail/odakyu-static.js';
import { listRailTrains } from '../rail/static-provider.js';

const routes = family.rail.routes;
const route = routes.university;
const stationId = 'odpt.Station:Odakyu.Odawara.TestSource';
const build = (rows, details) => buildOdakyuStatic(rows, details, { route, stationId });
const object = (departureTime, destination = 'Shinjuku') => ({
  'odpt:trainType': 'odpt.TrainType:Odakyu.Local',
  'odpt:departureTime': departureTime,
  'odpt:destinationStation': [`odpt.Station:Odakyu.Odawara.${destination}`]
});
const row = (calendar, entries) => ({
  'odpt:operator': 'odpt.Operator:Odakyu',
  'odpt:railway': 'odpt.Railway:Odakyu.Odawara',
  'odpt:station': stationId,
  'odpt:railDirection': 'odpt.RailDirection:Inbound',
  'odpt:calendar': `odpt.Calendar:${calendar}`,
  'odpt:stationTimetableObject': entries
});
const rows = () => [row('Weekday', [object('12:06')]),
  row('SaturdayHoliday', [object('12:07')])];
const detail = (calendarType, sourceDeparture, station_c, station_e) => ({
  calendarType, sourceDeparture, destination: '新宿',
  stationTimes: { station_c: { stationTime: station_c, stationTimeSource: 'arrival' },
    station_e: { stationTime: station_e, stationTimeSource: 'arrival' } }
});
const details = () => [detail('weekday', '12:06', '12:23', '12:25'),
  detail('weekend', '12:07', '12:23', '12:25')];

test('public timetable links retain calendar and source time without guessing train identity', () => {
  const html = ['2026-09-28T12%3A06%3A00', '2026-10-04T12%3A07%3A00']
    .map((dateTime) => `window.open("/odakyu-transit/smart/diagram/StopListDiagram?tCode=abc&amp;datetime=${dateTime}&amp;posType=1","WindowName");`)
    .join('');
  const links = extractOdakyuDetailLinks(html);
  assert.deepEqual(links.map(({ calendarType, sourceDeparture }) =>
    [calendarType, sourceDeparture]), [['weekday', '12:06'], ['weekend', '12:07']]);
  assert.equal(extractOdakyuDetailLinks(html + html).length, 2);
  assert.throws(() => extractOdakyuDetailLinks(html + html.replace('tCode=abc', 'tCode=other')),
    /ODAKYU_STATIC_INVALID/);
});

test('official stop detail preserves displayed arrival/departure type', () => {
  const html = `12:06発 新宿行
    <div class="name">駅 C</div><div class="time">12:23<span class="landing">着</span>
    <div class="name">駅 E</div><div class="time">12:25<span class="landing">発</span>`;
  const parsed = extractOdakyuDetail(html, { calendarType: 'weekday', sourceDeparture: '12:06' }, route);
  assert.deepEqual(parsed.stationTimes.station_c, { stationTime: '12:23', stationTimeSource: 'arrival' });
  assert.deepEqual(parsed.stationTimes.station_e, { stationTime: '12:25', stationTimeSource: 'departure' });
  assert.throws(() => extractOdakyuDetail(html, { calendarType: 'weekday', sourceDeparture: '12:15' }, route),
    /ODAKYU_STATIC_INVALID/);
});

test('Challenge departure joins confirmed same-train stop times for both calendars', () => {
  const artifact = build(rows(), details());
  assert.equal(artifact.sample, false);
  assert.equal(artifact.trains.length, 2);
  assert.deepEqual(artifact.trains[0].candidateStations.map((stop) => stop.stationTimeSource),
    ['arrival', 'arrival']);
  const weekday = listRailTrains({ trainIdKey: family.rail.trainIdKey, artifact, routes, journeyId: 'university',
    now: Date.parse('2026-09-28T12:05:00+09:00') / 1000 });
  const weekend = listRailTrains({ trainIdKey: family.rail.trainIdKey, artifact, routes, journeyId: 'university',
    now: Date.parse('2026-10-04T12:05:00+09:00') / 1000 });
  assert.equal(weekday.trains[0].sourceDeparture, '12:06');
  assert.equal(weekend.trains[0].sourceDeparture, '12:07');
  assert.match(weekday.trains[0].label, /駅 C12:23着／駅 E12:25着/);
});

test('unmatched, duplicate and contradicted source data fail closed', () => {
  assert.throws(() => build(rows(), details().slice(0, 1)), /ODAKYU_STATIC_INVALID/);
  assert.throws(() => build(rows(), [...details(), details()[0]]), /ODAKYU_STATIC_INVALID/);
  const wrong = details(); wrong[0].destination = '地点 C';
  assert.throws(() => build(rows(), wrong), /ODAKYU_STATIC_INVALID/);
  const reverse = details(); reverse[0].stationTimes.station_e.stationTime = '12:20';
  assert.throws(() => build(rows(), reverse), /RAIL_STATIC_INVALID/);
});
