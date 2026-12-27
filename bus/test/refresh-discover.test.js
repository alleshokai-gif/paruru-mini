import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { FAVORITES } from '../config/settings.js';
import { KAWASAKI_JOURNEY_QUERIES } from '../providers/kawasaki/journey-config.js';
import { createDiscoverers } from '../refresh/providers.js';
import { refreshSchedule, stateKey, objectKey, effectiveAt } from '../runtime/schedule-store.js';
import { serviceActive } from '../core/arrivals.js';

const csv = (rows) => strToU8(rows.map((row) => row.join(',')).join('\r\n'));
const QUERIES = [...FAVORITES, ...KAWASAKI_JOURNEY_QUERIES];
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

const LABELS = { 10037: '溝１９', 10032: '溝１１', 10033: '溝１５', 10034: '溝１６', 10035: '溝１７', 10036: '溝１８',
  10044: '登０５', 10045: '登０６' };

function feed(exceptions = [], version = '20261101') {
  const stops = [...new Set(QUERIES.flatMap((q) => [...q.fromStopIds, ...q.toStopIds]))];
  const routes = [...new Set(QUERIES.flatMap((q) => q.routeIds))];
  const trips = QUERIES.flatMap((q, i) => q.routeIds.flatMap((route) =>
    ['normal', 'holiday'].map((service) => [`${service}-${i}-${route}`, q, service, route])));
  return zipSync({
    'agency.txt': csv([['agency_timezone'], ['Asia/Tokyo']]),
    'stops.txt': csv([['stop_id', 'stop_name', 'stop_lat', 'stop_lon', 'location_type'],
      ...stops.map((id) => [id, 'synthetic', 35, 139, 0])]),
    'routes.txt': csv([['route_id', 'route_short_name'], ...routes.map((id) => [id, LABELS[id] ?? `r${id}`])]),
    'trips.txt': csv([['trip_id', 'route_id', 'service_id', 'trip_headsign', 'direction_id'],
      ...trips.map(([id, q, service, route]) => [id, route, service,
        q.fromStopIds[0] === '474_5' ? '溝口駅南口(おし沼)' : 'synthetic', ['184_3', '365_2'].includes(q.fromStopIds[0]) ? 1 : 0])]),
    'stop_times.txt': csv([['trip_id', 'stop_sequence', 'stop_id', 'arrival_time', 'departure_time', 'pickup_type', 'drop_off_type'],
      ...trips.flatMap(([id, q, service]) => [
        [id, 1, q.fromStopIds[0], '07:00:00', service === 'normal' ? '07:00:00' : '07:10:00', 0, 0],
        [id, 9, q.toStopIds[0], '07:30:00', '07:30:00', 0, 0]])]),
    'calendar.txt': csv([['service_id', 'start_date', 'end_date', ...DAYS],
      ['normal', '20261101', '20271101', 1, 1, 1, 1, 1, 1, 1], ['holiday', '20261101', '20271101', 0, 0, 0, 0, 0, 0, 0]]),
    'calendar_dates.txt': csv([['service_id', 'date', 'exception_type'], ...exceptions]),
    'feed_info.txt': csv([['feed_version', 'feed_start_date', 'feed_end_date'], [version, '20261101', '20271101']])
  });
}

function memory() {
  const objects = new Map();
  return {
    async read(key) { return objects.get(key) ?? { body: null, generation: '0' }; },
    async write(key, body, generation) {
      const previous = await this.read(key);
      if (previous.generation !== generation) return false;
      objects.set(key, { body, generation: String(Number(generation) + 1) });
      return true;
    }
  };
}

const NOW = Date.parse('2026-12-26T03:15:00+09:00');
const YEAR_END = [['normal', '20261230', 2], ['holiday', '20261230', 1]];

function city(files) {
  const downloads = [];
  return { downloads, run: (store, now = NOW) => refreshSchedule({ provider: 'kawasaki', store, now, minIntervalMs: 0,
    discover: createDiscoverers({ token: 'synthetic', now, fetcher: async (input) => {
      const url = new URL(input);
      if (url.hostname === 'ckan.odpt.org')
        return new Response(Object.keys(files).map((date) => `川崎市バス-${date} /`).join('\n'));
      const date = url.searchParams.get('date');
      downloads.push(date);
      return files[date] ? new Response(files[date]) : new Response('', { status: 503 });
    } }).kawasaki }) };
}
const stateOf = async (store) => JSON.parse((await store.read(stateKey('kawasaki'))).body);

test('a dated Kawasaki file republished in place replaces the stored calendar', async () => {
  const store = memory(), files = { 20261101: feed() }, source = city(files);
  assert.equal((await source.run(store)).result, 'activated');
  const first = await stateOf(store);
  assert.equal((await source.run(store)).result, 'unchanged');
  files['20261101'] = feed(YEAR_END);
  assert.equal((await source.run(store)).result, 'activated');
  const state = await stateOf(store);
  assert.equal(state.sourceTag, '20261101'); assert.equal(state.error, null);
  assert.equal(state.previous.sourceHash, first.active.sourceHash);
  const { p0 } = JSON.parse((await store.read(objectKey('kawasaki', state.active.hash))).body);
  const day = effectiveAt('20261230') / 1000;
  assert.equal(serviceActive(p0, 'normal', day), false); assert.equal(serviceActive(p0, 'holiday', day), true);
  assert.equal((await source.run(store)).result, 'unchanged');
});

test('a failed or broken republish keeps the last good Kawasaki schedule', async () => {
  const store = memory(), files = { 20261101: feed() }, source = city(files);
  await source.run(store);
  const { active } = await stateOf(store);
  for (const broken of [null, strToU8('not a zip')]) {
    files['20261101'] = broken;
    assert.equal((await source.run(store)).result, 'retained');
    const state = await stateOf(store);
    assert.deepEqual(state.active, active); assert.ok(state.error);
  }
});

test('a staged future file stays pending while the current one is still rechecked', async () => {
  const store = memory(), files = { 20261101: feed() }, source = city(files);
  await source.run(store);
  files['20270115'] = feed([], '20270115');
  assert.equal((await source.run(store)).result, 'staged');
  const { pending } = await stateOf(store);
  assert.equal((await source.run(store)).result, 'unchanged');
  files['20261101'] = feed(YEAR_END);
  assert.equal((await source.run(store)).result, 'activated');
  const state = await stateOf(store);
  assert.deepEqual(state.pending, pending); assert.equal(state.sourceTag, '20270115');
});

test('a broken future file never blocks the recheck of the running one', async () => {
  const store = memory(), files = { 20261101: feed(), 20270115: null }, source = city(files);
  await source.run(store);
  assert.equal((await source.run(store)).result, 'retained');
  files['20261101'] = feed(YEAR_END);
  assert.equal((await source.run(store)).result, 'activated');
});

test('an older file left alone in the catalogue never replaces the running schedule', async () => {
  const store = memory();
  await city({ 20261101: feed() }).run(store);
  const { active } = await stateOf(store);
  const older = city({ 20261001: feed(YEAR_END, '20261001') });
  assert.equal((await older.run(store)).result, 'unchanged');
  assert.deepEqual((await stateOf(store)).active, active); assert.deepEqual(older.downloads, []);
});
