// kaz-context#777: saves one test-paper photo to the family's existing private Drive folder,
// the same folder the family agent already reads. The folder is found by its fixed name ending,
// so neither its ID nor a person's name is kept in Git. Never log or return file details.
const STUDY_PHOTO_ACTION = 'studyPhoto.submit';
const STUDY_PHOTO_SCHEMA = 'study-photo-1.0';
const STUDY_PHOTO_LEARNER = 'second_son';
const STUDY_PHOTO_MAX_BYTES = 6 * 1024 * 1024;
const STUDY_PHOTO_FOLDER_ENDING = '小テスト写真';
const STUDY_PHOTO_FOLDER_NAME = /^[^_]+_小テスト写真$/;
const STUDY_PHOTO_FOLDER_CACHE_KEY = 'study-photo-folder-id-v1';
const STUDY_PHOTO_ERRORS = ['FORBIDDEN', 'UNAUTHENTICATED', 'INVALID_INPUT', 'INVALID_FILE',
  'FILE_TOO_LARGE', 'NOT_CONFIGURED', 'BUSY', 'SERVICE_UNAVAILABLE'];

function studyPhoto_(body) {
  try {
    if (!studySapuriObject_(body) || body.action !== STUDY_PHOTO_ACTION
        || !Object.keys(body).every(key => ['action', 'auth', 'image', 'target', 'test'].includes(key))) {
      throw studySapuriError_('INVALID_INPUT');
    }
    // Authorization completes before the photo is decoded or Drive is touched.
    const test = studyPhotoAuthorize_(body);
    const bytes = studyPhotoBytes_(body.image);
    const saved = studyPhotoSave_(bytes, test);
    return json_({ success: true, schemaVersion: STUDY_PHOTO_SCHEMA,
      data: { saved: true, duplicate: saved.duplicate, test: test }, error: null, message: 'ok' });
  } catch (error) {
    const code = STUDY_PHOTO_ERRORS.includes(error && error.code) ? error.code : 'SERVICE_UNAVAILABLE';
    return json_({ success: false, schemaVersion: STUDY_PHOTO_SCHEMA, data: {}, error: { code: code }, message: 'study photo request failed' });
  }
}

// Returns true for an administrator's connection test, false for the learner's real submission.
function studyPhotoAuthorize_(body) {
  const actor = studyRewardActor_(body);
  const admin = actor.role === 'admin';
  const learner = actor.role === 'self_record' && actor.memberUserId === STUDY_PHOTO_LEARNER
    && isActorFeatureAllowed_(actor, 'daily-study');
  if (!admin && !learner) throw studySapuriError_('FORBIDDEN');
  studySapuriCanonicalHome_(actor, {});
  // An administrator must name whose paper it is; the learner can only submit their own.
  const valid = admin ? body.target === STUDY_PHOTO_LEARNER && (body.test === undefined || body.test === true)
    : body.target === undefined && body.test === undefined;
  if (!valid) throw studySapuriError_('INVALID_INPUT');
  return body.test === true;
}

function studyPhotoBytes_(image) {
  if (typeof image !== 'string' || !image || image.length % 4 !== 0) throw studySapuriError_('INVALID_FILE');
  if (image.length > Math.ceil(STUDY_PHOTO_MAX_BYTES / 3) * 4) throw studySapuriError_('FILE_TOO_LARGE');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(image)) throw studySapuriError_('INVALID_FILE');
  let bytes;
  try { bytes = Utilities.base64Decode(image); } catch (_) { throw studySapuriError_('INVALID_FILE'); }
  const at = index => Number(bytes[index]) & 0xff;
  const end = bytes.length;
  if (end < 8 || at(0) !== 0xff || at(1) !== 0xd8 || at(2) !== 0xff || at(end - 2) !== 0xff || at(end - 1) !== 0xd9) {
    throw studySapuriError_('INVALID_FILE');
  }
  return bytes;
}

function studyPhotoUsableFolder_(folder) {
  return !folder.isTrashed() && STUDY_PHOTO_FOLDER_NAME.test(folder.getName())
    && folder.getSharingAccess() === DriveApp.Access.PRIVATE;
}

// Zero matches = not configured; two or more = ambiguous. Both stop, never guess.
function studyPhotoFolder_() {
  let cache = null, cachedId = null;
  try {
    cache = CacheService.getScriptCache();
    cachedId = cache.get(STUDY_PHOTO_FOLDER_CACHE_KEY);
  } catch (_) { cache = null; }
  if (cachedId) {
    try {
      const cached = DriveApp.getFolderById(cachedId);
      if (studyPhotoUsableFolder_(cached)) return cached;
    } catch (_) { /* fall through to a fresh lookup */ }
  }
  const folders = DriveApp.searchFolders("title contains '" + STUDY_PHOTO_FOLDER_ENDING + "' and trashed = false");
  let found = null;
  while (folders.hasNext()) {
    const folder = folders.next();
    if (!studyPhotoUsableFolder_(folder)) continue;
    if (found) throw studySapuriError_('NOT_CONFIGURED');
    found = folder;
  }
  if (!found) throw studySapuriError_('NOT_CONFIGURED');
  if (cache) { try { cache.put(STUDY_PHOTO_FOLDER_CACHE_KEY, found.getId(), 21600); } catch (_) { /* optional */ } }
  return found;
}

function studyPhotoSave_(bytes, test) {
  const folder = studyPhotoFolder_();
  // The name comes from the picture itself, so sending the same picture again finds the first copy.
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)
    .map(value => ('0' + (value & 0xff).toString(16)).slice(-2)).join('').slice(0, 24);
  const name = (test ? 'テスト用_成績に入れない_' : 'PALURU提出_') + digest + '.jpg';
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw studySapuriError_('BUSY');
  try {
    const existing = folder.getFilesByName(name);
    while (existing.hasNext()) {
      const file = existing.next();
      if (!file.isTrashed() && file.getSize() === bytes.length) return { duplicate: true };
    }
    const created = folder.createFile(Utilities.newBlob(bytes, 'image/jpeg', name));
    // Report success only after reading the stored file back.
    let intact = false;
    try {
      const stored = DriveApp.getFileById(created.getId());
      intact = stored.getSize() === bytes.length && stored.getMimeType() === 'image/jpeg'
        && stored.getSharingAccess() === DriveApp.Access.PRIVATE;
    } finally {
      if (!intact) { try { created.setTrashed(true); } catch (_) { /* the request already fails */ } }
    }
    if (!intact) throw studySapuriError_('SERVICE_UNAVAILABLE');
    return { duplicate: false };
  } finally {
    lock.releaseLock();
  }
}
