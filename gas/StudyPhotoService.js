// kaz-context#777: saves one test-paper photo to the family's existing private Drive folder,
// the same folder the family agent already reads. Git keeps the folder ID empty, which refuses every
// submission; the release fills it in from the live version. Never log or return file details.
const STUDY_PHOTO_ACTION = 'studyPhoto.submit';
const STUDY_PHOTO_SCHEMA = 'study-photo-1.0';
const STUDY_PHOTO_LEARNER = 'second_son';
const STUDY_PHOTO_MAX_BYTES = 6 * 1024 * 1024;
const STUDY_PHOTO_FOLDER_ID = '';
const STUDY_PHOTO_FOLDER_ENDING = '_小テスト写真';
const STUDY_PHOTO_ERRORS = ['FORBIDDEN', 'UNAUTHENTICATED', 'INVALID_INPUT', 'INVALID_FILE',
  'FILE_TOO_LARGE', 'NOT_CONFIGURED', 'BUSY', 'SERVICE_UNAVAILABLE'];

function studyPhoto_(body) {
  const started = Date.now();
  let test = false, ref = '';
  try {
    if (!studySapuriObject_(body) || body.action !== STUDY_PHOTO_ACTION
        || !Object.keys(body).every(key => ['action', 'auth', 'image', 'target', 'test'].includes(key))) {
      throw studySapuriError_('INVALID_INPUT');
    }
    // Authorization completes before the photo is decoded or Drive is touched.
    test = studyPhotoAuthorize_(body);
    const bytes = studyPhotoBytes_(body.image);
    const digest = studyPhotoDigest_(bytes);
    ref = digest.slice(0, 8);
    const saved = studyPhotoSave_(bytes, test, digest);
    if (test) studyPhotoEvidence_(saved.duplicate ? 'duplicate' : 'saved', ref, started);
    return json_({ success: true, schemaVersion: STUDY_PHOTO_SCHEMA,
      data: { saved: true, duplicate: saved.duplicate, test: test }, error: null, message: 'ok' });
  } catch (error) {
    const code = STUDY_PHOTO_ERRORS.includes(error && error.code) ? error.code : 'SERVICE_UNAVAILABLE';
    if (test) studyPhotoEvidence_(code, ref, started);
    return json_({ success: false, schemaVersion: STUDY_PHOTO_SCHEMA, data: {}, error: { code: code }, message: 'study photo request failed' });
  }
}

// One log line per administrator test, so its result can be checked without asking the person who sent
// it. `saved` means the file was read back and then seen in the trash. No name, file, ID or picture is
// written, real submissions are never logged, and a logging failure does not change the answer.
function studyPhotoEvidence_(result, ref, started) {
  try {
    UrlFetchApp.fetch('https://logging.googleapis.com/v2/entries:write', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': 'paluru-bus' },
      payload: JSON.stringify({ entries: [{ logName: 'projects/paluru-bus/logs/paluru-study-photo', resource: { type: 'global' },
        jsonPayload: { event: 'study-photo-test', result: result, ref: ref, ms: Date.now() - started } }] }),
    });
  } catch (_) { /* evidence only */ }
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

// The one configured folder, checked on every request. Anything unexpected stops the submission.
function studyPhotoFolder_() {
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(STUDY_PHOTO_FOLDER_ID)) throw studySapuriError_('NOT_CONFIGURED');
  let usable = false, folder;
  try {
    folder = DriveApp.getFolderById(STUDY_PHOTO_FOLDER_ID);
    usable = !folder.isTrashed() && folder.getName().endsWith(STUDY_PHOTO_FOLDER_ENDING)
      && folder.getSharingAccess() === DriveApp.Access.PRIVATE;
  } catch (_) { throw studySapuriError_('SERVICE_UNAVAILABLE'); }
  if (!usable) throw studySapuriError_('NOT_CONFIGURED');
  return folder;
}

function studyPhotoIntact_(file, bytes) {
  return file.getSize() === bytes.length && file.getMimeType() === 'image/jpeg'
    && file.getSharingAccess() === DriveApp.Access.PRIVATE;
}

// A test proves the save and then leaves the folder at once, so the family agent that turns the
// folder's photos into records and rewards has no test photo to read.
function studyPhotoSettle_(file, test) {
  if (test && !file.isTrashed()) file.setTrashed(true);
  return file.isTrashed() === test;
}

function studyPhotoDigest_(bytes) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)
    .map(value => ('0' + (value & 0xff).toString(16)).slice(-2)).join('').slice(0, 24);
}

function studyPhotoSave_(bytes, test, digest) {
  const folder = studyPhotoFolder_();
  // The name comes from the picture itself, so sending the same picture again finds the first copy.
  const name = (test ? 'テスト用_成績に入れない_' : 'PALURU提出_') + digest + '.jpg';
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw studySapuriError_('BUSY');
  try {
    const existing = folder.getFilesByName(name);
    while (existing.hasNext()) {
      const file = existing.next();
      if ((test || !file.isTrashed()) && studyPhotoIntact_(file, bytes)) {
        if (!studyPhotoSettle_(file, test)) throw studySapuriError_('SERVICE_UNAVAILABLE');
        return { duplicate: true };
      }
    }
    const created = folder.createFile(Utilities.newBlob(bytes, 'image/jpeg', name));
    // Report success only after reading the stored file back.
    let intact = false;
    try {
      const stored = DriveApp.getFileById(created.getId());
      intact = !stored.isTrashed() && studyPhotoIntact_(stored, bytes) && studyPhotoSettle_(stored, test);
    } finally {
      if (!intact) { try { created.setTrashed(true); } catch (_) { /* the request already fails */ } }
    }
    if (!intact) throw studySapuriError_('SERVICE_UNAVAILABLE');
    return { duplicate: false };
  } finally {
    lock.releaseLock();
  }
}
