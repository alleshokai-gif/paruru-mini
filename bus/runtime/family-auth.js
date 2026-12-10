import { createRemoteJWKSet, jwtVerify } from 'jose';

const FIREBASE_JWKS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const INVALID_TOKEN_CODES = new Set([
  'ERR_JWT_EXPIRED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWT_INVALID',
  'ERR_JWS_INVALID', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JOSE_ALG_NOT_ALLOWED',
  'ERR_JOSE_NOT_SUPPORTED', 'ERR_JWKS_NO_MATCHING_KEY'
]);

export function createFamilyAuthorizer(env, { remoteKeys = createRemoteJWKSet, verify = jwtVerify } = {}) {
  const projectId = env.BUS_FIREBASE_PROJECT_ID?.trim();
  const members = (env.BUS_FAMILY_MEMBER_EMAILS ?? '').split(',').map(email => email.trim().toLowerCase());
  const configured = /^[a-z0-9][a-z0-9-]{0,62}$/.test(projectId ?? '')
    && members.every(email => /^[^\s@]+@[^\s@]+$/.test(email));
  const keys = configured ? remoteKeys(new URL(FIREBASE_JWKS)) : null;

  return async (request) => {
    if (!configured) return { status: 503, code: 'BUS_AUTH_NOT_CONFIGURED' };
    const token = /^Bearer ([^\s,]+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
    if (!token) return { status: 401, code: 'BUS_AUTH_REQUIRED' };
    try {
      const { payload } = await verify(token, keys, {
        issuer: 'https://securetoken.google.com/' + projectId,
        audience: projectId,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'sub']
      });
      if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128)
        return { status: 401, code: 'BUS_AUTH_REQUIRED' };
      if (payload.email_verified !== true || typeof payload.email !== 'string'
        || !members.includes(payload.email.toLowerCase()))
        return { status: 403, code: 'BUS_MEMBER_REQUIRED' };
      return null;
    } catch (error) {
      return INVALID_TOKEN_CODES.has(error?.code)
        ? { status: 401, code: 'BUS_AUTH_REQUIRED' }
        : { status: 503, code: 'BUS_AUTH_UNAVAILABLE' };
    }
  };
}
