'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'features', 'auth', 'firebase-auth.js'), 'utf8');
const context = { console, Object, Array, String, Boolean, Error, Promise, globalThis: null };
context.globalThis = context;
vm.createContext(context);
new vm.Script(source).runInContext(context);

function assert(value, message) { if (!value) throw new Error(message); }
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
async function flush() { await new Promise((resolve) => setImmediate(resolve)); }

function fixture(resolveActor, registerUser, options = {}) {
  const calls = { states: [], credentials: [], idTokens: [], rendered: [], disableAutoSelect: 0, registrations: [], invalidations: [] };
  let authObserver = null;
  let gisCallback = null;
  let signOutResult = Promise.resolve();
  let signInResult = Promise.resolve({ user: true });
  const firebase = {
    browserLocalPersistence: { name: 'LOCAL' },
    initializeApp: (config) => ({ config }),
    initializeAuth: (app, options) => {
      calls.initializeAuth = { app, options };
      return { name: 'auth' };
    },
    GoogleAuthProvider: { credential: (token) => ({ googleIdToken: token }) },
    signInWithCredential: async (_auth, credential) => { calls.credentials.push(credential); return signInResult; },
    onIdTokenChanged: (_auth, callback) => { authObserver = callback; },
    getIdToken: async (user, forceRefresh) => {
      calls.idTokens.push({ uid: user.uid, forceRefresh: forceRefresh === true });
      return `firebase-token-${user.uid}-${forceRefresh === true ? 'fresh' : 'cached'}`;
    },
    signOut: async () => signOutResult,
  };
  const gis = {
    initialize: (config) => { gisCallback = config.callback; calls.gisConfig = config; },
    renderButton: (element, options) => calls.rendered.push({ element, options }),
    disableAutoSelect: () => { calls.disableAutoSelect += 1; },
  };
  const service = context.PALURUFirebaseAuth.create({
    firebase,
    gis,
    firebaseConfig: { apiKey: 'public-key', authDomain: 'test.firebaseapp.com', projectId: 'test-project', appId: 'public-app' },
    googleClientId: 'client.apps.googleusercontent.com',
    resolveActor,
    registerUser: registerUser || (async (auth, profile) => { calls.registrations.push({ auth, profile }); return { status: 'pending_link' }; }),
    invalidateSession: async (auth) => { calls.invalidations.push(auth); },
    onState: (state) => {
      calls.states.push(state);
      if (typeof options.onState === 'function') options.onState(state);
    },
  });
  return {
    calls,
    service,
    observe: (user) => authObserver(user),
    gisSignIn: (token) => gisCallback({ credential: token }),
    delaySignOut: (promise) => { signOutResult = promise; },
    delaySignIn: (promise) => { signInResult = promise; },
  };
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('uses Firebase LOCAL persistence and the official GIS button callback', async () => {
  const f = fixture(async () => ({ memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.read'], allowedViews: ['home'] }));
  await f.service.initialize();
  f.service.renderGoogleButton({ id: 'button' });
  assert(f.calls.initializeAuth.options.persistence.name === 'LOCAL', 'Firebase LOCAL persistence was not selected');
  assert(f.calls.gisConfig.auto_select === false, 'GIS auto select must remain disabled');
  assert(f.calls.rendered.length === 1, 'official GIS button was not rendered');
});

test('restores an existing Firebase session and refreshes its ID token', async () => {
  const f = fixture(async () => ({ memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.read'], allowedViews: ['home'] }));
  await f.service.initialize();
  f.observe({ uid: 'father-uid' });
  await flush();
  assert(f.service.getSafeState().actor.memberUserId === 'father', 'reload observer did not resolve actor');
  const envelope = await f.service.getAuthEnvelope(true);
  assert(envelope.provider === 'firebase' && envelope.idToken.includes('fresh'), 'forced refresh did not return Firebase envelope');
  assert(f.calls.idTokens.some((item) => item.forceRefresh), 'getIdToken was not forced');
});

test('exchanges the GIS Google token through signInWithCredential without publishing it', async () => {
  const f = fixture(async () => ({ memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.read'], allowedViews: ['home'] }));
  await f.service.initialize();
  f.service.renderGoogleButton({ id: 'button' });
  f.gisSignIn('google-id-token-secret');
  await flush();
  assert(f.calls.credentials[0].googleIdToken === 'google-id-token-secret', 'GIS credential was not exchanged');
  assert(f.calls.rendered[0].options.text === 'continue_with', 'official continue_with button was not rendered');
  assert(!JSON.stringify(f.calls.states).includes('google-id-token-secret'), 'Google token leaked into published state');
});

test('transient token re-resolution failure keeps the active actor and does not publish an auth error', async () => {
  let failTransiently = false;
  const transient = new Error('TRANSPORT_FAILURE');
  transient.code = 'TRANSPORT_FAILURE';
  const f = fixture(async () => {
    if (failTransiently) throw transient;
    return { memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.read'], allowedViews: ['home', 'bus'] };
  });
  await f.service.initialize();
  const user = { uid: 'father-uid' };
  f.observe(user);
  await flush();
  assert(f.service.getSafeState().actor.memberUserId === 'father', 'initial actor resolution failed');
  const stateCount = f.calls.states.length;
  failTransiently = true;
  f.observe(user);
  await flush();
  assert(f.service.getSafeState().actor.memberUserId === 'father', 'transient refresh failure cleared active actor');
  assert(f.calls.states.length === stateCount, 'transient refresh failure published a new auth state');
  assert(!f.calls.states.slice(stateCount).some((state) => state.state === 'error' || state.state === 'resolving'),
    'transient refresh failure must not lock or re-resolve the visible UI');
});

test('transient refresh keeps Bus and Hub active while explicit signed out still deactivates them', async () => {
  let transient = false;
  let activePublished = false;
  const lifecycle = { busDeactivated: 0, hubDeactivated: 0 };
  const f = fixture(async () => {
    if (transient) throw Object.assign(new Error('network'), { code: 'auth/network-request-failed' });
    return { memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.read'], allowedViews: ['home', 'bus'] };
  }, null, {
    onState(state) {
      if (state.state === 'active') activePublished = true;
      else if (activePublished) {
        lifecycle.busDeactivated++;
        lifecycle.hubDeactivated++;
      }
    },
  });
  await f.service.initialize();
  const user = { uid: 'father-uid' };
  f.observe(user);
  await flush();
  transient = true;
  f.observe(user);
  await flush();
  assert(lifecycle.busDeactivated === 0 && lifecycle.hubDeactivated === 0, 'transient auth refresh deactivated Bus or Hub');
  await f.service.logout();
  assert(lifecycle.busDeactivated === 1 && lifecycle.hubDeactivated === 1, 'explicit signed_out no longer deactivates Bus and Hub');
});

test('different Firebase user never reuses the previous actor on transient failure', async () => {
  const f = fixture(async ({ idToken }) => {
    if (idToken.includes('new-uid')) throw Object.assign(new Error('TRANSPORT_FAILURE'), { code: 'TRANSPORT_FAILURE' });
    return { memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.read'], allowedViews: ['home'] };
  });
  await f.service.initialize();
  f.observe({ uid: 'old-uid' });
  await flush();
  f.observe({ uid: 'new-uid' });
  await flush();
  assert(f.service.getSafeState().actor === null, 'different user retained the previous actor');
  assert(f.calls.states.at(-1).state === 'error', 'different-user failure did not fail closed');
});

test('confirmed auth failure clears a retained actor and locks the session', async () => {
  let revoked = false;
  const f = fixture(async () => {
    if (revoked) throw Object.assign(new Error('AUTH_SESSION_REVOKED'), { code: 'AUTH_SESSION_REVOKED' });
    return { memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.read'], allowedViews: ['home'] };
  });
  await f.service.initialize();
  const user = { uid: 'father-uid' };
  f.observe(user);
  await flush();
  revoked = true;
  f.observe(user);
  await flush();
  assert(f.service.getSafeState().actor === null, 'confirmed auth loss retained the actor');
  assert(f.calls.states.at(-1).state === 'error' && f.calls.states.at(-1).safeCode === 'AUTH_SESSION_REVOKED', 'confirmed auth loss did not lock');
});

test('unmapped account enters registration state and can self-register without becoming a member', async () => {
  const required = new Error('REGISTRATION_REQUIRED');
  required.code = 'REGISTRATION_REQUIRED';
  const f = fixture(async () => { throw required; });
  await f.service.initialize();
  f.observe({ uid: 'new-user' });
  await flush();
  assert(f.calls.states.some((state) => state.state === 'registration_required'), 'registration_required state was not published');
  const result = await f.service.register('次男');
  assert(result.status === 'pending_link', 'registration did not enter pending_link');
  assert(f.calls.registrations.length === 1, 'registration API was not called exactly once');
  assert(f.calls.registrations[0].profile.displayName === '次男', 'displayName was not sent to registration');
  assert(f.calls.states.at(-1).state === 'link_pending', 'link_pending state was not published');
});

test('registered but unlinked account stays locked until admin linking is complete', async () => {
  let linked = false;
  const f = fixture(async () => {
    if (!linked) {
      const pending = new Error('MEMBER_LINK_PENDING');
      pending.code = 'MEMBER_LINK_PENDING';
      throw pending;
    }
    return { memberUserId: 'second_son', displayName: '次男', role: 'self_record', capabilities: ['home.read'], allowedViews: ['home'] };
  });
  await f.service.initialize();
  f.observe({ uid: 'second-son-uid' });
  await flush();
  assert(f.calls.states.at(-1).state === 'link_pending', 'unlinked user was not kept in link_pending');
  linked = true;
  await f.service.retryResolve();
  assert(f.service.getSafeState().actor.memberUserId === 'second_son', 'linked user did not become active');
});

[false, true].forEach((failed) => test(`a late registration ${failed ? 'failure' : 'answer'} does not lock the account that was switched to`, async () => {
  const answer = deferred();
  const required = new Error('REGISTRATION_REQUIRED');
  required.code = 'REGISTRATION_REQUIRED';
  const f = fixture(async (auth) => {
    if (String(auth.idToken).includes('new-user')) throw required;
    return { memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.read'], allowedViews: ['home'] };
  }, () => answer.promise);
  await f.service.initialize();
  f.observe({ uid: 'new-user' });
  await flush();
  const registering = f.service.register('テスト');
  await flush();
  f.observe({ uid: 'father-uid' });
  await flush();
  if (failed) answer.reject(new Error('late')); else answer.resolve({ status: 'pending_link' });
  await registering;
  assert(f.calls.states.at(-1).state === 'active', 'the late answer replaced the active account');
  assert(!f.calls.states.some((state) => state.state === 'link_pending'), 'the late answer was published');
}));

test('a token refresh during sign-out or an account switch never opens the old session again', async () => {
  for (const leave of ['logout', 'beginAccountSwitch']) {
    const f = fixture(async () => ({ memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.read'], allowedViews: ['home'] }));
    const pending = deferred();
    f.delaySignOut(pending.promise);
    await f.service.initialize();
    f.observe({ uid: 'father-uid' });
    await flush();
    const leaving = f.service[leave]();
    const seen = f.calls.states.length;
    f.observe({ uid: 'father-uid' });
    await flush();
    assert(f.calls.states.slice(seen).length === 0 && f.service.getSafeState().actor === null, `${leave}: old session must stay closed`);
    pending.resolve();
    f.observe(null);
    await leaving;
    f.observe({ uid: 'father-uid' });
    await flush();
    assert(f.calls.states.at(-1).state === 'active', `${leave}: signing in again works`);
  }
});

test('after a failed sign-out only a new sign-in opens the account again', async () => {
  const f = fixture(async () => ({ memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.read'], allowedViews: ['home'] }));
  const pending = deferred();
  f.delaySignOut(pending.promise);
  await f.service.initialize();
  f.observe({ uid: 'father-uid' });
  await flush();
  const first = f.service.logout();
  assert(f.calls.invalidations.length <= 1, 'one sign-out');
  const second = f.service.beginAccountSwitch();
  const signIn = deferred();
  f.delaySignIn(signIn.promise);
  f.gisSignIn('early');
  await flush();
  assert(f.calls.credentials.length === 0, 'a sign-in waits for the running sign-out');
  pending.reject(new Error('storage'));
  const failures = await Promise.allSettled([first, second]);
  assert(failures.every((item) => item.status === 'rejected') && f.calls.invalidations.length === 1, 'a second press joins the first');
  await flush();
  assert(f.calls.credentials.length === 1, 'the waiting sign-in continues');
  f.observe({ uid: 'father-uid' });
  await flush();
  assert(f.service.getSafeState().actor === null, 'an unfinished sign-in does not open the old session');
  signIn.reject(new Error('cancelled'));
  await flush();
  f.observe({ uid: 'father-uid' });
  await flush();
  assert(f.service.getSafeState().actor === null, 'a failed sign-in does not open the old session');
  f.delaySignIn(Promise.resolve({ user: { uid: 'father-uid' } }));
  f.gisSignIn('again');
  await flush();
  assert(f.service.getSafeState().actor.memberUserId === 'father', 'the new sign-in opens the account');
  await f.service.logout().catch(() => {});
  f.observe({ uid: 'father-uid' });
  await flush();
  assert(f.service.getSafeState().actor === null, 'a token refresh after a failed sign-out stays closed');
});

test('logout clears actor context before Firebase sign-out completes', async () => {
  const pending = deferred();
  const f = fixture(async () => ({ memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.read'], allowedViews: ['home'] }));
  await f.service.initialize();
  f.observe({ uid: 'father-uid' });
  await flush();
  f.delaySignOut(pending.promise);
  const signingOut = f.service.logout();
  assert(f.service.getSafeState().actor === null && !f.service.getSafeState().signedIn, 'logout retained old actor');
  pending.resolve();
  await signingOut;
  assert(f.calls.disableAutoSelect === 1, 'GIS auto-select was not disabled');
  assert(f.calls.invalidations.length === 1 && f.calls.invalidations[0].idToken.includes('father-uid'), 'logout did not invalidate the read actor cache');
});

test('account switch rejects a stale actor response and accepts only the new account', async () => {
  const oldResolution = deferred();
  const f = fixture(async ({ idToken }) => {
    if (idToken.includes('old-uid')) return oldResolution.promise;
    return { memberUserId: 'second_son', displayName: '次男', role: 'self_record', capabilities: ['home.read'], allowedViews: ['home'] };
  });
  await f.service.initialize();
  f.observe({ uid: 'old-uid' });
  await flush();
  await f.service.beginAccountSwitch();
  assert(f.service.getSafeState().actor === null, 'account switch retained old actor');
  assert(f.calls.invalidations.length === 1 && f.calls.invalidations[0].idToken.includes('old-uid'), 'account switch did not invalidate the previous read actor cache');
  oldResolution.resolve({ memberUserId: 'father', displayName: '父', role: 'admin', capabilities: ['home.control'], allowedViews: ['home'] });
  await flush();
  assert(f.service.getSafeState().actor === null, 'stale old-account response restored actor');
  f.observe({ uid: 'new-uid' });
  await flush();
  assert(f.service.getSafeState().actor.memberUserId === 'second_son', 'new account was not resolved');
});

(async () => {
  for (const item of tests) {
    try {
      await item.fn();
      console.log(`PASS ${item.name}`);
    } catch (error) {
      console.error(`FAIL ${item.name}: ${error.message}`);
      process.exitCode = 1;
    }
  }
  if (!process.exitCode) console.log(`PASS all ${tests.length} Firebase auth client tests`);
})();
