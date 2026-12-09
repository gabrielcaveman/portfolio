import { requireAccess } from "./access";
import { uptimeSeconds } from "./clock";
import { withSecurity } from "./http";
import { assertHttp, handlePanel } from "./panel";
import { enforceRateLimit } from "./rate-limit";
import { RateGate } from "./rate-gate";
import { handleTi, tiHttpError } from "./ti";

export { RateGate };

function isTi(pathname: string): boolean {
  return pathname === "/ti" || pathname.startsWith("/ti/") || pathname === "/ti.html" || pathname === "/ti.js" || pathname === "/ti.css";
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
    let status = 500;
    try {
      const limited = await enforceRateLimit(request, env, pathname);
      if (limited) {
        status = limited.status;
        return withSecurity(limited);
      }
      if (request.method === "OPTIONS") {
        const empty = new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, OPTIONS", "Cache-Control": "no-store" } });
        status = 204;
        return withSecurity(empty);
      }
      let response: Response;
      if (isTi(pathname)) {
        const denied = await requireAccess(request, env);
        response = denied ?? (await handleTi(request, env, pathname));
      } else if (pathname === "/" || pathname === "/index.html") {
        response = await env.ASSETS.fetch(request);
      } else {
        response = await handlePanel(request, env, pathname);
      }
      status = response.status;
      const cache = pathname.startsWith("/api/") || isTi(pathname) ? "no-store" : undefined;
      return withSecurity(response, cache);
    } catch (error) {
      const http = assertHttp(error) ?? tiHttpError(error);
      const response = http ?? Response.json({ error: "Falha interna." }, { status: 500, headers: { "Cache-Control": "no-store" } });
      status = response.status;
      console.error(JSON.stringify({ event: "request_error", path: pathname, status, name: error instanceof Error ? error.name : "error" }));
      return withSecurity(response);
    } finally {
      console.log(JSON.stringify({ event: "request", method: request.method, path: pathname, status, uptime_seconds: uptimeSeconds() }));
    }
  },
} satisfies ExportedHandler<Env>;
