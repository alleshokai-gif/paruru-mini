(function(root) {
  'use strict';

  const AUTH_STATES = Object.freeze({
    BOOTING: 'booting',
    SIGNED_OUT: 'signed_out',
    RESOLVING: 'resolving',
    ACTIVE: 'active',
    REGISTRATION_REQUIRED: 'registration_required',
    LINK_PENDING: 'link_pending',
    ERROR: 'error',
  });

  function createPaluruFirebaseAuth(options) {
    const settings = options || {};
    const firebase = settings.firebase;
    const gis = settings.gis;
    const firebaseConfig = settings.firebaseConfig || {};
    const googleClientId = String(settings.googleClientId || '').trim();
    const resolveActor = typeof settings.resolveActor === 'function' ? settings.resolveActor : null;
    const registerUser = typeof settings.registerUser === 'function' ? settings.registerUser : null;
    const invalidateSession = typeof settings.invalidateSession === 'function' ? settings.invalidateSession : null;
    const onState = typeof settings.onState === 'function' ? settings.onState : function() {};
    if (!firebase || !gis || !resolveActor || !registerUser) throw authError_('AUTH_CONFIGURATION_ERROR');
    if (!firebaseConfig.apiKey || !firebaseConfig.authDomain || !firebaseConfig.projectId || !firebaseConfig.appId || !googleClientId) {
      throw authError_('AUTH_CONFIGURATION_ERROR');
    }

    let auth = null;
    let currentUser = null;
    let actorContext = null;
    let generation = 0;
    let initialized = false;
    let refreshingUser = null;
    let signedOutUid = '';
    let leaving = null;

    function publish_(state, safeCode) {
      onState(Object.freeze({
        state: state,
        safeCode: String(safeCode || ''),
        signedIn: Boolean(currentUser),
        actor: actorContext ? cloneActor_(actorContext) : null,
      }));
    }

    function clearActor_() {
      actorContext = null;
      generation += 1;
    }

    async function resolveCurrentUser_(user) {
      const previousUser = currentUser;
      const retainedActor = user && previousUser && previousUser.uid === user.uid && actorContext
        ? cloneActor_(actorContext)
        : null;
      const expectedGeneration = ++generation;
      currentUser = user || null;
      if (!currentUser) {
        actorContext = null;
        publish_(AUTH_STATES.SIGNED_OUT);
        return null;
      }
      if (!retainedActor) {
        actorContext = null;
        publish_(AUTH_STATES.RESOLVING);
      }
      try {
        const idToken = await firebase.getIdToken(currentUser);
        const resolved = await resolveActor({ provider: 'firebase', idToken: idToken });
        if (expectedGeneration !== generation || !currentUser || currentUser.uid !== user.uid) return null;
        actorContext = validateActorContext_(resolved);
        publish_(AUTH_STATES.ACTIVE);
        return cloneActor_(actorContext);
      } catch (error) {
        if (expectedGeneration !== generation) return null;
        if (retainedActor && isTransientAuthError_(error) && currentUser && currentUser.uid === user.uid) {
          actorContext = retainedActor;
          return cloneActor_(actorContext);
        }
        actorContext = null;
        const code = safeCode_(error);
        if (code === 'REGISTRATION_REQUIRED') {
          publish_(AUTH_STATES.REGISTRATION_REQUIRED, code);
          return null;
        }
        if (code === 'MEMBER_LINK_PENDING') {
          publish_(AUTH_STATES.LINK_PENDING, code);
          return null;
        }
        publish_(AUTH_STATES.ERROR, code);
        throw error;
      }
    }

    async function handleGoogleCredential_(response) {
      const googleIdToken = String(response && response.credential || '').trim();
      if (!googleIdToken) throw authError_('GOOGLE_CREDENTIAL_MISSING');
      if (leaving) await leaving.catch(function() {});
      const credential = firebase.GoogleAuthProvider.credential(googleIdToken);
      const result = await firebase.signInWithCredential(auth, credential);
      const user = result && result.user;
      // Its token notice was ignored while the account counted as signed out.
      if (user && user.uid && user.uid === signedOutUid) {
        signedOutUid = '';
        resolveCurrentUser_(user).catch(function() {});
      }
      return result;
    }

    async function initialize() {
      if (initialized) return;
      initialized = true;
      publish_(AUTH_STATES.BOOTING);
      const app = firebase.initializeApp(firebaseConfig);
      auth = firebase.initializeAuth(app, { persistence: firebase.browserLocalPersistence });
      gis.initialize({
        client_id: googleClientId,
        callback: function(response) {
          handleGoogleCredential_(response).catch(function(error) {
            publish_(AUTH_STATES.ERROR, safeCode_(error));
          });
        },
        auto_select: false,
        cancel_on_tap_outside: false,
      });
      firebase.onIdTokenChanged(auth, function(user) {
        // After a sign-out only a completed new sign-in opens the same account again, not a late token
        // refresh, even when Firebase failed to sign out.
        if (user && user.uid === signedOutUid) return;
        signedOutUid = '';
        if (user && user.uid === refreshingUser?.uid && user.uid === currentUser?.uid) return;
        resolveCurrentUser_(user).catch(function() {});
      });
    }

    function renderGoogleButton(element, buttonOptions) {
      if (!element) throw authError_('AUTH_UI_MISSING');
      gis.renderButton(element, Object.assign({
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'rectangular',
        width: 280,
      }, buttonOptions || {}));
    }

    async function getAuthEnvelope(forceRefresh) {
      if (!currentUser) throw authError_('AUTHENTICATION_REQUIRED');
      const idToken = await firebase.getIdToken(currentUser, forceRefresh === true);
      return { provider: 'firebase', idToken: idToken };
    }

    async function register(displayName) {
      if (!currentUser) throw authError_('AUTHENTICATION_REQUIRED');
      const uid = currentUser.uid;
      // A late answer must not lock an account that was switched to or became active meanwhile.
      const outdated = function() { return !currentUser || currentUser.uid !== uid || Boolean(actorContext); };
      let result;
      try {
        const authEnvelope = await getAuthEnvelope(false);
        result = await registerUser(authEnvelope, { displayName: String(displayName || '').trim() });
      } catch (error) {
        if (outdated()) return null;
        throw error;
      }
      if (outdated()) return result;
      publish_(AUTH_STATES.LINK_PENDING, 'MEMBER_LINK_PENDING');
      return result;
    }

    async function retryResolve() {
      if (!currentUser) throw authError_('AUTHENTICATION_REQUIRED');
      return resolveCurrentUser_(currentUser);
    }

    async function refreshActor() {
      const user = currentUser;
      const expectedGeneration = generation;
      if (!user || !actorContext) return null;
      refreshingUser = user;
      try {
        const idToken = await firebase.getIdToken(user);
        if (generation !== expectedGeneration || currentUser !== user) return null;
        const resolved = await resolveActor({ provider: 'firebase', idToken: idToken });
        if (generation !== expectedGeneration || currentUser !== user) return null;
        actorContext = validateActorContext_(resolved);
        return cloneActor_(actorContext);
      } finally {
        if (refreshingUser === user) refreshingUser = null;
      }
    }

    async function invalidateCurrentReadSession_(user) {
      if (!user || !invalidateSession) return;
      try {
        const idToken = await firebase.getIdToken(user);
        await invalidateSession({ provider: 'firebase', idToken: idToken });
      } catch (_) {
        // The server cache is bounded to eight seconds; logout must continue if invalidation transport fails.
      }
    }

    function signOutCurrentUser_() {
      if (!leaving) leaving = leaveCurrentUser_().finally(function() { leaving = null; });
      return leaving;
    }

    async function leaveCurrentUser_() {
      if (currentUser) signedOutUid = currentUser.uid;
      const invalidation = invalidateCurrentReadSession_(currentUser);
      clearActor_();
      currentUser = null;
      publish_(AUTH_STATES.SIGNED_OUT);
      await invalidation;
      await firebase.signOut(auth);
      gis.disableAutoSelect();
    }

    async function logout() {
      return signOutCurrentUser_();
    }

    async function beginAccountSwitch() {
      return signOutCurrentUser_();
    }

    return Object.freeze({
      initialize: initialize,
      renderGoogleButton: renderGoogleButton,
      getAuthEnvelope: getAuthEnvelope,
      register: register,
      retryResolve: retryResolve,
      refreshActor: refreshActor,
      logout: logout,
      beginAccountSwitch: beginAccountSwitch,
      getSafeState: function() {
        return Object.freeze({ signedIn: Boolean(currentUser), actor: actorContext ? cloneActor_(actorContext) : null });
      },
    });
  }

  function cloneHomePins_(value) {
    if (value === undefined) return {};
    const profile = value?.profile === 'new' ? 'new' : 'existing';
    if (value?.available === false || !['existing', 'new'].includes(value?.profile)
        || typeof value.revision !== 'string' || value.revision.length > 80
        || (value.pins === null ? value.revision !== '' : !Array.isArray(value.pins)
          || !value.revision || value.pins.length > 24 || new Set(value.pins).size !== value.pins.length
          || !value.pins.every(id => typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id)))) {
      return { homePins: { pins: null, revision: '', profile, available: false } };
    }
    return { homePins: { pins: value.pins === null ? null : value.pins.slice(), revision: value.revision, profile } };
  }

  function validateActorContext_(value) {
    const actor = value && typeof value === 'object' ? value : {};
    const memberUserId = String(actor.memberUserId || '').trim();
    const displayName = String(actor.displayName || '').trim();
    const role = String(actor.role || '').trim();
    if (!memberUserId || !displayName) throw authError_('IDENTITY_MAPPING_INVALID');
    return {
      memberUserId: memberUserId,
      displayName: displayName,
      role: role,
      calendarSuffix: String(actor.calendarSuffix || ''),
      addressTerms: actor.addressTerms && typeof actor.addressTerms === 'object' ? Object.assign({}, actor.addressTerms) : {},
      capabilities: Array.isArray(actor.capabilities) ? actor.capabilities.map(String) : [],
      allowedViews: Array.isArray(actor.allowedViews) ? actor.allowedViews.map(String) : [],
      ...(actor.features === undefined ? {} : { features: validateFeatures_(actor.features) }),
      canHomeControl: actor.canHomeControl === true,
      ...cloneHomePins_(actor.homePins),
    };
  }

  function cloneActor_(actor) {
    return {
      memberUserId: actor.memberUserId,
      displayName: actor.displayName,
      role: actor.role,
      calendarSuffix: actor.calendarSuffix,
      addressTerms: Object.assign({}, actor.addressTerms),
      capabilities: actor.capabilities.slice(),
      allowedViews: actor.allowedViews.slice(),
      ...(actor.features === undefined ? {} : { features: Object.assign({}, actor.features) }),
      canHomeControl: actor.canHomeControl === true,
      ...cloneHomePins_(actor.homePins),
    };
  }

  function validateFeatures_(features) {
    if (!features || typeof features !== 'object' || Array.isArray(features)
        || Object.values(features).some(function(value) { return typeof value !== 'boolean'; })) {
      throw authError_('IDENTITY_MAPPING_INVALID');
    }
    return Object.fromEntries(Object.entries(features));
  }

  function isTransientAuthError_(error) {
    const rawCode = String(error && error.code || '');
    const code = safeCode_(error);
    return code === 'TRANSPORT_FAILURE'
      || rawCode === 'auth/network-request-failed'
      || rawCode === 'auth/internal-error';
  }

  function safeCode_(error) {
    return String(error && error.code || 'AUTH_UNAVAILABLE').replace(/[^A-Z0-9_]/g, '').slice(0, 80) || 'AUTH_UNAVAILABLE';
  }

  function authError_(code) {
    const error = new Error(String(code || 'AUTH_ERROR'));
    error.code = String(code || 'AUTH_ERROR');
    return error;
  }

  root.PALURUFirebaseAuth = Object.freeze({ create: createPaluruFirebaseAuth, states: AUTH_STATES });
})(typeof globalThis !== 'undefined' ? globalThis : this);
