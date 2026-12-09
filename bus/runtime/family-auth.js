const FIREBASE_JWKS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

// Same Firebase issuer, audience, signature and Google member checks as notify/auth.js.
export function createFamilyAuthorizer(env, loadVerifier = () => import('jose')) {
  const projectId = env.BUS_FIREBASE_PROJECT_ID?.trim();
  const emails = (env.BUS_FAMILY_MEMBER_EMAILS ?? '').split(',').map(email => email.trim().toLowerCase());
  const configured = /^[a-z0-9][a-z0-9-]{0,62}$/.test(projectId ?? '')
    && emails.every(email => /^[^\s@]+@[^\s@]+$/.test(email));
  let verifier;
  return async function authorize(request) {
    const token = /^Bearer ([^\s,]+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
    if (!token) return 401;
    if (!configured) return 503;
    try {
      verifier ??= loadVerifier().then(({ createRemoteJWKSet, jwtVerify }) => {
        const keys = createRemoteJWKSet(new URL(FIREBASE_JWKS));
        return token => jwtVerify(token, keys, {
          issuer: 'https://securetoken.google.com/' + projectId, audience: projectId,
          algorithms: ['RS256'], requiredClaims: ['exp', 'sub']
        });
      });
      const { payload } = await (await verifier)(token);
      if (typeof payload.sub !== 'string' || !payload.sub) return 401;
      return payload.email_verified === true && typeof payload.email === 'string'
        && payload.firebase?.sign_in_provider === 'google.com'
        && emails.includes(payload.email.toLowerCase()) ? 200 : 403;
    } catch {
      return 401;
    }
  };
}
