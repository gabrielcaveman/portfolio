import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";

const TEAM = "https://example.cloudflareaccess.com";
const AUD = "replace-with-access-application-aud";

const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
const publicJwk = await exportJWK(publicKey);
publicJwk.alg = "RS256";
publicJwk.use = "sig";
publicJwk.kid = "oficina-atlas-test";

export const CERTS_URL = `${TEAM}/cdn-cgi/access/certs`;
export const accessJwks = { keys: [publicJwk as JWK] };

export async function signAccess(overrides: { aud?: string; iss?: string; exp?: number } = {}): Promise<string> {
  const jwt = new SignJWT({ email: "ti@example.com" })
    .setProtectedHeader({ alg: "RS256", kid: "oficina-atlas-test" })
    .setSubject("test-user")
    .setIssuer(overrides.iss ?? TEAM)
    .setAudience(overrides.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime(overrides.exp ?? Math.floor(Date.now() / 1000) + 3600);
  return jwt.sign(privateKey);
}
