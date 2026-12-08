import assert from "node:assert/strict";
import { test } from "node:test";
import { createGcsStore } from "../storage.js";

test("the GCS adapter creates with generation zero and recognizes only 412 as a duplicate", async () => {
  let errorCode;
  const store = createGcsStore({
    file(name) {
      assert.equal(name, "events/fixture-id.json");
      return {
        async save(value, options) {
          assert.deepEqual(JSON.parse(value), { fixture: true });
          assert.deepEqual(options.preconditionOpts, { ifGenerationMatch: 0 });
          assert.equal(options.contentType, "application/json");
          assert.equal(options.resumable, false);
          if (errorCode) throw Object.assign(new Error(), { code: errorCode });
        },
      };
    },
  });
  assert.equal(await store.create("events/fixture-id.json", { fixture: true }), true);
  errorCode = 412;
  assert.equal(await store.create("events/fixture-id.json", { fixture: true }), false);
  errorCode = 403;
  await assert.rejects(store.create("events/fixture-id.json", { fixture: true }), { code: 403 });
});

test("the GCS adapter pins the downloaded generation and guards expired subscription deletion", async () => {
  const generation = "1780000000000001";
  const store = createGcsStore({
    file(name, options) {
      assert.equal(name, "subscriptions/owner/fixture.json");
      return {
        async getMetadata() { return [{ generation }]; },
        async download() {
          assert.deepEqual(options, { generation });
          return [Buffer.from('{"fixture":true}')];
        },
        async delete(preconditions) {
          assert.deepEqual(preconditions, { ifGenerationMatch: generation });
          throw Object.assign(new Error(), { code: 412 });
        },
      };
    },
  });
  const key = "subscriptions/owner/fixture.json";
  const result = await store.getVersioned(key);
  assert.deepEqual(result, { value: { fixture: true }, version: generation });
  assert.equal(await store.remove(key, result.version), false);
});

test("the GCS adapter keeps the remaining scan budget on subsequent listing pages", async () => {
  const calls = [];
  const prefix = "event-order/";
  const store = createGcsStore({
    async getFiles(query) {
      calls.push(query);
      return query.pageToken ? [[{ name: prefix + "2" }, { name: prefix + "3" }], { pageToken: "unused" }]
        : [[{ name: prefix + "1" }], { pageToken: "next" }];
    },
  });
  assert.deepEqual(await store.list(prefix, 3), [prefix + "1", prefix + "2", prefix + "3"]);
  assert.deepEqual(calls, [
    { prefix, pageToken: undefined, maxResults: 3, autoPaginate: false },
    { prefix, pageToken: "next", maxResults: 2, autoPaginate: false },
  ]);
});
