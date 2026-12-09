import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpHandler } from '../http/handler.js';
import { createFamilyAuthorizer } from '../runtime/family-auth.js';
import { createFamilyConfigReader } from '../runtime/family-config.js';
import { createHubService } from '../hub/service.js';
import { createJourneyService } from '../journey/service.js';
import family from './family-config.fixture.json' with { type: 'json' };

const origin = 'https://app.invalid';
const env = { ALLOWED_ORIGINS: origin, ODPT_ACCESS_TOKEN: 'synthetic' };
const paths = ['trains?journeyId=university', 'home-route?options=1', 'commute-route?mode=option_a',
  'family-hub?id=public-hub-a', 'family-journey?id=fixture-connection'];
const member = { sub: 'synthetic', email: 'member@example.invalid', email_verified: true,
  firebase: { sign_in_provider: 'google.com' } };
const authEnv = { BUS_FIREBASE_PROJECT_ID: 'test-project', BUS_FAMILY_MEMBER_EMAILS: member.email };
function setup({ config = family, firebaseEnv = authEnv } = {}) {
  let reads = 0, verifications = 0;
  const authorizeFamily = createFamilyAuthorizer(firebaseEnv, async () => ({
    createRemoteJWKSet: () => ({}),
    async jwtVerify(token, keys, options) {
      verifications++;
      assert.equal(options.issuer, 'https://securetoken.google.com/test-project');
      assert.equal(options.audience, 'test-project');
      assert.deepEqual(options.algorithms, ['RS256']);
      if (token === 'invalid') throw Error('invalid');
      return { payload: token === 'member' ? member : token === 'unverified'
        ? { ...member, email_verified: false } : { ...member, email: 'other@example.invalid' } };
    }
  }));
  const readConfig = createFamilyConfigReader({ async read(key) {
    assert.equal(key, 'private/bus/test.json');
    reads++; return { body: config && JSON.stringify(config) };
  } }, 'private/bus/test.json');
  const handler = createHttpHandler(() => ({ getArrivals: () => ({ directions: [] }) }), {
    authorizeFamily,
    hubServiceFactory: () => ({ hasHub: id => id === 'public', getHub: () => ({ hubLabel: '公開停留所' }) }),
    async familyServices() {
      const config = await readConfig();
      if (!config) return null;
      const hubService = createHubService({ hubs: config.hubs, providerLoaders: {} });
      const journeyService = createJourneyService({ journeys: config.journeys, hubService });
      return { hubService, journeyService,
        options: { journeys: config.rail.journeys, hubs: config.hubs.map(({ id, label }) => ({ id, label })) },
        rail: { getTrainChoices: () => ({ trains: config.rail.artifacts.university.trains }),
          stationForAlias: () => null },
        commute: { hasMode: mode => Object.hasOwn(config.commute.modes, mode),
          evaluate: mode => ({ mode }) } };
    }
  });
  const call = (path, token, method = 'GET', requestOrigin = origin) => handler.fetch(
    new Request('https://bus.invalid/api/bus/' + path, { method,
      headers: { Origin: requestOrigin, ...(token ? { Authorization: 'Bearer ' + token } : {}) } }), env);
  return { call, reads: () => reads, verifications: () => verifications };
}

test('family APIs reject unauthenticated and non-member callers before reading configuration', async () => {
  const { call, reads, verifications } = setup();
  for (const path of paths) {
    assert.equal((await call(path)).status, 401);
    assert.equal((await call(path, 'invalid')).status, 401);
    assert.equal((await call(path, 'other')).status, 403);
    assert.equal((await call(path, 'unverified')).status, 403);
  }
  assert.equal(reads(), 0);
  assert.equal(verifications(), paths.length * 3);
  assert.equal((await call('arrivals')).status, 200);
});

test('family APIs accept the verified configured member and never cache private responses', async () => {
  const { call, reads } = setup();
  for (const path of paths) {
    const result = await call(path, 'member');
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(result.headers.get('access-control-allow-origin'), origin);
    assert.match(result.headers.get('vary'), /Authorization/i);
  }
  assert.equal(reads(), 1);
  for (const query of ['?mode=other', '?mode=option_a&extra=1', '?mode=option_a&mode=option_b'])
    assert.equal((await call('commute-route' + query, 'member')).status, 404);
  assert.equal((await call(paths[2], 'member', 'POST')).status, 405);
});

test('preflight is anonymous and fails closed for other origins', async () => {
  const { call, reads, verifications } = setup();
  const result = await call(paths[0], null, 'OPTIONS');
  assert.equal(result.status, 204);
  assert.equal(result.headers.get('access-control-allow-headers'), 'Authorization');
  assert.equal((await call(paths[0], null, 'OPTIONS', 'https://other.invalid')).status, 403);
  assert.equal(reads(), 0); assert.equal(verifications(), 0);
});

test('missing membership settings or private configuration disables family routes only', async () => {
  const notConfigured = setup({ firebaseEnv: {} });
  assert.equal((await notConfigured.call(paths[0], 'member')).status, 503);
  assert.equal(notConfigured.reads(), 0);
  const missing = setup({ config: null });
  assert.equal((await missing.call(paths[0], 'member')).status, 503);
  assert.equal((await missing.call('arrivals')).status, 200);
});

test('private board selections and labels never appear on the public board routes', async () => {
  const { call, reads } = setup();
  assert.equal((await call('hub?id=public-hub-a')).status, 404);
  assert.equal((await call('journey?id=fixture-connection')).status, 404);
  assert.deepEqual(await (await call('hub?id=public')).json(), { hubLabel: '公開停留所' });
  assert.equal(reads(), 0);
  const board = await (await call('family-hub?id=public-hub-a', 'member')).json();
  assert.equal(board.hubLabel, family.hubs[0].label);
  const journey = await (await call('family-journey?id=fixture-connection', 'member')).json();
  assert.deepEqual(journey.children.map(row => row.label), family.journeys[0].children.map(row => row.label));
  assert.equal((await call('family-hub?id=unknown', 'member')).status, 404);
  assert.equal((await call('family-journey?id=fixture-connection&extra=1', 'member')).status, 404);
});

test('private configuration is cached only after validation succeeds', async () => {
  let reads = 0, valid = false;
  const read = createFamilyConfigReader({ async read() {
    reads++; return { body: JSON.stringify(family) };
  } }, 'private/bus/test.json', () => {
    if (!valid) throw Error('BUS_FAMILY_CONFIG_INVALID');
  });
  assert.equal(await read(), null);
  valid = true;
  assert.deepEqual(await read(), family);
  assert.deepEqual(await read(), family);
  assert.equal(reads, 2);
});
