import { rateLimitKey } from "./client-key";
import { clientAddress, json } from "./http";
import { type LimitDecision, type LimitKind } from "./rate-gate";

const MESSAGES: Record<LimitKind, string> = {
  general: "Muitas solicitações. Aguarde um minuto.",
  login: "Muitas tentativas. Aguarde um minuto.",
  admin: "Muitas operações administrativas. Aguarde um minuto.",
  tickets: "Muitos chamados em pouco tempo. Aguarde um minuto.",
};

export function kindsFor(pathname: string, method: string): LimitKind[] {
  if (method === "GET" && pathname === "/api/health") return [];
  const kinds: LimitKind[] = [];
  if (pathname === "/ti/api/login" && method === "POST") kinds.push("login");
  if (pathname === "/api/tickets" && method === "POST") kinds.push("tickets");
  if (pathname.startsWith("/ti/api/accounts") || pathname.startsWith("/ti/api/tickets")) kinds.push("admin");
  kinds.push("general");
  return kinds;
}

type Gate = {
  getByName(name: string): {
    check(kinds: LimitKind[]): Promise<LimitDecision>;
  };
};

/** Stricter classes are checked first. GET /api/health does not touch the Durable Object. */
export async function enforceRateLimit(request: Request, env: { RATE_GATE: Gate }, pathname: string): Promise<Response | null> {
  const kinds = kindsFor(pathname, request.method);
  if (kinds.length === 0) return null;
  const key = rateLimitKey(clientAddress(request));
  try {
    const decision = await env.RATE_GATE.getByName(key).check(kinds);
    if (!decision.blocked) return null;
    const retryAfter = Number.isFinite(decision.retryAfter) ? Math.min(60, Math.max(1, Math.ceil(decision.retryAfter))) : 60;
    return json({ error: MESSAGES[decision.blocked] }, 429, { "Retry-After": String(retryAfter) });
  } catch (error) {
    console.error(JSON.stringify({ event: "rate_limit_error", name: error instanceof Error ? error.name : "error" }));
    return json({ error: "Limite de uso indisponível." }, 503);
  }
}
