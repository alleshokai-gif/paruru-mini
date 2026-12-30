const MEMBER_FEATURE_ACCESS_SHEET = 'Member_Feature_Access';
const MEMBER_FEATURE_ACCESS_HEADERS = Object.freeze(['changedAt', 'homeId', 'memberUserId', 'featureId', 'access', 'changedBy']);
const MEMBER_FEATURES = Object.freeze({
  shopping: { label: '買い物リスト', kind: 'enforced', familyRole: true, grantable: true, view: 'shopping' },
  'family-schedules': { label: '家族予定', kind: 'enforced', familyRole: true, grantable: true, view: 'family-schedules' },
  'match-videos': { label: '試合動画', kind: 'enforced', familyRole: true, grantable: true, view: 'match-videos' },
  'family-health': { label: '健康', kind: 'enforced', familyRole: true, view: 'family-health' },
  'family-works': { label: '家族の作品', kind: 'enforced', familyRole: true, view: 'family-works' },
  'daily-study': { label: '今日の学習', kind: 'enforced', learnerOnly: true, viewGrant: true, view: 'daily-study' },
  nurse: { label: 'ナースおかん', kind: 'enforced', view: 'nurse-okan', capabilityPrefixes: ['health.self.', 'health.supervision.'] },
  popio: { label: 'ぽぴお', kind: 'enforced', view: 'popio-health', capabilityPrefixes: ['pet.health.'] },
  'family-documents': { label: '家族の書類', kind: 'enforced', capabilityPrefixes: ['family.inbox.'] },
  // Household finance (kaz-context#768): administrators only until the owner grants a page to a person.
  'finance-dashboard': { label: '家計：家計ダッシュ', kind: 'enforced', grantOnly: true, financeView: 'finance_dashboard', blockedMembers: ['youngest_daughter'] },
  'finance-cashflow': { label: '家計：キャッシュフロー分析', kind: 'enforced', grantOnly: true, financeView: 'finance_cashflow', blockedMembers: ['youngest_daughter'] },
  'finance-pickup': { label: '家計：収支診断', kind: 'enforced', grantOnly: true, financeView: 'finance_pickup', blockedMembers: ['youngest_daughter'] },
  'finance-utility': { label: '家計：光熱費', kind: 'enforced', grantOnly: true, financeView: 'finance_utility', blockedMembers: ['youngest_daughter'] },
  'finance-tuition': { label: '家計：学費まとめ', kind: 'enforced', grantOnly: true, financeView: 'finance_tuition', blockedMembers: ['youngest_daughter'] },
  'finance-vendor-rank': { label: '家計：ベンダーランク', kind: 'enforced', grantOnly: true, financeView: 'finance_vendor_rank', blockedMembers: ['youngest_daughter'] },
  'finance-spend-rank': { label: '家計：支出ランク', kind: 'enforced', grantOnly: true, financeView: 'finance_spend_rank', blockedMembers: ['youngest_daughter'] },
  bus: { label: 'バス', kind: 'entry', view: 'bus' },
  infection: { label: '感染症ウォッチ', kind: 'entry', view: 'infection' },
  ecocute: { label: 'エコキュート', kind: 'entry', view: 'ecocute' },
  cashflow: { label: 'キャッシュフロー', kind: 'entry', view: 'cashflow', blockedMembers: ['youngest_daughter'] },
});

function readMemberFeatureAccess_(homeId, memberUserId) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MEMBER_FEATURE_ACCESS_SHEET);
  const byMember = new Map();
  if (!sheet) return { sheet: null, headers: MEMBER_FEATURE_ACCESS_HEADERS, byMember: byMember, nextRow: 1 };
  const values = sheet.getDataRange().getValues();
  // The Gateway reads A:F, identifying these six columns by header name.
  const headers = (values[0] || []).slice(0, MEMBER_FEATURE_ACCESS_HEADERS.length).map(String);
  if (headers.length !== MEMBER_FEATURE_ACCESS_HEADERS.length
      || MEMBER_FEATURE_ACCESS_HEADERS.some(function(header) { return headers.indexOf(header) < 0; })) {
    throw homeMembershipError_('DATA_INTEGRITY_ERROR');
  }
  const column = Object.fromEntries(headers.map(function(header, index) { return [header, index]; }));
  values.slice(1).forEach(function(row) {
    if (!row.slice(0, headers.length).some(Boolean)) return;
    const rowHome = String(row[column.homeId] || '');
    const id = String(row[column.memberUserId] || '');
    const featureId = String(row[column.featureId] || '');
    if (!rowHome || !id || !featureId) throw homeMembershipError_('DATA_INTEGRITY_ERROR');
    if (rowHome !== homeId || (memberUserId !== undefined && id !== memberUserId)) return;
    if (!byMember.has(id)) byMember.set(id, []);
    byMember.get(id).push({
      featureId: featureId, access: String(row[column.access] || ''),
      changedAt: String(row[column.changedAt] || ''), changedBy: String(row[column.changedBy] || ''),
    });
  });
  return { sheet: sheet, headers: headers, byMember: byMember, nextRow: values.length + 1 };
}

function describeMemberFeatures_(member, rows) {
  const last = new Map(rows.map(function(row) { return [row.featureId, row.access]; }));
  return Object.keys(MEMBER_FEATURES).map(function(id) {
    const feature = MEMBER_FEATURES[id];
    if (feature.blockedMembers?.includes(member.memberUserId)) {
      return { id: id, label: feature.label, kind: feature.kind,
        allowed: false, base: false, changeable: false, reason: 'この方は利用対象外です。' };
    }
    const admin = member.role === 'admin';
    const base = admin || (!feature.grantOnly && (feature.learnerOnly
      ? member.role === 'self_record' && member.memberUserId === 'second_son'
      : !feature.familyRole || ['guardian', 'self_record'].indexOf(member.role) >= 0));
    const viewGrant = feature.viewGrant === true && !admin && member.memberUserId !== 'second_son';
    const eligible = base || viewGrant || feature.grantOnly === true || (feature.grantable === true && member.role === '');
    return {
      id: id,
      label: viewGrant ? feature.label + '（見るだけ）' : feature.label,
      kind: feature.kind,
      allowed: admin || (eligible && (last.has(id) ? last.get(id) === 'allow' : base)),
      base: base,
      changeable: !admin && eligible,
      reason: admin ? '管理者は変更できません。' : eligible ? '' : 'この方は利用対象外です。',
    };
  });
}

function resolveMemberFeatureAccess_(member) {
  const ledger = readMemberFeatureAccess_(member.homeId, member.memberUserId);
  return Object.freeze(Object.fromEntries(describeMemberFeatures_(member, ledger.byMember.get(member.memberUserId) || [])
    .map(function(feature) { return [feature.id, feature.allowed]; })));
}

function isActorFeatureAllowed_(actor, featureId) {
  if (actor && MEMBER_FEATURES[featureId]?.blockedMembers?.includes(actor.memberUserId)) return false;
  // Grant-only pages need a recorded permission; a missing map is not one.
  if (MEMBER_FEATURES[featureId]?.grantOnly) return Boolean(actor && (actor.role === 'admin' || actor.featureAccess?.[featureId] === true));
  return !Object.prototype.hasOwnProperty.call(MEMBER_FEATURES, featureId)
    || !actor || actor.role === 'admin' || !actor.featureAccess || actor.featureAccess[featureId] !== false;
}

function isActorCapabilityFeatureAllowed_(actor, capability) {
  return Object.keys(MEMBER_FEATURES).every(function(id) {
    const prefixes = MEMBER_FEATURES[id].capabilityPrefixes || [];
    return isActorFeatureAllowed_(actor, id) || !prefixes.some(function(prefix) { return capability.startsWith(prefix); });
  });
}

function applyMemberFeatureViews_(actor, baseViews) {
  const views = new Set(baseViews);
  Object.keys(MEMBER_FEATURES).forEach(function(id) {
    const feature = MEMBER_FEATURES[id];
    if (!feature.view) return;
    if (!isActorFeatureAllowed_(actor, id)) views.delete(feature.view);
    else if (feature.grantable && actor.role === '') views.add(feature.view);
  });
  return Array.from(views);
}

function memberAccessAction_(input, action) {
  try {
    const save = action === 'members.access.save';
    const keys = save ? ['action', 'auth', 'targetMemberUserId', 'revision', 'changes'] : ['action', 'auth'];
    if (!memberAccessHasOnlyKeys_(input, keys) || input.action !== action || !memberAccessHasOnlyKeys_(input.auth, ['provider', 'idToken'])) {
      throw homeMembershipError_('INVALID_INPUT');
    }
    return json_({ success: true, data: save ? saveMemberFeatureAccess_(input) : listMemberFeatureAccess_(input) });
  } catch (error) {
    const code = error && error.code;
    const safe = ['FORBIDDEN', 'INVALID_INPUT', 'ADMIN_LOCKED', 'ACCESS_CONFLICT', 'DATA_INTEGRITY_ERROR'];
    return json_({ success: false, error: { code: safe.indexOf(code) >= 0 ? code : 'ACCESS_UNAVAILABLE' } });
  }
}

function memberAccessHasOnlyKeys_(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(function(key) { return keys.indexOf(key) >= 0; });
}

function requireMemberAccessAdmin_(input) {
  let actor;
  try {
    actor = resolveFirebaseAuthenticatedActor_(input);
  } catch (error) {
    if (/^(AUTH_|IDENTITY_|MEMBERSHIP_NOT_FOUND$)/.test(String(error && error.code || ''))) {
      throw homeMembershipError_('FORBIDDEN');
    }
    throw error;
  }
  if (actor.role !== 'admin') throw homeMembershipError_('FORBIDDEN');
  return actor;
}

function memberAccessDto_(member, rows) {
  return {
    memberUserId: member.memberUserId, displayName: member.displayName, locked: member.role === 'admin',
    revision: rows.length, features: describeMemberFeatures_(member, rows),
  };
}

function listMemberFeatureAccess_(input) {
  const actor = requireMemberAccessAdmin_(input);
  const ledger = readMemberFeatureAccess_(actor.homeId);
  const values = getRequiredHomeMembershipSheet_(HOME_MEMBERS_SHEET_NAME, HOME_MEMBERS_HEADERS).getDataRange().getValues();
  const headers = values[0].map(String);
  const members = [];
  const seen = new Set();
  values.slice(1).forEach(function(row) {
    const member = Object.fromEntries(HOME_MEMBERS_HEADERS.map(function(header) {
      return [header, String(row[headers.indexOf(header)] || '')];
    }));
    if (member.homeId !== actor.homeId || !member.memberUserId) return;
    if (seen.has(member.memberUserId)) throw homeMembershipError_('DATA_INTEGRITY_ERROR');
    seen.add(member.memberUserId);
    if (member.status !== 'active') return;
    if (!isHomeMemberAccessRole_(member.role)) throw homeMembershipError_('DATA_INTEGRITY_ERROR');
    members.push(memberAccessDto_(member, ledger.byMember.get(member.memberUserId) || []));
  });
  return { members: members };
}

function saveMemberFeatureAccess_(input) {
  if (typeof input.targetMemberUserId !== 'string' || !input.targetMemberUserId
      || !Number.isSafeInteger(input.revision) || input.revision < 0
      || !memberAccessHasOnlyKeys_(input.changes, Object.keys(MEMBER_FEATURES))) throw homeMembershipError_('INVALID_INPUT');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const actor = requireMemberAccessAdmin_(input);
    const member = getHomeMember_(actor.homeId, input.targetMemberUserId);
    if (!member || member.status !== 'active' || !isHomeMemberAccessRole_(member.role)) throw homeMembershipError_('INVALID_INPUT');
    if (member.role === 'admin') throw homeMembershipError_('ADMIN_LOCKED');
    const ledger = readMemberFeatureAccess_(actor.homeId, member.memberUserId);
    const rows = ledger.byMember.get(member.memberUserId) || [];
    const current = memberAccessDto_(member, rows);
    const changes = new Map();
    Object.keys(input.changes).forEach(function(id) {
      const feature = current.features.find(function(item) { return item.id === id; });
      if (!feature.changeable || typeof input.changes[id] !== 'boolean') throw homeMembershipError_('INVALID_INPUT');
      changes.set(id, input.changes[id]);
    });
    if (input.revision !== current.revision) {
      if (isMemberAccessReplay_(input.revision, rows, member, actor, changes)) return current;
      throw homeMembershipError_('ACCESS_CONFLICT');
    }
    const changed = current.features.filter(function(feature) {
      return changes.has(feature.id) && changes.get(feature.id) !== feature.allowed;
    });
    if (!changed.length) return current;
    const now = homeMembershipNow_();
    const appended = changed.map(function(feature) {
      const entry = {
        changedAt: now, homeId: actor.homeId, memberUserId: member.memberUserId, featureId: feature.id,
        access: changes.get(feature.id) ? 'allow' : 'deny', changedBy: actor.memberUserId,
      };
      return ledger.headers.map(function(header) { return entry[header]; });
    });
    appendMemberFeatureAccess_(ledger, appended);
    const saved = readMemberFeatureAccess_(actor.homeId, member.memberUserId).byMember.get(member.memberUserId) || [];
    const result = memberAccessDto_(member, saved);
    if (result.revision !== current.revision + appended.length || result.features.some(function(feature) {
      return changes.has(feature.id) && changes.get(feature.id) !== feature.allowed;
    })) throw homeMembershipError_('DATA_INTEGRITY_ERROR');
    return result;
  } finally {
    lock.releaseLock();
  }
}

function isMemberAccessReplay_(revision, rows, member, actor, changes) {
  if (revision >= rows.length) return false;
  const tail = rows.slice(revision);
  const expected = describeMemberFeatures_(member, rows.slice(0, revision)).filter(function(feature) {
    return changes.has(feature.id) && changes.get(feature.id) !== feature.allowed;
  });
  return tail.length === expected.length && tail.every(function(row, index) {
    return row.featureId === expected[index].id && row.changedBy === actor.memberUserId
      && row.access === (changes.get(row.featureId) ? 'allow' : 'deny')
      && row.changedAt === tail[0].changedAt;
  });
}

function appendMemberFeatureAccess_(ledger, rows) {
  let sheet = ledger.sheet;
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!sheet) sheet = spreadsheet.insertSheet(MEMBER_FEATURE_ACCESS_SHEET);
  const values = ledger.sheet ? rows : [ledger.headers.slice()].concat(rows);
  try {
    const requiredRows = ledger.nextRow + values.length - 1;
    const maxRows = sheet.getMaxRows();
    if (requiredRows > maxRows) sheet.insertRowsAfter(maxRows, requiredRows - maxRows);
    sheet.getRange(ledger.nextRow, 1, values.length, ledger.headers.length).setValues(values);
    SpreadsheetApp.flush();
  } catch (error) {
    // A failed first write may leave an empty tab. Remove only the tab created
    // here, and only if no values persisted. Never remove an audit row.
    if (!ledger.sheet && sheet.getLastRow() === 0) spreadsheet.deleteSheet(sheet);
    throw error;
  }
}
