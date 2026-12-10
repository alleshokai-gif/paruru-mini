import test from 'node:test';
import assert from 'node:assert/strict';
import { createRemoteJWKSet, customFetch, generateKeyPair, SignJWT } from 'jose';
import { createHttpHandler } from '../http/handler.js';
import { createFamilyAuthorizer } from '../runtime/family-auth.js';

const origin = 'https://app.example';
const publicEnv = { ODPT_ACCESS_TOKEN: 'synthetic', ALLOWED_ORIGINS: origin };
const env = { ...publicEnv, BUS_FIREBASE_PROJECT_ID: 'test-project',
  BUS_FAMILY_MEMBER_EMAILS: ' Member@example.invalid, another@example.invalid ' };
const familyPaths = ['/api/bus/home-route?stationId=noborito', '/api/bus/commute-route?mode=hibiya',
  '/api/bus/trains?journeyId=high_school&page=0'];

function fixture(authorizeFamily) {
  const calls = [];
  const arrivals = { success: true, directions: [] };
  const hub = { success: true, hubId: 'old-hub', arrivals: [], decisionGroups: [], groups: [] };
  const journey = { success: true, journeyGroupId: 'old-journey', children: [] };
  const family = { success: true, options: [] };
  const read = body => async () => { calls.push('service'); return body; };
  const handler = createHttpHandler(() => ({ getArrivals: read(arrivals) }), {
    authorizeFamily, beforeRead: () => calls.push('schedule'),
    hubServiceFactory: () => ({ hasHub: id => id === hub.hubId, getHub: read(hub) }),
    journeyServiceFactory: () => ({ hasJourney: id => id === journey.journeyGroupId, getJourney: read(journey) }),
    railHomeRouteServiceFactory: () => ({ evaluate: read(family), getTrainChoices: read(family) }),
    kazuRouteServiceFactory: () => ({ evaluate: read(family) })
  });
  return { calls, arrivals, hub, journey, family, request(path, headers = {}, method = 'GET') {
    return handler.fetch(new Request(`https://bus.invalid${path}`, { method, headers }), publicEnv);
  } };
}

test('all three family routes authorize before schedule or provider reads', async () => {
  const authorize = createFamilyAuthorizer(env, { remoteKeys: () => null, verify: async (token, _keys, options) => {
    assert.deepEqual(options, { issuer: 'https://securetoken.google.com/test-project', audience: 'test-project',
      algorithms: ['RS256'], requiredClaims: ['exp', 'sub'] });
    const emails = { member: 'MEMBER@example.invalid', outsider: 'other@example.invalid' };
    return { payload: { sub: token === 'no-sub' ? '' : 'synthetic-user',
      email: emails[token] ?? 'member@example.invalid', email_verified: token !== 'unverified' } };
  } });
  const f = fixture(authorize);
  for (const path of familyPaths) {
    for (const [token, status, code] of [
      ['', 401, 'BUS_AUTH_REQUIRED'], ['outsider', 403, 'BUS_MEMBER_REQUIRED'],
      ['unverified', 403, 'BUS_MEMBER_REQUIRED'], ['no-sub', 401, 'BUS_AUTH_REQUIRED']
    ]) {
      const response = await f.request(path, token ? { Authorization: `Bearer ${token}` } : {});
      assert.equal(response.status, status);
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      assert.deepEqual(await response.json(), { success: false, error: { code } });
    }
  }
  assert.deepEqual(f.calls, []);
  for (const path of familyPaths) {
    const response = await f.request(path, { Authorization: 'Bearer member' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await response.json(), f.family);
  }
  assert.deepEqual(f.calls, ['schedule', 'service', 'schedule', 'service', 'schedule', 'service']);
});

test('missing family auth config leaves anonymous arrivals, hub and journey usable', async () => {
  const f = fixture(createFamilyAuthorizer(publicEnv));
  for (const path of familyPaths) {
    const response = await f.request(path);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, 'BUS_AUTH_NOT_CONFIGURED');
  }
  assert.deepEqual(f.calls, []);
  for (const [path, body] of [['/api/bus/arrivals', f.arrivals], ['/api/bus/hub?id=old-hub', f.hub],
    ['/api/bus/journey?id=old-journey', f.journey]]) {
    const response = await f.request(path);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), body);
  }
});

test('only allowed origins get Authorization preflight on family routes', async () => {
  const f = fixture(createFamilyAuthorizer(publicEnv));
  const preflight = { 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' };
  for (const path of familyPaths) {
    const allowed = await f.request(path, { ...preflight, Origin: origin }, 'OPTIONS');
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(allowed.headers.get('Access-Control-Allow-Headers'), 'Authorization');
    const denied = await f.request(path, { ...preflight, Origin: 'https://other.invalid' }, 'OPTIONS');
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('Access-Control-Allow-Headers'), null);
  }
  const publicResponse = await f.request('/api/bus/arrivals', { ...preflight, Origin: origin }, 'OPTIONS');
  assert.equal(publicResponse.headers.get('Access-Control-Allow-Headers'), null);
  assert.deepEqual(f.calls, []);
});

test('a real verifier reports JWKS fetch failures with a safe 503 and malformed tokens with 401', async () => {
  const { privateKey } = await generateKeyPair('RS256');
  const token = await new SignJWT({ email: 'member@example.invalid', email_verified: true })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).setSubject('synthetic-user')
    .setIssuer('https://securetoken.google.com/test-project').setAudience('test-project')
    .setExpirationTime('5m').sign(privateKey);
  const f = fixture(createFamilyAuthorizer(env, { remoteKeys: url => createRemoteJWKSet(url, {
    [customFetch]: async () => new Response('synthetic upstream detail', { status: 500 })
  }) }));
  const malformed = await f.request(familyPaths[0], { Authorization: 'Bearer malformed' });
  assert.equal(malformed.status, 401);
  const unavailable = await f.request(familyPaths[0], { Authorization: `Bearer ${token}` });
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { success: false, error: { code: 'BUS_AUTH_UNAVAILABLE' } });
  assert.deepEqual(f.calls, []);
});
