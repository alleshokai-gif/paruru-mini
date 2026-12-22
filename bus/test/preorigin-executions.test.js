import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listDayExecutions } from '../observation/preorigin-executions.js';

const config = { project: 'p', region: 'r', sourceJob: 'j' };
const bounds = { start: '2026-12-02T15:00:00Z', end: '2026-12-03T15:00:00Z' };
const mk = (...times) => times.map(createTime => ({ createTime }));

test('walks only until before the JST day and filters both boundaries', async () => {
  const pages = [
    { executions: mk('2026-12-03T15:00:00Z', '2026-12-03T00:00:00Z'), nextPageToken: 'p+2' },
    { executions: [], nextPageToken: 'p3' },
    { executions: mk('2026-12-02T15:00:00Z', '2026-12-02T14:59:59Z'), nextPageToken: 'huge-older-history' },
  ];
  const requests = [];
  const client = { request({ url }) {
    requests.push(url);
    assert.ok(pages.length, 'must not page into older history');
    return { data: pages.shift() };
  } };
  assert.deepEqual(await listDayExecutions(client, config, bounds),
    mk('2026-12-03T00:00:00Z', '2026-12-02T15:00:00Z'));
  assert.deepEqual(requests.map(u => new URL(u).searchParams.get('pageToken')), [null, 'p+2', 'p3']);
});

test('returns an empty observed day only when older data proves the bound', async () => {
  const client = { request() {
    return { data: { executions: mk('2026-11-29T00:00:00Z'), nextPageToken: 'more' } };
  } };
  assert.deepEqual(await listDayExecutions(client, config, bounds), []);
});

test('fails closed for invalid API ordering or unproven pagination completion', async () => {
  const invalidOrder = { request() { return { data: { executions: mk('2026-12-02T14:59:59Z', '2026-12-03T00:00:00Z') } }; } };
  await assert.rejects(listDayExecutions(invalidOrder, config, bounds), /EXECUTION_ORDER_INVALID/);
  const partial = { request() { return { data: { executions: mk('2026-12-03T00:00:00Z'), nextPageToken: 'more' } }; } };
  await assert.rejects(listDayExecutions(partial, config, bounds), /EXECUTION_PAGE_LIMIT/);
});
