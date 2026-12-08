import { timingSafeEqual } from "node:crypto";
import { OWNER } from "./contracts.js";

const FIREBASE_JWKS = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

export function bearerToken(authorization) {
  return typeof authorization === "string" ? /^Bearer ([^\s,]+)$/i.exec(authorization)?.[1] : undefined;
}

export function verifyIngestToken(token, expected) {
  if (!token) return false;
  const actual = Buffer.from(token);
  const secret = Buffer.from(expected);
  return actual.length === secret.length && timingSafeEqual(actual, secret);
}

export function createFirebaseVerifier({ projectId, createRemoteJWKSet, jwtVerify }) {
  const jwks = createRemoteJWKSet(new URL(FIREBASE_JWKS));
  return async (token) => {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: "https://securetoken.google.com/" + projectId,
      audience: projectId,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    });
    return payload;
  };
}

export function createMemberResolver(ownerEmail) {
  const owner = ownerEmail.trim().toLowerCase();
  return function resolveMember(claims) {
    return claims?.email_verified === true && typeof claims.email === "string"
      && claims.email.toLowerCase() === owner && claims.firebase?.sign_in_provider === "google.com"
      ? OWNER : null;
  };
}
