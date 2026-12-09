import { clientAddress, json } from "./http";

type LimitKind = "general" | "login" | "admin" | "tickets";

const MESSAGES: Record<LimitKind, string> = {
  general: "Muitas solicitações. Aguarde um minuto.",
  login: "Muitas tentativas. Aguarde um minuto.",
  admin: "Muitas operações administrativas. Aguarde um minuto.",
  tickets: "Muitos chamados em pouco tempo. Aguarde um minuto.",
};

function limiterFor(env: Env, kind: LimitKind): RateLimit {
  if (kind === "login") return env.RATE_LIMIT_LOGIN;
  if (kind === "admin") return env.RATE_LIMIT_ADMIN;
  if (kind === "tickets") return env.RATE_LIMIT_TICKETS;
  return env.RATE_LIMIT_GENERAL;
}

function kindsFor(pathname: string, method: string): LimitKind[] {
  const kinds: LimitKind[] = [];
  if (pathname === "/ti/api/login" && method === "POST") kinds.push("login");
  if (pathname === "/api/tickets" && method === "POST") kinds.push("tickets");
  if (pathname.startsWith("/ti/api/accounts") || pathname.startsWith("/ti/api/tickets")) kinds.push("admin");
  kinds.push("general");
  return kinds;
}

async function hit(env: Env, kind: LimitKind, key: string): Promise<Response | null> {
  let success = false;
  try {
    const result = await limiterFor(env, kind).limit({ key: `${kind}:${key}` });
    success = result.success;
  } catch (error) {
    console.error(JSON.stringify({ event: "rate_limit_error", kind, name: error instanceof Error ? error.name : "error" }));
    return json({ error: "Limite de uso indisponível." }, 503);
  }
  if (success) return null;
  return json({ error: MESSAGES[kind] }, 429, { "Retry-After": "60" });
}

/** Fail closed. Stricter login, ticket, and admin limits are checked before the general panel limit. */
export async function enforceRateLimit(request: Request, env: Env, pathname: string): Promise<Response | null> {
  const key = clientAddress(request);
  for (const kind of kindsFor(pathname, request.method)) {
    const blocked = await hit(env, kind, key);
    if (blocked) return blocked;
  }
  return null;
}
