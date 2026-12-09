import { hashSecret, sha256Hex, verifySecret } from "./crypto";
import { cookieValue, HttpError, iso, json, readJson, sessionCookie } from "./http";
import { listTicketsResponse } from "./panel";

const DEPARTMENTS = new Set(["Produção", "Administrativo", "Tecnologia da Informação"]);
const ROLES = new Set(["Solicitante", "TI", "Administrador"]);
const TICKET_STATUSES = new Set(["Aberto", "Em atendimento", "Concluído", "Cancelado"]);
const SESSION_SECONDS = 1800;

const ASSET_MAP: Record<string, string> = {
  "/ti": "/ti.html",
  "/ti/": "/ti.html",
  "/ti.html": "/ti.html",
  "/ti/ti.js": "/ti.js",
  "/ti.js": "/ti.js",
  "/ti/ti.css": "/ti.css",
  "/ti.css": "/ti.css",
};

export async function handleTi(request: Request, env: Env, pathname: string): Promise<Response> {
  if (request.method === "GET" && ASSET_MAP[pathname]) return serveAsset(request, env, ASSET_MAP[pathname]);
  if (request.method === "GET" && pathname === "/ti/api/session") return json({ authenticated: await authorized(request, env) });
  if (request.method === "POST" && pathname === "/ti/api/login") return login(request, env);
  if (request.method === "POST" && pathname === "/ti/api/logout") return logout(request, env);
  if (!(await authorized(request, env))) return json({ error: "Acesso de TI necessário." }, 401);
  if (request.method === "GET" && pathname === "/ti/api/accounts") return listAccounts(env);
  if (request.method === "POST" && pathname === "/ti/api/accounts") return createAccount(request, env);
  if (request.method === "GET" && pathname === "/ti/api/tickets") return listTicketsResponse(env, 500);
  const accountId = match(pathname, "/ti/api/accounts/");
  if (request.method === "PATCH" && accountId) return patchAccount(request, env, accountId);
  const ticketId = match(pathname, "/ti/api/tickets/");
  if (request.method === "PATCH" && ticketId) return patchTicket(request, env, ticketId);
  return json({ error: "Não encontrado." }, 404);
}

function match(pathname: string, prefix: string): string | null {
  if (!pathname.startsWith(prefix)) return null;
  const id = decodeURIComponent(pathname.slice(prefix.length));
  if (!id || id.includes("/")) return null;
  return id;
}

async function serveAsset(request: Request, env: Env, assetPath: string): Promise<Response> {
  const url = new URL(request.url);
  url.pathname = assetPath;
  const asset = await env.ASSETS.fetch(new Request(url, request));
  if (!asset.ok) return json({ error: "Não encontrado." }, 404);
  return asset;
}

async function authorized(request: Request, env: Env): Promise<boolean> {
  const token = cookieValue(request, "ti_session");
  if (!token) return false;
  const tokenHash = await sha256Hex(token);
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT expires_at FROM ti_sessions WHERE token_hash = ?").bind(tokenHash).first<{ expires_at: number }>();
  if (!row || row.expires_at < now) {
    await env.DB.prepare("DELETE FROM ti_sessions WHERE token_hash = ?").bind(tokenHash).run();
    return false;
  }
  await env.DB.prepare("UPDATE ti_sessions SET expires_at = ? WHERE token_hash = ?").bind(now + SESSION_SECONDS, tokenHash).run();
  return true;
}

async function login(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request, "Solicitação muito grande.");
  if (!env.TI_PIN_HASH) return json({ error: "PIN de TI não configurado." }, 503);
  const pin = String(body.pin ?? "");
  const ok = await verifySecret(pin, env.TI_PIN_HASH);
  if (!ok) return json({ error: "PIN inválido." }, 401);
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM ti_sessions WHERE expires_at < ?").bind(expires - SESSION_SECONDS),
    env.DB.prepare("INSERT INTO ti_sessions(token_hash, expires_at) VALUES(?, ?)").bind(tokenHash, expires),
  ]);
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(token, SESSION_SECONDS) });
}

async function logout(request: Request, env: Env): Promise<Response> {
  const token = cookieValue(request, "ti_session");
  if (token) {
    const tokenHash = await sha256Hex(token);
    await env.DB.prepare("DELETE FROM ti_sessions WHERE token_hash = ?").bind(tokenHash).run();
  }
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
}

async function listAccounts(env: Env): Promise<Response> {
  const rows = await env.DB.prepare(
    "SELECT id, username, display_name, department, role, active, created, updated FROM it_accounts ORDER BY department, username",
  ).all();
  return json({ accounts: rows.results });
}

function validUsername(user: string): boolean {
  if (!user || user.length > 40) return false;
  const core = user.replaceAll(".", "").replaceAll("-", "").replaceAll("_", "");
  return /^[\p{L}\p{N}]+$/u.test(core);
}

async function createAccount(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request, "Solicitação muito grande.");
  const username = String(body.username ?? "").trim().toLowerCase();
  const displayName = String(body.display_name ?? "").trim().slice(0, 80);
  const department = String(body.department ?? "").trim();
  const role = String(body.role ?? "Solicitante").trim();
  if (!validUsername(username) || !displayName || !DEPARTMENTS.has(department) || !ROLES.has(role)) {
    return json({ error: "Confira usuário, nome, setor e perfil." }, 400);
  }
  const temporary = randomToken().slice(0, 14);
  const id = `USR-${randomHex(4)}`;
  const now = iso(new Date());
  try {
    await env.DB.prepare(
      "INSERT INTO it_accounts(id,username,display_name,department,role,active,password_hash,created,updated) VALUES(?,?,?,?,?,1,?,?,?)",
    )
      .bind(id, username, displayName, department, role, await hashSecret(temporary), now, now)
      .run();
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("UNIQUE")) return json({ error: "Esse usuário já existe." }, 409);
    throw error;
  }
  return json(
    { ok: true, account: { id, username, display_name: displayName, department, role, active: 1 }, temporary_password: temporary },
    201,
  );
}

async function patchAccount(request: Request, env: Env, id: string): Promise<Response> {
  const body = await readJson(request, "Solicitação muito grande.");
  const row = await env.DB.prepare("SELECT active FROM it_accounts WHERE id = ?").bind(id).first<{ active: number }>();
  if (!row) return json({ error: "Conta não encontrada." }, 404);
  const active = Object.hasOwn(body, "active") ? body.active : row.active;
  if (typeof active !== "number" || !Number.isInteger(active) || (active !== 0 && active !== 1)) {
    return json({ error: "Estado inválido." }, 400);
  }
  const now = iso(new Date());
  let temporary: string | null = null;
  const statements = [env.DB.prepare("UPDATE it_accounts SET active = ?, updated = ? WHERE id = ?").bind(active, now, id)];
  if (body.reset_password) {
    temporary = randomToken().slice(0, 14);
    statements.push(env.DB.prepare("UPDATE it_accounts SET password_hash = ?, updated = ? WHERE id = ?").bind(await hashSecret(temporary), now, id));
  }
  await env.DB.batch(statements);
  return json({ ok: true, temporary_password: temporary });
}

async function patchTicket(request: Request, env: Env, id: string): Promise<Response> {
  const body = await readJson(request, "Solicitação muito grande.");
  const status = String(body.status ?? "");
  if (!TICKET_STATUSES.has(status)) return json({ error: "Estado inválido." }, 400);
  const now = iso(new Date());
  const result = await env.DB.prepare("UPDATE tickets SET status = ?, updated = ? WHERE id = ?").bind(status, now, id).run();
  if (!result.meta.changes) return json({ error: "Chamado não encontrado." }, 404);
  const ticket = await env.DB.prepare("SELECT * FROM tickets WHERE id = ?").bind(id).first();
  return json({ ok: true, ticket });
}

function randomHex(bytes: number): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return [...raw].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function randomToken(): string {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of raw) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function tiHttpError(error: unknown): Response | null {
  if (error instanceof HttpError) return json({ error: error.message }, error.status);
  return null;
}
