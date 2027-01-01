const PALURU_USERS_SHEET_NAME = 'PALURU_Users';
const PALURU_USERS_HEADERS = ['userAccountId', 'provider', 'providerSubject', 'displayName', 'status', 'createdAt', 'updatedAt'];
const PALURU_PENDING_EMAIL_CACHE_PREFIX = 'paluru_pending_email_v1_';
const PALURU_PENDING_EMAIL_CACHE_SECONDS = 21600;
const PALURU_USER_STATUS = Object.freeze({ pending_link: true, linked: true, disabled: true });

function ensurePaluruUsersSheet_() {
  return ensureMembershipSheet_(SpreadsheetApp.getActiveSpreadsheet(), PALURU_USERS_SHEET_NAME, PALURU_USERS_HEADERS);
}

function authSessionResolve_(body, transportTrace, overrides) {
  try {
    const context = getFirebaseMembershipContext_(body, overrides, transportTrace);
    const response = json_({ success: true, data: context, message: 'authenticated actor resolved' });
    recordAuthTransport_(transportTrace, 'RESPONSE_READY', { outcome: 'success' });
    return response;
  } catch (error) {
    invalidateFirebaseAuthenticatedActorReadCache_(body, overrides);
    const code = normalizeAuthRegistrationErrorCode_(error && error.code);
    // MEMBERSHIP_NOT_FOUND may be a link that stopped before the member row was written.
    if (code !== 'IDENTITY_NOT_MAPPED' && code !== 'MEMBERSHIP_NOT_FOUND') {
      recordAuthTransport_(transportTrace, 'AUTH_SESSION_REJECTED', {
        classification: 'business', outcome: 'unresolved', errorCode: code
      });
      const response = json_({ success: false, data: {}, error: { code: code }, message: code });
      recordAuthTransport_(transportTrace, 'RESPONSE_READY', {
        classification: 'business', outcome: 'unresolved', errorCode: code
      });
      return response;
    }
    try {
      const applicant = verifyPaluruApplicant_(body && body.auth && body.auth.idToken, overrides && overrides.verifier);
      const verified = applicant.verified;
      const account = getPaluruUserByIdentity_(verified.provider, verified.providerSubject);
      const pending = Boolean(account && account.status === 'pending_link');
      const nextCode = pending ? 'MEMBER_LINK_PENDING' : (code === 'IDENTITY_NOT_MAPPED' ? 'REGISTRATION_REQUIRED' : code);
      recordAuthTransport_(transportTrace, 'AUTH_SESSION_REJECTED', {
        classification: 'business', outcome: 'unresolved', errorCode: nextCode
      });
      // For the admin's list only; the answer to the waiting person does not carry the address.
      if (pending) rememberPendingEmail_(account.userAccountId, applicant.email);
      const response = json_({ success: false, data: {}, error: { code: nextCode }, message: nextCode });
      recordAuthTransport_(transportTrace, 'RESPONSE_READY', {
        classification: 'business', outcome: 'unresolved', errorCode: nextCode
      });
      return response;
    } catch (lookupError) {
      const lookupCode = normalizeAuthRegistrationErrorCode_(lookupError && lookupError.code);
      recordAuthTransport_(transportTrace, 'AUTH_SESSION_REJECTED', {
        classification: 'business', outcome: 'unresolved', errorCode: lookupCode
      });
      const response = json_({ success: false, data: {}, error: { code: lookupCode }, message: lookupCode });
      recordAuthTransport_(transportTrace, 'RESPONSE_READY', {
        classification: 'business', outcome: 'unresolved', errorCode: lookupCode
      });
      return response;
    }
  }
}

function authSessionInvalidate_(body, overrides) {
  try {
    resolveFirebaseAuthenticatedActor_(body || {}, overrides);
    invalidateFirebaseAuthenticatedActorReadCache_(body, overrides);
    return json_({ success: true, data: {}, message: 'authenticated read cache invalidated' });
  } catch (error) {
    const code = normalizeAuthRegistrationErrorCode_(error && error.code);
    invalidateFirebaseAuthenticatedActorReadCache_(body, overrides);
    return json_({ success: false, data: {}, error: { code: code }, message: code });
  }
}

function recordAuthTransport_(trace, stage, values) {
  if (typeof recordMiniTransportTrace_ === 'function') recordMiniTransportTrace_(trace, stage, values);
}

function registerPaluruUser_(body) {
  const input = body || {};
  const displayName = sanitizePaluruRegistrationDisplayName_(input.displayName);
  const auth = input.auth && typeof input.auth === 'object' ? input.auth : {};
  if (String(auth.provider || '') !== 'firebase') throw paluruUserError_('AUTH_PROVIDER_NOT_ALLOWED');
  const applicant = verifyPaluruApplicant_(auth.idToken);
  const verified = applicant.verified;
  if (!isPlainTextSubject_(verified.providerSubject)) throw paluruUserError_('AUTH_TOKEN_INVALID');

  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    try {
      resolveHomeIdentity_(verified.provider, verified.providerSubject);
      throw paluruUserError_('ALREADY_LINKED');
    } catch (error) {
      const code = String(error && error.code || '');
      if (code !== 'IDENTITY_NOT_MAPPED') throw error;
    }

    const existing = getPaluruUserByIdentity_(verified.provider, verified.providerSubject);
    if (existing) {
      if (existing.status === 'disabled') throw paluruUserError_('USER_ACCOUNT_DISABLED');
      if (existing.status === 'pending_link') rememberPendingEmail_(existing.userAccountId, applicant.email);
      return {
        status: existing.status,
        displayName: existing.displayName,
      };
    }

    const sheet = ensurePaluruUsersSheet_();
    const now = nowTokyoString_();
    const userAccountId = 'usr_' + String(Utilities.getUuid()).replace(/-/g, '');
    sheet.appendRow([
      userAccountId,
      verified.provider,
      verified.providerSubject,
      displayName,
      'pending_link',
      now,
      now,
    ]);
    // Persist before the lock is released, or a second device could register the same account again.
    SpreadsheetApp.flush();
    rememberPendingEmail_(userAccountId, applicant.email);
    return { status: 'pending_link', displayName: displayName };
  } finally {
    lock.releaseLock();
  }
}

function listPendingPaluruUserLinks_(body) {
  const actor = resolveFirebaseAuthenticatedActor_(body || {});
  if (actor.role !== 'admin') throw paluruUserError_('FORBIDDEN');

  // Read only: nothing is created here, even before the first registration.
  const userSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PALURU_USERS_SHEET_NAME);
  const pendingRows = (userSheet ? readRowsByHeaders_(userSheet, PALURU_USERS_HEADERS) : []).filter(function(row) {
    return row.status === 'pending_link';
  });

  const memberSheet = getRequiredHomeMembershipSheet_(HOME_MEMBERS_SHEET_NAME, HOME_MEMBERS_HEADERS);
  const memberRows = readMembershipRowsByName_(memberSheet);
  const identityRows = readMembershipRowsByName_(
    getRequiredHomeMembershipSheet_(HOME_IDENTITIES_SHEET_NAME, HOME_IDENTITIES_HEADERS)
  );
  const members = Object.keys(HOME_MEMBER_POLICY).filter(function(memberUserId) {
    return getLinkableMemberState_(actor.homeId, memberUserId, memberRows) !== 'conflict'
      && !hasActiveIdentityForMember_(actor.homeId, memberUserId, identityRows);
  }).map(toLinkMember_);

  return {
    users: pendingRows.map(function(row) {
      const user = {
        userAccountId: row.userAccountId,
        displayName: row.displayName,
        createdAt: formatRegisteredAt_(row.createdAt),
        accountEmail: readPendingEmail_(row.userAccountId),
      };
      // A link that stopped half-way keeps its approved member; only that one can be continued.
      const started = findIdentityRows_(row.provider, row.providerSubject, identityRows);
      if (started.length) {
        const memberUserId = started[0].memberUserId.trim();
        const resumable = started.length === 1 && started[0].status === 'active' && started[0].homeId.trim() === actor.homeId
          && Object.prototype.hasOwnProperty.call(HOME_MEMBER_POLICY, memberUserId)
          && getLinkableMemberState_(actor.homeId, memberUserId, memberRows) !== 'conflict';
        user.members = resumable ? [toLinkMember_(memberUserId)] : [];
      }
      return user;
    }),
    members: members,
    roster: Object.keys(HOME_MEMBER_POLICY).map(function(memberUserId) {
      return describeRosterMember_(actor.homeId, memberUserId, memberRows, identityRows);
    }),
  };
}

// Read-only view of what the sheets say now, so the admin can check it before linking anybody.
function describeRosterMember_(homeId, memberUserId, memberRows, identityRows) {
  const sameMember = function(row) {
    return row.homeId.trim() === String(homeId) && row.memberUserId.trim() === String(memberUserId);
  };
  const rows = memberRows.filter(sameMember);
  const links = identityRows.filter(function(row) { return sameMember(row) && row.status === 'active'; });
  const usable = rows.length === 1 && isUsableMemberRow_(homeId, memberUserId, rows[0]);
  let state = 'check';
  if (!rows.length && !links.length) {
    state = getLinkableMemberState_(homeId, memberUserId, memberRows) === 'missing' ? 'no_row' : 'role_undecided';
  }
  if (usable && !links.length) state = 'not_linked';
  if (usable && links.length === 1 && findIdentityRows_(links[0].provider, links[0].providerSubject, identityRows).length === 1) {
    state = 'active';
  }
  return Object.assign(toLinkMember_(memberUserId), { role: rows.length === 1 ? rows[0].role : '', state: state });
}

function toLinkMember_(memberUserId) {
  return { memberUserId: memberUserId, displayName: HOME_MEMBER_POLICY[memberUserId].displayName };
}

function linkPaluruUserToMember_(body) {
  const input = body || {};
  const actor = resolveFirebaseAuthenticatedActor_(input);
  if (actor.role !== 'admin') throw paluruUserError_('FORBIDDEN');
  const userAccountId = String(input.userAccountId || '').trim();
  const memberUserId = String(input.targetMemberUserId || '').trim();
  if (!userAccountId || !memberUserId) throw paluruUserError_('INVALID_INPUT');

  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const accountState = getPaluruUserRowStateById_(userAccountId);
    if (!accountState || (accountState.row.status !== 'pending_link' && accountState.row.status !== 'linked')) {
      throw paluruUserError_('REGISTRATION_NOT_PENDING');
    }

    // Every check comes before the first write.
    if (!Object.prototype.hasOwnProperty.call(HOME_MEMBER_POLICY, memberUserId)) throw paluruUserError_('MEMBERSHIP_NOT_FOUND');
    const policy = HOME_MEMBER_POLICY[memberUserId];
    const memberSheet = getRequiredHomeMembershipSheet_(HOME_MEMBERS_SHEET_NAME, HOME_MEMBERS_HEADERS);
    const memberState = getLinkableMemberState_(actor.homeId, memberUserId, readMembershipRowsByName_(memberSheet));
    if (memberState === 'conflict') throw paluruUserError_('MEMBERSHIP_CONFLICT');

    const identitySheet = getRequiredHomeMembershipSheet_(HOME_IDENTITIES_SHEET_NAME, HOME_IDENTITIES_HEADERS);
    const identityRows = readMembershipRowsByName_(identitySheet);
    const provider = accountState.row.provider;
    const providerSubject = accountState.row.providerSubject;
    const started = findIdentityRows_(provider, providerSubject, identityRows);
    if (started.length) requireSameLink_(resolveHomeIdentity_(provider, providerSubject), actor.homeId, memberUserId);
    const otherRows = identityRows.filter(function(row) { return started.indexOf(row) < 0; });
    if (hasActiveIdentityForMember_(actor.homeId, memberUserId, otherRows)) throw paluruUserError_('MEMBER_ALREADY_LINKED');
    // A finished account that lost its identity or member row is damaged data, not a new registration.
    if (accountState.row.status === 'linked' && (!started.length || memberState === 'missing')) {
      throw paluruUserError_('REGISTRATION_NOT_PENDING');
    }
    if (!started.length) {
      if (!isPlainTextSubject_(providerSubject)) throw paluruUserError_('USER_ACCOUNT_CONFLICT');
      // The admin must have been shown the address Google verified for exactly this registration.
      const accountEmail = readPendingEmail_(userAccountId);
      if (!accountEmail || String(input.accountEmail || '') !== accountEmail) throw paluruUserError_('ACCOUNT_CHECK_REQUIRED');
    }

    // Order: identity, member row, account status. The identity records the approved pair
    // first, so an interrupted link can only be continued with the same person and member.
    // Until the member row exists, that person still cannot sign in.
    const now = nowTokyoString_();
    if (!started.length) {
      appendMembershipRowByName_(identitySheet, {
        homeId: actor.homeId,
        memberUserId: memberUserId,
        provider: provider,
        providerSubject: providerSubject,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      });
      SpreadsheetApp.flush();
      requireSameLink_(resolveHomeIdentity_(provider, providerSubject), actor.homeId, memberUserId);
    }
    if (memberState === 'missing') {
      appendMembershipRowByName_(memberSheet, {
        homeId: actor.homeId,
        memberUserId: memberUserId,
        displayName: policy.displayName,
        role: HOME_MEMBER_LINK_DEFAULT_ROLE[memberUserId],
        status: 'active',
        createdAt: now,
        updatedAt: now,
      });
      SpreadsheetApp.flush();
      if (getLinkableMemberState_(actor.homeId, memberUserId, readMembershipRowsByName_(memberSheet)) !== 'existing') {
        throw paluruUserError_('MEMBERSHIP_CONFLICT');
      }
    }
    if (accountState.row.status !== 'linked') {
      const updated = accountState.values.slice();
      updated[accountState.headerMap.status] = 'linked';
      updated[accountState.headerMap.updatedAt] = now;
      accountState.sheet.getRange(accountState.rowNumber, 1, 1, accountState.headers.length).setValues([updated]);
      SpreadsheetApp.flush();
    }

    forgetPendingEmail_(userAccountId);
    return { status: 'linked', memberUserId: memberUserId, displayName: policy.displayName };
  } finally {
    // Success paths already flushed; after an error, keep the original error code.
    try { SpreadsheetApp.flush(); } catch (_) {}
    lock.releaseLock();
  }
}

// 'existing': one usable row. 'missing': no row, and one may be created.
// 'conflict': anything else (disabled, duplicate, renamed, unknown or too strong role, no default role).
function getLinkableMemberState_(homeId, memberUserId, memberRows) {
  const rows = memberRows.filter(function(row) {
    return row.homeId.trim() === String(homeId) && row.memberUserId.trim() === String(memberUserId);
  });
  if (rows.length === 0) {
    return Object.prototype.hasOwnProperty.call(HOME_MEMBER_LINK_DEFAULT_ROLE, memberUserId) ? 'missing' : 'conflict';
  }
  const usable = rows.length === 1 && isUsableMemberRow_(homeId, memberUserId, rows[0])
    && !(HOME_MEMBER_ORDINARY_ROLE_ONLY[memberUserId] && ['', 'self_record'].indexOf(rows[0].role) < 0);
  return usable ? 'existing' : 'conflict';
}

// The same row test as sign-in.
function isUsableMemberRow_(homeId, memberUserId, row) {
  return row.status === 'active' && row.homeId === String(homeId) && row.memberUserId === String(memberUserId)
    && isHomeMemberPolicyMatch_(row) && isHomeMemberAccessRole_(row.role);
}

function readMembershipRowsByName_(sheet) {
  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(String);
  // A repeated column could hide an existing row, so stop instead of guessing.
  if (headers.some(function(header, index) { return header && headers.indexOf(header) !== index; })) {
    throw paluruUserError_('SCHEMA_MISMATCH');
  }
  return values.slice(1).map(function(row) {
    const out = {};
    headers.forEach(function(header, index) { out[header] = String(row[index] == null ? '' : row[index]); });
    return out;
  });
}

function appendMembershipRowByName_(sheet, record) {
  const headers = sheet.getDataRange().getValues()[0].map(String);
  sheet.appendRow(headers.map(function(header) {
    return Object.prototype.hasOwnProperty.call(record, header) ? record[header] : '';
  }));
}

function getPaluruUserByIdentity_(provider, providerSubject) {
  const normalizedProvider = String(provider || '').trim();
  const normalizedSubject = String(providerSubject || '').trim();
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PALURU_USERS_SHEET_NAME);
  if (!sheet) return null;
  const rows = readRowsByHeaders_(sheet, PALURU_USERS_HEADERS).filter(function(row) {
    return row.provider === normalizedProvider && row.providerSubject === normalizedSubject;
  });
  if (rows.length > 1) throw paluruUserError_('USER_ACCOUNT_CONFLICT');
  return rows[0] || null;
}

function getPaluruUserRowStateById_(userAccountId) {
  const sheet = getRequiredHomeMembershipSheet_(PALURU_USERS_SHEET_NAME, PALURU_USERS_HEADERS);
  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(String);
  const headerMap = headers.reduce(function(out, header, index) { out[header] = index; return out; }, {});
  const matches = [];
  for (let index = 1; index < values.length; index += 1) {
    if (String(values[index][headerMap.userAccountId] || '') === userAccountId) matches.push(index);
  }
  if (matches.length !== 1) return null;
  const rowIndex = matches[0];
  const rowValues = values[rowIndex].slice();
  const row = {};
  headers.forEach(function(header, index) { row[header] = String(rowValues[index] == null ? '' : rowValues[index]); });
  return {
    sheet: sheet,
    headers: headers,
    headerMap: headerMap,
    rowNumber: rowIndex + 1,
    values: rowValues,
    row: row,
  };
}

// Sign-in trims these two columns, so the checks here do the same.
function hasActiveIdentityForMember_(homeId, memberUserId, identityRows) {
  return identityRows.some(function(row) {
    return row.homeId.trim() === String(homeId) && row.memberUserId.trim() === String(memberUserId) && row.status === 'active';
  });
}

// Ids are stored in a cell: accept only those a sheet keeps as plain text.
function isPlainTextSubject_(value) {
  return /^[A-Za-z0-9]+$/.test(value) && isNaN(Number(value));
}

// Verifies as usual and also returns the address of the Google account. The address stays out of
// the verifier result, so it reaches no actor, trace or sheet.
function verifyPaluruApplicant_(idToken, verifierOverrides) {
  const overrides = verifierOverrides || {};
  const lookup = typeof overrides.lookupAccount === 'function' ? overrides.lookupAccount : lookupFirebaseAccount_;
  let account = null;
  const verified = verifyFirebaseIdToken_(idToken, Object.assign({}, overrides, {
    lookupAccount: function(token, config) { account = lookup(token, config); return account; },
  }));
  return { verified: verified, email: googleAccountEmail_(account) };
}

function googleAccountEmail_(account) {
  if (!account || account.emailVerified !== true) return '';
  const google = (account.providerUserInfo || []).filter(function(item) { return item && item.providerId === 'google.com'; });
  const email = google.length === 1 ? String(google[0].email || '').trim().toLowerCase() : '';
  return email.length <= 254 && /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(email) ? email : '';
}

// Held for at most six hours and only until the link; renewed when the waiting person opens PALURU.
// Losing it never blocks registration or sign-in, only the link.
function rememberPendingEmail_(userAccountId, email) {
  // An address that cannot be renewed must not leave an older one behind.
  forgetPendingEmail_(userAccountId);
  if (!email) return;
  try {
    CacheService.getScriptCache().put(PALURU_PENDING_EMAIL_CACHE_PREFIX + userAccountId, email, PALURU_PENDING_EMAIL_CACHE_SECONDS);
  } catch (_) {}
}

function readPendingEmail_(userAccountId) {
  try {
    return String(CacheService.getScriptCache().get(PALURU_PENDING_EMAIL_CACHE_PREFIX + userAccountId) || '');
  } catch (_) {
    return '';
  }
}

function forgetPendingEmail_(userAccountId) {
  try { CacheService.getScriptCache().remove(PALURU_PENDING_EMAIL_CACHE_PREFIX + userAccountId); } catch (_) {}
}

function findIdentityRows_(provider, providerSubject, identityRows) {
  return identityRows.filter(function(row) {
    return row.provider === String(provider) && row.providerSubject === String(providerSubject);
  });
}

function requireSameLink_(identity, homeId, memberUserId) {
  if (identity.homeId !== homeId || identity.memberUserId !== memberUserId) throw paluruUserError_('IDENTITY_MAPPING_CONFLICT');
}

// A sheet turns the stored text into a date; show both forms the same way, in Tokyo time.
function formatRegisteredAt_(value) {
  const text = String(value || '');
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(text)) return text.slice(0, 19).replace('T', ' ');
  const date = new Date(text);
  return isNaN(date.getTime()) ? '' : Utilities.formatDate(date, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss');
}

function readRowsByHeaders_(sheet, expectedHeaders) {
  const values = sheet.getDataRange().getValues();
  // A sheet whose header was never written reads as one blank cell; the next registration completes it.
  if (!values.length || (values.length === 1 && values[0].length <= 1 && !String(values[0][0] || ''))) return [];
  const headers = values[0].map(String);
  if (headers.length !== expectedHeaders.length || !expectedHeaders.every(function(header, index) { return headers[index] === header; })) {
    throw paluruUserError_('SCHEMA_MISMATCH');
  }
  return values.slice(1).filter(function(row) {
    return row.some(function(value) { return String(value == null ? '' : value).trim() !== ''; });
  }).map(function(row) {
    const out = {};
    headers.forEach(function(header, index) { out[header] = String(row[index] == null ? '' : row[index]); });
    return out;
  });
}

function sanitizePaluruRegistrationDisplayName_(value) {
  const displayName = String(value || '').trim().replace(/\s+/g, ' ');
  // The name is stored in a spreadsheet cell; never accept text a sheet reads as a formula.
  // An address belongs in no sheet either, even when typed as the name.
  if (!displayName || displayName.length > 40 || /^[=+\-@]/.test(displayName) || /[@\uff20]/.test(displayName)) throw paluruUserError_('INVALID_DISPLAY_NAME');
  return displayName;
}

function normalizeAuthRegistrationErrorCode_(code) {
  const allowed = Object.freeze({
    AUTH_CONFIGURATION_ERROR: true,
    AUTH_TOKEN_INVALID: true,
    AUTH_TOKEN_EXPIRED: true,
    AUTH_PROJECT_MISMATCH: true,
    AUTH_UID_MISMATCH: true,
    AUTH_PROVIDER_NOT_ALLOWED: true,
    AUTH_USER_DISABLED: true,
    AUTH_SESSION_REVOKED: true,
    AUTH_VERIFIER_UNAVAILABLE: true,
    IDENTITY_NOT_MAPPED: true,
    IDENTITY_MAPPING_CONFLICT: true,
    IDENTITY_DISABLED: true,
    MEMBERSHIP_NOT_FOUND: true,
    MEMBERSHIP_CONFLICT: true,
    FORBIDDEN: true,
    REGISTRATION_REQUIRED: true,
    MEMBER_LINK_PENDING: true,
    ACCOUNT_CHECK_REQUIRED: true,
    USER_ACCOUNT_DISABLED: true,
    USER_ACCOUNT_CONFLICT: true,
    INVALID_DISPLAY_NAME: true,
    ALREADY_LINKED: true,
    MEMBER_ALREADY_LINKED: true,
    REGISTRATION_NOT_PENDING: true,
    INVALID_INPUT: true,
    SCHEMA_MISMATCH: true,
  });
  const normalized = String(code || 'AUTHENTICATION_FAILED');
  return allowed[normalized] ? normalized : 'AUTHENTICATION_FAILED';
}

function paluruUserError_(code) {
  const error = new Error(String(code || 'PALURU_USER_ERROR'));
  error.code = String(code || 'PALURU_USER_ERROR');
  return error;
}
