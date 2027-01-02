'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');

const HOME = 'fixture-home';
const learner = { homeId: HOME, memberUserId: 'second_son', role: 'self_record' };
const admin = { homeId: HOME, memberUserId: 'father', role: 'admin' };
const jpeg = (fill = 1, size = 64) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(size, fill), Buffer.from([0xff, 0xd9])]);
const plain = value => JSON.parse(JSON.stringify(value));

const FOLDER = 'synthetic_photo_folder_01';
function setup({ actor = learner, folderId = FOLDER } = {}) {
  const env = { actor, files: [], history: [], logs: [], driveCalls: 0, locked: false, lockFree: true, canonicalHome: HOME };
  const folder = (id, name = 'みほん_小テスト写真', access = 'PRIVATE') => ({
    getId: () => id, getName: () => name, isTrashed: () => false, getSharingAccess: () => access,
    getFilesByName(wanted) { assert.ok(env.locked); return iterate(env.files.filter(file => file.name === wanted)); },
    createFile(blob) {
      assert.ok(env.locked);
      const file = { name: blob.name, folder: id, trashed: false, size: blob.bytes.length,
        getId: () => 'file-' + env.files.indexOf(file), isTrashed: () => file.trashed, setTrashed(v) { if (env.trashFails) throw new Error('private fixture text'); file.trashed = v; env.history.push(file.name.slice(0, 3) + v); },
        getSize: () => env.badSize ?? file.size, getMimeType: () => blob.type, getSharingAccess: () => env.fileAccess || 'PRIVATE' };
      env.files.push(file);
      if (env.createThrows) throw new Error('private fixture text');
      return file;
    },
  });
  const iterate = list => { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; };
  env.folder = folder;
  env.folders = [folder(FOLDER)];
  const context = vm.createContext({
    authorizeCapability_(who, capability) { assert.equal(capability, 'home.read'); if (who.denyHome) throw new Error('no'); },
    resolveFirebaseAuthenticatedActor_() {
      if (!env.actor) throw Object.assign(new Error('private fixture text'), { code: 'AUTH_TOKEN_INVALID' });
      return env.actor;
    },
    isActorFeatureAllowed_: (who, feature) => { assert.equal(feature, 'daily-study'); return !who.denyStudy; },
    PALURU_CALENDAR_SERVICE_HOME_SECRET: 'fixture', loadInternalCalendarSecret_: () => env.canonicalHome,
    json_: plain,
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      base64Decode: text => { env.decoded = true; return Array.from(new Int8Array(Buffer.from(text, 'base64'))); },
      computeDigest: (algorithm, bytes) => Array.from(new Int8Array(crypto.createHash(algorithm).update(Uint8Array.from(bytes, b => b & 255)).digest())),
      newBlob: (bytes, type, name) => ({ bytes, type, name }),
    },
    ScriptApp: { getOAuthToken: () => 'synthetic-token' },
    UrlFetchApp: { fetch(url, options) {
      assert.equal(url, 'https://logging.googleapis.com/v2/entries:write');
      if (env.logThrows) throw new Error('private fixture text');
      env.logs.push(...JSON.parse(options.payload).entries.map(entry => entry.jsonPayload));
    } },
    LockService: { getScriptLock: () => ({ tryLock: () => env.lockFree && (env.locked = true), releaseLock: () => { env.locked = false; } }) },
    DriveApp: {
      Access: { PRIVATE: 'PRIVATE' },
      getFolderById(id) { env.driveCalls++; const found = env.folders.find(f => f.getId() === id); if (!found) throw new Error('gone'); return found; },
      getFileById: id => env.files[Number(id.slice(5))],
    },
  });
  for (const file of ['StudySapuriLearningService', 'StudyRewardService', 'StudyPhotoService']) {
    vm.runInContext(fs.readFileSync(`gas/${file}.js`, 'utf8').replace("STUDY_PHOTO_FOLDER_ID = ''", `STUDY_PHOTO_FOLDER_ID = '${folderId}'`), context);
  }
  env.send = (bytes = jpeg(), fields = {}) => context.studyPhoto_({ action: 'studyPhoto.submit', auth: {},
    image: Buffer.isBuffer(bytes) ? bytes.toString('base64') : bytes, ...fields });
  env.route = body => {
    const json = context.json_;
    vm.runInContext(fs.readFileSync('gas/Code.js', 'utf8'), context);
    context.json_ = json;
    return context.doPost({ postData: { contents: JSON.stringify(body) } });
  };
  return env;
}
const code = response => { assert.equal(response.success, false); assert.deepEqual(response.data, {}); return response.error.code; };

test('a learner photo is stored once, read back, and answered without file details', () => {
  const env = setup();
  const first = env.send();
  assert.deepEqual(first, { success: true, schemaVersion: 'study-photo-1.0', data: { saved: true, duplicate: false, test: false }, error: null, message: 'ok' });
  assert.match(env.files[0].name, /^PALURU提出_[0-9a-f]{24}\.jpg$/);
  assert.equal(env.send().data.duplicate, true);
  assert.equal(env.files.length, 1);
  assert.equal(env.send(jpeg(2)).data.duplicate, false);
  assert.equal(env.files.length, 2);
  env.files[0].trashed = true;
  assert.equal(env.send().data.duplicate, false, 'a deleted photo can be submitted again');
  assert.equal(env.locked, false);
});

test('only the learner and an administrator naming the learner may submit', () => {
  const target = { target: 'second_son' };
  for (const [actor, fields, expected] of [
    [null, {}, 'UNAUTHENTICATED'],
    [{ ...learner, denyHome: true }, {}, 'FORBIDDEN'], [{ ...learner, denyStudy: true }, {}, 'FORBIDDEN'],
    [{ ...learner, homeId: 'other' }, {}, 'FORBIDDEN'], [{ ...admin, homeId: 'other' }, target, 'FORBIDDEN'],
    [{ ...learner, role: '' }, {}, 'FORBIDDEN'], [{ ...learner, role: 'guardian' }, {}, 'FORBIDDEN'],
    [{ homeId: HOME, memberUserId: 'mother', role: 'self_record', featureAccess: { 'daily-study': true } }, target, 'FORBIDDEN'],
    [{ homeId: HOME, memberUserId: 'mother', role: 'guardian' }, target, 'FORBIDDEN'],
    [learner, target, 'INVALID_INPUT'], [learner, { test: true }, 'INVALID_INPUT'],
    [admin, {}, 'INVALID_INPUT'], [admin, { target: 'mother' }, 'INVALID_INPUT'], [admin, { ...target, test: 'yes' }, 'INVALID_INPUT'],
    [learner, { folder: 'x' }, 'INVALID_INPUT'], [learner, { memberUserId: 'second_son' }, 'INVALID_INPUT'],
  ]) {
    const env = setup({ actor });
    assert.equal(code(env.send(jpeg(), fields)), expected, JSON.stringify([actor, fields]));
    assert.equal(env.driveCalls, 0);
    assert.equal(env.decoded, undefined);
  }
});

test('an administrator test is named apart from real papers', () => {
  const env = setup({ actor: admin });
  assert.equal(env.send(jpeg(), { target: 'second_son', test: true }).data.test, true);
  assert.equal(env.send(jpeg(), { target: 'second_son' }).data.test, false);
  assert.match(env.files[0].name, /^テスト用_成績に入れない_/);
  assert.match(env.files[1].name, /^PALURU提出_/);
});

test('a test photo is saved, checked and removed, so the folder never offers it as a paper', () => {
  const env = setup({ actor: admin }), trial = { target: 'second_son', test: true };
  const visible = () => env.files.filter(file => !file.trashed).map(file => file.name);
  assert.deepEqual(env.send(jpeg(), trial).data, { saved: true, duplicate: false, test: true });
  assert.deepEqual(visible(), []);
  assert.equal(env.send(jpeg(), trial).data.duplicate, true);
  assert.equal(env.files.length, 1);

  // A real submission of the same picture is still its own single, visible file.
  assert.equal(env.send(jpeg(), { target: 'second_son' }).data.duplicate, false);
  assert.equal(env.send(jpeg(), { target: 'second_son' }).data.duplicate, true);
  assert.equal(visible().length, 1);
  assert.match(visible()[0], /^PALURU提出_/);
  assert.deepEqual(env.history, ['テスト' + true]);

  // A test left behind by a failed removal is reported as failed, and the next try removes it.
  const stuck = Object.assign(setup({ actor: admin }), { trashFails: true });
  assert.equal(code(stuck.send(jpeg(), trial)), 'SERVICE_UNAVAILABLE');
  stuck.trashFails = false;
  assert.equal(stuck.send(jpeg(), trial).data.duplicate, true);
  assert.equal(stuck.files.length, 1);
  assert.equal(stuck.files[0].trashed, true);
});

test('each administrator test leaves one anonymous log line; real papers and refused callers leave none', () => {
  const trial = { target: 'second_son', test: true }, env = setup({ actor: admin });
  env.send(jpeg(), trial);
  env.send(jpeg(), trial);
  env.send('@@@@', trial);
  env.lockFree = false;
  env.send(jpeg(), trial);
  assert.deepEqual(env.logs.map(line => line.result), ['saved', 'duplicate', 'INVALID_FILE', 'BUSY']);
  for (const line of env.logs) {
    assert.deepEqual(Object.keys(line), ['event', 'result', 'ref', 'ms']);
    assert.match(line.ref, /^([0-9a-f]{8})?$/);
  }
  assert.equal(env.logs[0].ref, env.logs[1].ref);

  const real = setup({ actor: admin });
  real.send(jpeg(), { target: 'second_son' });
  const own = setup();
  own.send();
  own.send(jpeg(), trial);
  const stranger = setup({ actor: null });
  stranger.send(jpeg(), trial);
  assert.deepEqual([...real.logs, ...own.logs, ...stranger.logs], []);

  const down = Object.assign(setup({ actor: admin }), { logThrows: true });
  assert.equal(down.send(jpeg(), trial).data.saved, true);
});

test('only complete JPEG files of a bounded size reach Drive', () => {
  const cut = jpeg().subarray(0, -2), png = Buffer.from('89504e470d0a1a0a0000ffd9', 'hex');
  for (const bad of ['', '@@@@', 'abc', undefined, 5, cut, png]) {
    const env = setup();
    assert.equal(code(env.send(Buffer.isBuffer(bad) ? bad : 'x', Buffer.isBuffer(bad) ? {} : { image: bad })), 'INVALID_FILE');
    assert.equal(env.driveCalls, 0);
  }
  const env = setup();
  assert.equal(code(env.send(jpeg(1, 6 * 1024 * 1024 + 9))), 'FILE_TOO_LARGE');
  assert.equal(env.decoded, undefined);
});

test('an unset, missing, public, renamed or deleted folder stops the submission', () => {
  assert.match(fs.readFileSync('gas/StudyPhotoService.js', 'utf8'), /^const STUDY_PHOTO_FOLDER_ID = '';$/m, 'Git never holds the folder ID');
  assert.equal(code(setup({ folderId: '' }).send()), 'NOT_CONFIGURED');
  for (const [change, expected] of [
    [() => [], 'SERVICE_UNAVAILABLE'],
    [env => [env.folder(FOLDER, '別のフォルダ')], 'NOT_CONFIGURED'],
    [env => [env.folder(FOLDER, 'みほん_小テスト写真', 'ANYONE_WITH_LINK')], 'NOT_CONFIGURED'],
    [env => [{ ...env.folder(FOLDER), isTrashed: () => true }], 'NOT_CONFIGURED'],
  ]) {
    const env = setup();
    env.folders = change(env);
    assert.equal(code(env.send()), expected);
    assert.equal(env.files.length, 0);
  }
});

test('a retry trusts an earlier copy only when that copy is still complete and private', () => {
  for (const change of [{ badSize: 1 }, { fileAccess: 'ANYONE_WITH_LINK' }]) {
    const env = setup();
    env.send();
    Object.assign(env, change);
    assert.equal(code(env.send()), 'SERVICE_UNAVAILABLE');
  }
});

test('a failed or altered save is never reported as submitted', () => {
  for (const change of [{ badSize: 1 }, { fileAccess: 'ANYONE_WITH_LINK' }]) {
    const env = Object.assign(setup(), change);
    assert.equal(code(env.send()), 'SERVICE_UNAVAILABLE');
    assert.equal(env.files[0].trashed, true);
    assert.equal(env.locked, false);
  }
  const broken = Object.assign(setup(), { createThrows: true });
  assert.doesNotMatch(JSON.stringify(broken.send()), /private fixture text/);
  assert.equal(code(Object.assign(setup(), { lockFree: false }).send()), 'BUSY');
});

test('the action is routed for POST', () => {
  const env = setup();
  assert.equal(env.route({ action: 'studyPhoto.submit', auth: {}, image: jpeg().toString('base64') }).data.saved, true);
});
