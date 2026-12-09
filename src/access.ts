import { createRemoteJWKSet, jwtVerify } from "jose";
import { json } from "./http";

const DENIED = "Acesso Cloudflare Access necessário.";

let cachedJwks: ReturnType<typeof createRemoteJWKSet> | undefined;
let cachedUrl = "";

/**
 * Local wrangler dev has no Cloudflare Access JWT. The bypass is ignored on the edge
 * (cf-ray is present) and on any hostname other than loopback, even if the flag is set.
 */
export function localAccessBypass(request: Request, bypassFlag: string | undefined): boolean {
  if (bypassFlag !== "1") return false;
  if (request.headers.get("cf-ray")) return false;
  const host = new URL(request.url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

export async function requireAccess(request: Request, env: Env): Promise<Response | null> {
  if (localAccessBypass(request, env.ACCESS_LOCAL_BYPASS)) return null;
  const team = env.ACCESS_TEAM_DOMAIN;
  const aud = env.ACCESS_AUD;
  if (!team.startsWith("https://") || !aud) {
    return json({ error: "Cloudflare Access não configurado." }, 503);
  }
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return json({ error: DENIED }, 401);
  try {
    if (!cachedJwks || cachedUrl !== team) {
      cachedUrl = team;
      cachedJwks = createRemoteJWKSet(new URL(`${team}/cdn-cgi/access/certs`));
    }
    await jwtVerify(token, cachedJwks, {
      issuer: team,
      audience: aud,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iss", "aud"],
    });
    return null;
  } catch {
    return json({ error: DENIED }, 401);
  }
}
