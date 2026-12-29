// kaz-context#768: may this signed-in person see this household finance page?
// signage-main-api asks on every request and returns the data itself. This service reads no finance data.
const FINANCE_ACCESS_ACTION = 'finance.access';
// Built from tax and salary records: administrators only, never grantable.
const FINANCE_ADMIN_ONLY_VIEWS = Object.freeze(['finance_public_burden']);

function financeAccess_(body) {
  try {
    const input = body || {};
    if (!memberAccessHasOnlyKeys_(input, ['action', 'auth', 'view']) || input.action !== FINANCE_ACCESS_ACTION
        || !memberAccessHasOnlyKeys_(input.auth, ['provider', 'idToken'])) throw financeAccessError_('INVALID_INPUT');
    const featureId = Object.keys(MEMBER_FEATURES).find(function(id) { return MEMBER_FEATURES[id].financeView === input.view; });
    const adminOnly = FINANCE_ADMIN_ONLY_VIEWS.indexOf(input.view) >= 0;
    if (typeof input.view !== 'string' || (!featureId && !adminOnly)) throw financeAccessError_('INVALID_INPUT');
    const actor = financeAccessActor_(input);
    if (!(featureId ? isActorFeatureAllowed_(actor, featureId) : actor.role === 'admin')) throw financeAccessError_('FORBIDDEN');
    return json_({ success: true, data: { allowed: true, view: input.view } });
  } catch (error) {
    const safe = ['FORBIDDEN', 'UNAUTHENTICATED', 'INVALID_INPUT'];
    const code = safe.indexOf(error && error.code) >= 0 ? error.code : 'SERVICE_UNAVAILABLE';
    return json_({ success: false, data: {}, error: { code: code } });
  }
}

function financeAccessError_(code) { const error = new Error(code); error.code = code; return error; }

function financeAccessActor_(input) {
  let actor;
  try {
    actor = resolveFirebaseAuthenticatedActor_(input);
    authorizeCapability_(actor, 'home.read');
  } catch (error) {
    const code = String(error && error.code || '');
    if (['AUTH_TOKEN_EXPIRED', 'AUTH_TOKEN_INVALID', 'AUTH_SESSION_REVOKED', 'AUTH_PROVIDER_NOT_ALLOWED'].indexOf(code) >= 0) {
      throw financeAccessError_('UNAUTHENTICATED');
    }
    // Only a real decision is a denial. Verifier, configuration and sheet failures are not.
    if (code === 'FORBIDDEN' || code === 'AUTH_USER_DISABLED' || /^(IDENTITY_|MEMBERSHIP_)/.test(code)) throw financeAccessError_('FORBIDDEN');
    throw financeAccessError_('SERVICE_UNAVAILABLE');
  }
  // The household data belongs to the canonical Home, not to any other registered Home.
  handballVideoHome_(actor);
  return actor;
}
