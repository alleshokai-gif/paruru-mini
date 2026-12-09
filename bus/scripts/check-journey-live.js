// Local public Hub and family-boundary smoke. Only normalized counts and public route metadata are printed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readLocalToken } from './local-secret.js';

let child, phase = 'startup';
try {
  const token = readLocalToken(), reservation = createServer();
  reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening');
  const port = reservation.address().port; await new Promise((resolve) => reservation.close(resolve));
  let output = '', unsafe = false;
  child = spawn(process.execPath, [fileURLToPath(new URL('../runtime/start.js', import.meta.url))], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), windowsHide: true,
    env: { ...process.env, NODE_ENV: 'development', PORT: String(port), ALLOWED_ORIGINS: 'http://127.0.0.1:8788',
      ODPT_ACCESS_TOKEN: token }, stdio: ['ignore', 'pipe', 'pipe']
  });
  const consume = (chunk) => { output += chunk.toString(); if (output.includes(token)) unsafe = true; };
  child.stdout.on('data', consume); child.stderr.on('data', consume);
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let index = 0; index < 100; index++) {
    try { ready = (await fetch(`${base}/health`, { signal: AbortSignal.timeout(500) })).ok; } catch { /* startup */ }
    if (ready) break; if (child.exitCode !== null) break; await delay(50);
  }
  assert.ok(ready);
  const request = async (path, expectedStatus = 200) => {
    const response = await fetch(`${base}${path}`, { headers: { Origin: 'http://127.0.0.1:8788' },
      signal: AbortSignal.timeout(30000) });
    assert.equal(response.status, expectedStatus); assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://127.0.0.1:8788');
    const body = await response.text(); assert.ok(!body.includes(token)); return JSON.parse(body);
  };
  phase = 'p0'; const p0 = await request('/api/bus/arrivals');
  assert.equal(p0.directions.length, 4); assert.ok(p0.directions.every((row) => row.arrivals.length === 3));
  phase = 'existing_hubs';
  for (const [id, count] of [['kibukihoncho', 4], ['mizonokuchi-minamiguchi', 1]]) {
    const hub = await request(`/api/bus/hub?id=${id}`); assert.equal(hub.decisionGroups.length, count);
  }
  phase = 'family_boundary';
  for (const path of ['/api/bus/family-hub?id=fixture', '/api/bus/family-journey?id=fixture'])
    assert.equal((await request(path, 401)).error.code, 'BUS_AUTH_REQUIRED');
  assert.equal(p0.positionUiEnabled, false); assert.equal(unsafe, false);
  console.log(JSON.stringify({ status: 'P2_5_JOURNEY_LIVE_PASS', p0Directions: 4,
    familyBoundary: 'auth_required', positionUiEnabled: false, secretLeak: false }));
} catch (error) {
  const code = /^[A-Z0-9_]+$/.test(error?.message || '') ? error.message
    : error?.name === 'AssertionError' ? 'ASSERTION_FAILED' : 'UNKNOWN';
  console.log(JSON.stringify({ status: 'P2_5_JOURNEY_LIVE_FAILED', phase, code })); process.exitCode = 1;
} finally { child?.kill(); }
