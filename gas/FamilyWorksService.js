const FAMILY_WORKS_FOLDER = 'PALURU家族の作品';
const FAMILY_WORK_SCHEMA = 'family-work-1.0';
const FAMILY_WORK_ID = /^w-\d{8}-[a-z0-9]{4}$/;
const FAMILY_WORK_FILENAME = /^(w-\d{8}-[a-z0-9]{4})\.json$/;
const FAMILY_WORKS_MAX_ITEMS = 50;
const FAMILY_WORK_MAX_FILE_BYTES = 600 * 1024;
const FAMILY_WORK_MAX_HTML_BYTES = 512 * 1024;

function familyWorks_(body) {
  try {
    const get = body?.action === 'familyWorks.get';
    const keys = get ? ['action', 'auth', 'workId'] : ['action', 'auth'];
    if (!body || typeof body !== 'object' || Array.isArray(body)
        || (!get && body.action !== 'familyWorks.list')
        || !Object.keys(body).every(key => keys.includes(key))
        || (get && (typeof body.workId !== 'string' || body.workId.length !== 15 || !FAMILY_WORK_ID.test(body.workId)))) {
      throw familyWorksError_('INVALID_INPUT');
    }
    familyWorksAuthorize_(body);
    const source = familyWorksFindFolder_();
    const data = get ? familyWorksGet_(source, body.workId) : familyWorksList_(source);
    return json_({ success: true, schemaVersion: FAMILY_WORK_SCHEMA, data, error: null, message: 'ok' });
  } catch (error) {
    const safe = ['FORBIDDEN', 'UNAUTHENTICATED', 'INVALID_INPUT', 'NOT_CONFIGURED', 'INVALID_SOURCE', 'NOT_FOUND', 'SERVICE_UNAVAILABLE'];
    const code = safe.includes(error?.code) ? error.code : 'SERVICE_UNAVAILABLE';
    return json_({ success: false, schemaVersion: FAMILY_WORK_SCHEMA, data: {}, error: { code }, message: 'family works request failed' });
  }
}

function familyWorksError_(code) {
  return Object.assign(new Error(code), { code });
}

function familyWorksAuthorize_(body) {
  let actor;
  try { actor = resolveHandballVideoReadActor_(body, 'family-works'); }
  catch (error) {
    throw familyWorksError_(/^AUTH_/.test(String(error?.code || '')) ? 'UNAUTHENTICATED' : 'FORBIDDEN');
  }
  try { handballVideoHome_(actor); }
  catch (error) {
    const code = error?.code;
    throw familyWorksError_(code === 'SERVICE_UNAVAILABLE' ? code : code === 'CONFIGURATION_ERROR' ? 'NOT_CONFIGURED' : 'FORBIDDEN');
  }
}

function familyWorksPrivate_(item) {
  return !item.isTrashed() && item.getSharingAccess() === DriveApp.Access.PRIVATE;
}

function familyWorksEmail_(user) {
  return (user?.getEmail() || '').trim().toLowerCase();
}

function familyWorksEmails_(item, owner = item.getOwner()) {
  return [owner, ...item.getEditors(), ...item.getViewers()].map(familyWorksEmail_);
}

function familyWorksWithinParentAccess_(item, allowedEmails, executorEmail) {
  const editors = [item.getOwner(), ...item.getEditors()].map(familyWorksEmail_);
  // Drive returns empty grant lists when the executor can only view the item.
  return editors.includes(executorEmail)
    && editors.every(email => allowedEmails.has(email))
    && item.getViewers().map(familyWorksEmail_).every(email => allowedEmails.has(email));
}

function familyWorksOnlyParent_(item) {
  const parents = item.getParents();
  if (!parents.hasNext()) return null;
  const parent = parents.next();
  return parents.hasNext() ? null : parent;
}

function familyWorksFindFolder_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw familyWorksError_('NOT_CONFIGURED');
  const parent = familyWorksOnlyParent_(DriveApp.getFileById(spreadsheet.getId()));
  if (!parent || !familyWorksPrivate_(parent)) throw familyWorksError_('NOT_CONFIGURED');
  // The executing user's Drive root provides the owner under the existing Drive scope.
  const executorEmail = familyWorksEmail_(DriveApp.getRootFolder().getOwner());
  const parentOwner = parent.getOwner();
  if (!executorEmail || familyWorksEmail_(parentOwner) !== executorEmail) throw familyWorksError_('NOT_CONFIGURED');
  const allowedEmails = new Set(familyWorksEmails_(parent, parentOwner));
  const parentId = parent.getId();
  const folders = parent.searchFolders(`title = '${FAMILY_WORKS_FOLDER}' and trashed = false`);
  let found = null;
  while (folders.hasNext()) {
    const folder = folders.next();
    if (folder.getName() !== FAMILY_WORKS_FOLDER) continue;
    if (found || !familyWorksPrivate_(folder) || familyWorksOnlyParent_(folder)?.getId() !== parentId
        || allowedEmails.has('') || !familyWorksWithinParentAccess_(folder, allowedEmails, executorEmail)) {
      throw familyWorksError_('NOT_CONFIGURED');
    }
    found = { folder, allowedEmails, executorEmail };
  }
  return found;
}

function familyWorksPublishedAt_(value) {
  if (typeof value !== 'string') return false;
  const iso = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!iso || !Number.isFinite(Date.parse(value)) || value.slice(11, 13) === '24') return false;
  const midnight = new Date(iso[1] + 'T00:00:00Z');
  return Number.isFinite(midnight.getTime()) && midnight.toISOString().slice(0, 10) === iso[1];
}

function familyWorksRead_(file, workId) {
  const size = file.getSize();
  if (size < 1 || size > FAMILY_WORK_MAX_FILE_BYTES) throw familyWorksError_('INVALID_SOURCE');
  const blob = file.getBlob();
  const text = blob.getDataAsString('UTF-8');
  const utf8 = Utilities.newBlob(text).getBytes();
  // Drive metadata can change between getSize and getBlob. Reject malformed UTF-8 too.
  if (utf8.length > FAMILY_WORK_MAX_FILE_BYTES
      || (text.includes('\uFFFD') && utf8.join(',') !== blob.getBytes().join(','))) {
    throw familyWorksError_('INVALID_SOURCE');
  }
  let work;
  try { work = JSON.parse(text); }
  catch (_) { throw familyWorksError_('INVALID_SOURCE'); }
  if (!work || work.schema !== FAMILY_WORK_SCHEMA || work.workId !== workId
      || !Number.isSafeInteger(work.contentVersion) || work.contentVersion < 1
      || typeof work.title !== 'string' || !work.title.trim() || Array.from(work.title).length > 40
      || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(work.title)
      || !familyWorksPublishedAt_(work.publishedAt) || typeof work.html !== 'string'
      || Utilities.newBlob(work.html).getBytes().length > FAMILY_WORK_MAX_HTML_BYTES) {
    throw familyWorksError_('INVALID_SOURCE');
  }
  return { workId, contentVersion: work.contentVersion, title: work.title, publishedAt: work.publishedAt, html: work.html };
}

function familyWorksList_(source) {
  const works = [];
  const filesByWorkId = new Map();
  let skipped = 0;
  if (source) {
    const { folder, allowedEmails, executorEmail } = source;
    const files = folder.getFiles();
    while (files.hasNext()) {
      const file = files.next();
      if (file.isTrashed()) continue;
      const filename = file.getName();
      const name = FAMILY_WORK_FILENAME.exec(filename);
      if (!name || filename !== name[0]) { skipped++; continue; }
      const workId = name[1];
      if (filesByWorkId.has(workId)) {
        skipped += filesByWorkId.get(workId) ? 2 : 1;
        filesByWorkId.set(workId, null);
      } else filesByWorkId.set(workId, file);
    }
    for (const [workId, file] of filesByWorkId) {
      if (!file) continue;
      if (!familyWorksPrivate_(file) || !familyWorksWithinParentAccess_(file, allowedEmails, executorEmail)) {
        skipped++;
        continue;
      }
      try {
        const { html, ...metadata } = familyWorksRead_(file, workId);
        works.push(metadata);
      } catch (_) { skipped++; }
    }
  }
  works.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || a.workId.localeCompare(b.workId));
  skipped += Math.max(0, works.length - FAMILY_WORKS_MAX_ITEMS);
  return { works: works.slice(0, FAMILY_WORKS_MAX_ITEMS), skipped, readAt: new Date().toISOString() };
}

function familyWorksGet_(source, workId) {
  if (!source) throw familyWorksError_('NOT_FOUND');
  const { folder, allowedEmails, executorEmail } = source;
  const filename = workId + '.json';
  const files = folder.searchFiles(`title = '${filename}' and trashed = false`);
  let found = null;
  while (files.hasNext()) {
    const file = files.next();
    if (file.getName() !== filename || file.isTrashed()) continue;
    if (found) throw familyWorksError_('INVALID_SOURCE');
    found = file;
  }
  if (!found || !familyWorksPrivate_(found) || !familyWorksWithinParentAccess_(found, allowedEmails, executorEmail)) {
    throw familyWorksError_('NOT_FOUND');
  }
  return { work: familyWorksRead_(found, workId) };
}
