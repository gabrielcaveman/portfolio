import { uptimeSeconds } from "./clock";
import { HttpError, iso, json, readJson, sameOrigin } from "./http";
import { getOverview } from "./overview";
import { qrSvg } from "./qr";
import { exportWorkbook } from "./xlsx";

const TICKET_DEPARTMENTS = new Set(["Produção", "Administrativo"]);
const TICKET_CATEGORIES = new Set(["Manutenção", "Tecnologia da Informação"]);
const TICKET_PRIORITIES = new Set(["Normal", "Alta", "Crítica"]);
const ORDER_STATUSES = new Set(["Em projeto", "Em corte", "Em montagem", "Em acabamento", "Pronto para expedição"]);

function text(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

export async function handlePanel(request: Request, env: Env, pathname: string): Promise<Response> {
  if (request.method === "GET" && pathname === "/api/health") {
    return json({ status: "UP", uptime_seconds: uptimeSeconds(), timestamp: iso(new Date()) });
  }
  if (request.method === "GET" && pathname === "/api/bootstrap") {
    const overview = await getOverview(env.DB);
    if (!overview) return json({ error: "Base ainda não foi carregada." }, 503);
    return json(overview);
  }
  if (request.method === "GET" && pathname === "/api/tickets") return listTickets(env, 200);
  if (request.method === "GET" && pathname === "/api/export.xlsx") return exportSheet(env);
  if (request.method === "GET" && pathname.startsWith("/api/qr/")) return qr(env, pathname);
  if (request.method === "GET" && pathname.startsWith("/lp/")) return env.ASSETS.fetch(new Request(new URL("/", request.url), request));
  if (request.method === "POST" && pathname === "/api/tickets") return createTicket(request, env);
  if (request.method === "POST" && pathname === "/api/move") return moveOrder(request, env);
  if (request.method === "PATCH" && pathname.startsWith("/api/orders/")) return patchOrder(request, env, decodeURIComponent(pathname.slice("/api/orders/".length)));
  if (request.method === "GET" || request.method === "HEAD") {
    const asset = await env.ASSETS.fetch(request);
    if (asset.ok) return asset;
    return json({ error: "Não encontrado" }, 404);
  }
  return json({ error: "Rota não encontrada" }, 404);
}

async function listTickets(env: Env, limit: number): Promise<Response> {
  const rows = await env.DB.prepare(
    "SELECT * FROM tickets ORDER BY CASE status WHEN 'Aberto' THEN 0 WHEN 'Em atendimento' THEN 1 ELSE 2 END, created DESC LIMIT ?",
  )
    .bind(limit)
    .all();
  return json({ tickets: rows.results });
}

export async function listTicketsResponse(env: Env, limit: number): Promise<Response> {
  return listTickets(env, limit);
}

async function exportSheet(env: Env): Promise<Response> {
  const overview = await getOverview(env.DB);
  if (!overview) return json({ error: "Base ainda não foi carregada." }, 503);
  const bytes = exportWorkbook(overview as Parameters<typeof exportWorkbook>[0]);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(bytes, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="oficina-atlas-simulacao-${day}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}

async function qr(env: Env, pathname: string): Promise<Response> {
  const code = decodeURIComponent(pathname.slice("/api/qr/".length));
  let payload: string | null = null;
  if (code.startsWith("order/")) {
    const id = code.slice("order/".length);
    const row = await env.DB.prepare("SELECT 1 AS ok FROM orders WHERE id = ?").bind(id).first();
    if (row) payload = `ORDER:${id}`;
  } else if (code.startsWith("location/")) {
    const id = code.slice("location/".length);
    const row = await env.DB.prepare("SELECT 1 AS ok FROM locations WHERE id = ?").bind(id).first();
    if (row) payload = `LOCATION:${id}`;
  }
  if (!payload) return json({ error: "QR não encontrado" }, 404);
  return new Response(qrSvg(payload), { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" } });
}

async function createTicket(request: Request, env: Env): Promise<Response> {
  if (!sameOrigin(request)) return json({ error: "Origem não permitida." }, 403);
  const body = await readJson(request, "Payload muito grande");
  const department = text(body.department, 80);
  const category = text(body.category, 80);
  const requester = text(body.requester, 80);
  const location = text(body.location, 100);
  const title = text(body.title, 120);
  const description = text(body.description, 2000);
  const priority = text(body.priority ?? "Normal", 40);
  if (!TICKET_DEPARTMENTS.has(department) || !TICKET_CATEGORIES.has(category) || !TICKET_PRIORITIES.has(priority) || !requester || !title || !description) {
    return json({ error: "Confira setor, tipo, solicitante, assunto e descrição." }, 400);
  }
  const created = iso(new Date());
  const id = `CH-${created.slice(2, 4)}${created.slice(5, 7)}${created.slice(8, 10)}-${randomHex(3)}`;
  await env.DB.prepare("INSERT INTO tickets(id,department,category,requester,location,title,description,priority,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .bind(id, department, category, requester, location, title, description, priority, "Aberto", created, created)
    .run();
  const ticket = await env.DB.prepare("SELECT * FROM tickets WHERE id = ?").bind(id).first();
  return json({ ok: true, ticket }, 201);
}

async function moveOrder(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request, "Payload muito grande");
  const orderId = text(body.order_id, 32);
  const locationId = text(body.location_id, 32);
  const order = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(orderId).first<{ location_id: string }>();
  const location = await env.DB.prepare("SELECT id FROM locations WHERE id = ?").bind(locationId).first();
  if (!order || !location) return json({ error: "Pedido ou posição QR não reconhecido." }, 404);
  const moved = iso(new Date());
  await env.DB.batch([
    env.DB.prepare("INSERT INTO movements(order_id,from_location,to_location,moved_at,note) VALUES(?,?,?,?,?)").bind(orderId, order.location_id, locationId, moved, "Movimentação registrada por QR"),
    env.DB.prepare("UPDATE orders SET location_id = ?, last_move = ? WHERE id = ?").bind(locationId, moved, orderId),
  ]);
  const updated = await env.DB.prepare("SELECT o.*, l.label AS location_label FROM orders o JOIN locations l ON l.id = o.location_id WHERE o.id = ?").bind(orderId).first();
  return json({ ok: true, order: updated });
}

async function patchOrder(request: Request, env: Env, orderId: string): Promise<Response> {
  const body = await readJson(request, "Payload muito grande");
  const status = String(body.status ?? "");
  if (!ORDER_STATUSES.has(status)) return json({ error: "Etapa inválida." }, 400);
  const result = await env.DB.prepare("UPDATE orders SET status = ? WHERE id = ?").bind(status, orderId).run();
  if (!result.meta.changes) return json({ error: "Pedido não encontrado." }, 404);
  return json({ ok: true });
}

function randomHex(bytes: number): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return [...raw].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

export function assertHttp(error: unknown): Response | null {
  if (error instanceof HttpError) return json({ error: error.message }, error.status);
  return null;
}
