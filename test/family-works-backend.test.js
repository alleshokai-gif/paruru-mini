'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { ACCESS_TAB, ACCESS_HEADERS, HOME, createWorld } = require('./fixtures/member-access-world');

const ID = 'w-20260101-abcd';
const NEWER = 'w-20260102-ef01';
const FOLDER = 'PALURU家族の作品';
const SHEET_ID = 'bound-sheet';
const PARENT_ID = 'bound-parent';
const EXECUTOR = 'a@example.com';
const CREATOR = 'b@example.com';
const VIEWER = 'c@example.com';
const OUTSIDER = 'outside@example.com';
const HTML = '<!doctype html>\n<p>見本クイズ</p>\n';
const record = (workId = ID, changes = {}) => ({
  schema: 'family-work-1.0', workId, title: '見本クイズ', contentVersion: 1,
  publishedAt: '2026-01-01T09:00:00+09:00', html: HTML, ...changes,
});

const user = email => ({ getEmail: () => email });

function item(name, { owner = CREATOR, trashed = false, shared = 'PRIVATE', editors = [EXECUTOR], viewers = [] } = {}) {
  return {
    name, trashed,
    getName: () => name, isTrashed() { return this.trashed; }, getSharingAccess: () => shared,
    getOwner: () => user(owner), getEditors: () => editors.map(user), getViewers: () => viewers.map(user),
  };
}

function file(id = ID, body = record(id), flags) {
  const entry = { ...item(id + '.json', flags), reads: 0 };
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return Object.assign(entry, {
    getSize: () => bytes.length,
    getBlob() {
      entry.reads++;
      return { getDataAsString: () => bytes.toString('utf8'), getBytes: () => [...bytes] };
    },
  });
}

function iterator(entries) {
  let i = 0;
  return { hasNext: () => i < entries.length, next: () => entries[i++] };
}

function search(entries, query) {
  const match = /^title = '([^']+)' and trashed = false$/.exec(query);
  assert(match);
  return iterator(entries.filter(entry => !entry.trashed && entry.name === match[1]));
}

function parent({ id = PARENT_ID, folders = [], ...flags } = {}) {
  const dir = { ...item('parent', { owner: EXECUTOR, editors: [CREATOR], ...flags }), searches: 0 };
  dir.getId = () => id;
  dir.searchFolders = query => { dir.searches++; return search(folders, query); };
  return dir;
}

function folder(entries, { parents = [parent()], subfolders = [], ...flags } = {}) {
  const dir = { ...item(FOLDER, flags), searches: 0 };
  dir.getParents = () => iterator(parents);
  dir.getFiles = () => { dir.searches++; return iterator(entries); };
  dir.searchFiles = query => { dir.searches++; return search(entries, query); };
  dir.getFolders = () => { dir.searches++; return iterator(subfolders); };
  return dir;
}

function world(folders = [], { parentFlags, sheetParents = [parent({ ...parentFlags, folders })] } = {}) {
  const w = createWorld();
  w.context.SpreadsheetApp.getActiveSpreadsheet().getId = () => SHEET_ID;
  w.context.DriveApp = {
    Access: { PRIVATE: 'PRIVATE' },
    getRootFolder() {
      w.control.privateReads++;
      return item('root', { owner: EXECUTOR.toUpperCase() });
    },
    getFileById(id) {
      w.control.privateReads++;
      assert.equal(id, SHEET_ID);
      return { getParents: () => iterator(sheetParents) };
    },
  };
  w.context.Utilities.newBlob = text => ({ getBytes: () => [...Buffer.from(text)] });
  return Object.assign(w, {
    list: (who = 'owner') => w.call(who, 'familyWorks.list'),
    get: (workId = ID, who = 'owner') => w.call(who, 'familyWorks.get', { workId }),
  });
}

const code = response => response.error?.code;

test('POST validates the action and exact keys before accessing Drive; GET is unavailable', () => {
  const w = world();
  for (const invalid of [
    { action: 'familyWorks.list', workId: ID }, { action: 'familyWorks.list', homeId: HOME },
    { action: 'familyWorks.get' }, { action: 'familyWorks.get', workId: ID + '\n' },
    { action: 'familyWorks.get', workId: '../demo' }, { action: 'familyWorks.get', workId: ID, token: 'fixture' },
  ]) assert.equal(code(w.post({ ...invalid, auth: w.auth('owner') })), 'INVALID_INPUT');
  assert.equal(w.context.doGet({ parameter: { action: 'familyWorks.list' } }).success, false);
  assert.equal(w.control.privateReads, 0);
});

test('both endpoints deny missing login, other households, role-less members and feature deny before Drive', () => {
  const w = world();
  w.tabs[ACCESS_TAB] = [ACCESS_HEADERS, ['', HOME, 'second_son', 'family-works', 'deny', 'father']];
  for (const action of ['familyWorks.list', 'familyWorks.get']) {
    const payload = action.endsWith('.get') ? { workId: ID } : {};
    assert.equal(code(w.post({ action, ...payload })), 'UNAUTHENTICATED');
    for (const who of ['other', 'member', 'learner']) assert.equal(code(w.call(who, action, payload)), 'FORBIDDEN');
  }
  assert.equal(w.control.privateReads, 0);
  w.tabs[ACCESS_TAB] = [ACCESS_HEADERS];
  for (const who of ['owner', 'parent', 'learner']) assert.equal(w.list(who).success, true);
});

test('only the active spreadsheet Drive parent is searched, even when another private parent has the same owner', () => {
  const unread = file();
  const otherFolders = [];
  const other = parent({ id: 'other-parent', folders: otherFolders });
  const mismatched = folder([unread], { parents: [other] });
  otherFolders.push(mismatched);
  const children = [];
  const bound = parent({ folders: children });
  const w = world([], { sheetParents: [bound] });
  assert.deepEqual(w.list().data.works, []);
  assert.equal(code(w.get()), 'NOT_FOUND');
  const eligible = folder([file()]);
  children.push(eligible);
  assert.deepEqual(w.list().data.works.map(work => work.workId), [ID]);
  assert.equal(w.get().data.work.html, HTML);
  assert.equal(bound.searches, 4);
  assert.equal(other.searches, 0);
  assert.equal(mismatched.searches, 0);
  // A stale scoped search result with a different parent ID is still rejected.
  children.push(mismatched);
  assert.equal(code(w.list()), 'NOT_CONFIGURED');
  assert.equal(code(w.get()), 'NOT_CONFIGURED');
  assert.equal(mismatched.searches, 0);
  assert.equal(unread.reads, 0);
});

test('a missing, ambiguous, non-private or differently owned spreadsheet parent is NOT_CONFIGURED', () => {
  for (const sheetParents of [
    [], [parent(), parent({ id: 'other-parent' })], [parent({ owner: OUTSIDER })],
    [parent({ shared: 'ANYONE_WITH_LINK' })], [parent({ trashed: true })],
  ]) {
    const w = world([], { sheetParents });
    assert.equal(code(w.list()), 'NOT_CONFIGURED');
    assert.equal(code(w.get()), 'NOT_CONFIGURED');
    assert(sheetParents.every(dir => dir.searches === 0));
  }
});

test('only absent live matching folders give an empty list; ambiguous or invalid matches are NOT_CONFIGURED', () => {
  const missing = world([folder([], { trashed: true })]);
  assert.deepEqual(missing.list().data.works, []);
  assert.equal(code(missing.get()), 'NOT_FOUND');
  for (const flags of [
    { parents: [] }, { parents: [parent(), parent({ id: 'other-parent' })] }, { shared: 'ANYONE' },
    { editors: [], viewers: [] },
  ]) {
    const dir = folder([], flags);
    const w = world([dir]);
    assert.equal(code(w.list()), 'NOT_CONFIGURED');
    assert.equal(code(w.get()), 'NOT_CONFIGURED');
    assert.equal(dir.searches, 0);
  }
  const ambiguous = world([folder([]), folder([])]);
  assert.equal(code(ambiguous.list()), 'NOT_CONFIGURED');
  assert.equal(code(ambiguous.get()), 'NOT_CONFIGURED');
});

test('a B-owned folder and file can inherit the A-owned parent grants regardless of email case', () => {
  const live = file(ID, record(), { editors: [EXECUTOR.toUpperCase()], viewers: [VIEWER.toUpperCase()] });
  const w = world([folder([live], { viewers: [VIEWER] })], { parentFlags: { editors: [CREATOR.toUpperCase()], viewers: [VIEWER] } });
  assert.deepEqual(w.list().data.works.map(work => work.workId), [ID]);
  assert.equal(w.get().data.work.html, HTML);
});

test('folders with an outsider or a blank email in their grants or parent grants are NOT_CONFIGURED', () => {
  const unread = file();
  for (const flags of [
    { owner: OUTSIDER }, { editors: [EXECUTOR, OUTSIDER] }, { viewers: [OUTSIDER] },
    { owner: '' }, { editors: [EXECUTOR, ''] }, { viewers: [''] },
  ]) {
    const dir = folder([unread], flags);
    const w = world([dir]);
    assert.equal(code(w.list()), 'NOT_CONFIGURED');
    assert.equal(code(w.get()), 'NOT_CONFIGURED');
    assert.equal(dir.searches, 0);
  }
  const dir = folder([unread]);
  for (const parentFlags of [{ owner: '' }, { editors: [CREATOR, ''] }, { viewers: [''] }]) {
    const w = world([dir], { parentFlags });
    assert.equal(code(w.list()), 'NOT_CONFIGURED');
    assert.equal(code(w.get()), 'NOT_CONFIGURED');
  }
  const w = world([dir]);
  w.context.DriveApp.getRootFolder = () => item('root', { owner: '' });
  assert.equal(code(w.list()), 'NOT_CONFIGURED');
  assert.equal(code(w.get()), 'NOT_CONFIGURED');
  assert.equal(dir.searches, 0);
  assert.equal(unread.reads, 0);
});

test('ineligible files are counted without reading; list drops HTML and get observes withdrawal', () => {
  const live = file(ID, record(), { owner: EXECUTOR, editors: [] });
  const invalidFlags = [
    { owner: OUTSIDER }, { shared: 'ANYONE_WITH_LINK' }, { editors: [EXECUTOR, OUTSIDER] },
    { viewers: [OUTSIDER] }, { owner: '' }, { editors: [EXECUTOR, ''] }, { viewers: [''] },
    { editors: [], viewers: [] },
  ];
  const privateRejected = [
    file(ID, record(), { trashed: true }),
    ...invalidFlags.map((flags, i) => file(`w-20260103-fi0${i}`, undefined, flags)),
  ];
  const entries = [live, ...privateRejected];
  const w = world([folder(entries)]);
  const listed = w.list().data;
  assert.deepEqual(listed.works, [{ workId: ID, contentVersion: 1, title: '見本クイズ', publishedAt: record().publishedAt }]);
  assert.equal(listed.skipped, invalidFlags.length);
  assert(Number.isFinite(Date.parse(listed.readAt)));
  assert.equal(w.get().data.work.html, HTML);
  for (const entry of privateRejected.slice(1)) assert.equal(code(w.get(entry.name.slice(0, -5))), 'NOT_FOUND');
  assert(privateRejected.every(entry => entry.reads === 0));
  live.trashed = true;
  assert.equal(code(w.get()), 'NOT_FOUND');
  assert.deepEqual(w.list().data.works, []);
});

test('a withdrawn version is ignored when listing a live file with the same work ID', () => {
  const withdrawn = file(ID, record(), { trashed: true });
  const live = file(ID, record(ID, { contentVersion: 2 }));
  const { works, skipped } = world([folder([withdrawn, live])]).list().data;
  assert.deepEqual(works, [{ workId: ID, contentVersion: 2, title: '見本クイズ', publishedAt: record().publishedAt }]);
  assert.equal(skipped, 0);
  assert.equal(withdrawn.reads, 0);
});

test('duplicates count before sharing checks, regardless of order, and neither file is read', () => {
  const live = file();
  for (const flags of [{ shared: 'ANYONE_WITH_LINK' }, { editors: [], viewers: [] }]) {
    const ineligible = file(ID, record(), flags);
    for (const duplicates of [[live, ineligible], [ineligible, live], [ineligible, file(ID, record(), flags)]]) {
      const w = world([folder(duplicates)]);
      const { works, skipped } = w.list().data;
      assert.deepEqual(works, []);
      assert.equal(skipped, 2);
      assert.equal(code(w.get()), 'INVALID_SOURCE');
      assert(duplicates.every(entry => entry.reads === 0));
    }
  }
});

test('nested files are neither listed nor opened', () => {
  const nested = file(NEWER);
  const subfolder = folder([nested]);
  const w = world([folder([file()], { subfolders: [subfolder] })]);
  assert.deepEqual(w.list().data.works.map(work => work.workId), [ID]);
  assert.equal(code(w.get(NEWER)), 'NOT_FOUND');
  assert.equal(subfolder.searches, 0);
  assert.equal(nested.reads, 0);
});

test('invalid JSON, duplicate IDs, invalid fields and UTF-8 byte limits fail safely', () => {
  const invalid = [
    file(ID, 'fixture malformed'), file(ID, record(NEWER)),
    file(ID, record(ID, { contentVersion: 0 })), file(ID, record(ID, { title: '見本\u0085' })),
    file(ID, record(ID, { title: '題'.repeat(41) })), file(ID, record(ID, { publishedAt: '2026-02-30T09:00:00Z' })),
    file(ID, record(ID, { html: 'あ'.repeat(175_000) })), file(ID, Buffer.alloc(600 * 1024 + 1, 65)),
    file(ID, Buffer.from(JSON.stringify(record(ID, { title: 'X' })).replace('"X"', '"\u00ff"'), 'latin1')),
  ];
  for (const entry of invalid) {
    const w = world([folder([entry])]);
    const listed = w.list().data;
    assert.deepEqual(listed.works, []);
    assert.equal(listed.skipped, 1);
    const failed = w.get();
    assert.equal(code(failed), 'INVALID_SOURCE');
    assert.deepEqual(failed.data, {});
    assert.doesNotMatch(JSON.stringify(failed), /fixture malformed|見本|w-20260101/);
  }
  assert.equal(invalid[7].reads, 0);
  const duplicates = [file(), file(), file()];
  const w = world([folder(duplicates)]);
  assert.equal(w.list().data.skipped, 3);
  assert.equal(code(w.get()), 'INVALID_SOURCE');
  assert(duplicates.every(entry => entry.reads === 0));
});

test('list returns the newest 50, comparing instants instead of date strings', () => {
  const many = Array.from({ length: 51 }, (_, index) => {
    const id = 'w-20260101-' + index.toString(36).padStart(4, '0');
    return file(id, record(id, { publishedAt: '2026-01-01T00:00:00Z' }));
  });
  const latest = file(NEWER, record(NEWER, { publishedAt: '2025-12-31T20:00:00-05:00' }));
  const { works, skipped } = world([folder([...many, latest])]).list().data;
  assert.equal(works.length, 50);
  assert.equal(works[0].workId, NEWER);
  assert.equal(skipped, 2);
});
