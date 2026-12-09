import { describe, expect, it } from "vitest";
import { rateLimitKey } from "../src/client-key";
import { enforceRateLimit } from "../src/rate-limit";
import { signAccess } from "./access-fixture";
import { call, login, tiHeaders } from "./helpers";
import { TEST_PIN } from "./pin";

async function statuses(path: string, count: number, init: RequestInit, ip: string): Promise<number[]> {
  const codes: number[] = [];
  for (let i = 0; i < count; i++) codes.push((await call(path, init, ip)).status);
  return codes;
}

describe("chave do limite", () => {
  it("mantém o IPv4 e agrupa IPv6 pelo /64, inclusive formas comprimidas", () => {
    expect(rateLimitKey("203.0.113.60")).toBe("203.0.113.60");
    expect(rateLimitKey("203.0.113.61")).toBe("203.0.113.61");
    expect(rateLimitKey("::ffff:203.0.113.60")).toBe("203.0.113.60");
    expect(rateLimitKey("0:0:0:0:0:ffff:203.0.113.60")).toBe("203.0.113.60");

    const prefix = "2001:0db8:abcd:0012";
    for (const address of [
      "2001:db8:abcd:12::1",
      "2001:0db8:abcd:0012::1",
      "2001:DB8:ABCD:12:0:0:0:1",
      "2001:db8:abcd:12:ffff:ffff:ffff:ffff",
      "[2001:db8:abcd:12::99]",
      "2001:db8:abcd:0012:dead:beef:0:1",
    ]) {
      expect(rateLimitKey(address)).toBe(prefix);
    }
    expect(rateLimitKey("2001:db8:abcd:13::1")).toBe("2001:0db8:abcd:0013");
    expect(rateLimitKey("2001:db8::1")).toBe("2001:0db8:0000:0000");
    expect(rateLimitKey("::1")).toBe("0000:0000:0000:0000");
    expect(rateLimitKey("fe80::1%eth0")).toBe("fe80:0000:0000:0000");
  });
});

describe("limites de taxa", () => {
  it("devolve 429 no PIN depois de 5 tentativas por minuto", async () => {
    const jwt = await signAccess();
    const init: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json", "Cf-Access-Jwt-Assertion": jwt },
      body: JSON.stringify({ pin: "nao-serve" }),
    };
    const codes = await statuses("/ti/api/login", 5, init, "203.0.113.60");
    expect(codes.every((code) => code === 401)).toBe(true);
    const blocked = await call("/ti/api/login", init, "203.0.113.60");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    expect(Number(blocked.headers.get("Retry-After"))).toBeLessThanOrEqual(60);
    expect(await blocked.json()).toEqual({ error: "Muitas tentativas. Aguarde um minuto." });
    const otherIp = await call("/ti/api/login", { ...init, body: JSON.stringify({ pin: TEST_PIN }) }, "203.0.113.61");
    expect(otherIp.status).toBe(200);
  });

  it("limita chamados e operações administrativas com mais rigor que o painel", async () => {
    const ticket = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        department: "Administrativo",
        category: "Tecnologia da Informação",
        requester: "Lia",
        location: "",
        title: "Impressora",
        description: "Fila de teste.",
        priority: "Normal",
      }),
    };
    const posted = await statuses("/api/tickets", 10, ticket, "203.0.113.62");
    expect(posted.every((code) => code === 201)).toBe(true);
    const extra = await call("/api/tickets", ticket, "203.0.113.62");
    expect(extra.status).toBe(429);
    expect(await extra.json()).toEqual({ error: "Muitos chamados em pouco tempo. Aguarde um minuto." });

    const jwt = await signAccess();
    const token = await login("203.0.113.63");
    const headers = tiHeaders(token, jwt);
    const reads = await statuses("/ti/api/accounts", 20, { headers }, "203.0.113.63");
    expect(reads.every((code) => code === 200)).toBe(true);
    const blocked = await call("/ti/api/accounts", { headers }, "203.0.113.63");
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: "Muitas operações administrativas. Aguarde um minuto." });
  });

  it("limita o painel em 120 pedidos por minuto e não conta a saúde no Durable Object", async () => {
    const codes = await statuses("/api/no-such-route", 120, {}, "203.0.113.64");
    expect(codes.every((code) => code === 404)).toBe(true);
    const blocked = await call("/api/no-such-route", {}, "203.0.113.64");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    expect(await blocked.json()).toEqual({ error: "Muitas solicitações. Aguarde um minuto." });
    const fresh = await call("/api/no-such-route", {}, "203.0.113.65");
    expect(fresh.status).toBe(404);

    const health: number[] = [];
    for (let i = 0; i < 140; i++) health.push((await call("/api/health", {}, "203.0.113.64")).status);
    expect(health.every((code) => code === 200)).toBe(true);
  });

  it("junta endereços IPv6 temporários do mesmo /64 no limite de login", async () => {
    const jwt = await signAccess();
    const attempt = (ip: string) =>
      call(
        "/ti/api/login",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "Cf-Access-Jwt-Assertion": jwt },
          body: JSON.stringify({ pin: "nao-serve" }),
        },
        ip,
      );
    const first = ["2001:db8:aaaa:1::10", "2001:0db8:aaaa:0001:ffff::99", "2001:DB8:aaaa:1:0:0:0:20", "2001:db8:aaaa:1:dead:beef::1", "2001:db8:aaaa:1::abcd"];
    for (const ip of first) expect((await attempt(ip)).status).toBe(401);
    const blocked = await attempt("2001:db8:aaaa:1:ffff:ffff:ffff:ffff");
    expect(blocked.status).toBe(429);
    const otherPrefix = await attempt("2001:db8:aaaa:2::1");
    expect(otherPrefix.status).toBe(401);
    const v4 = await attempt("198.51.100.20");
    expect(v4.status).toBe(401);
  });

  it("fecha com 503 se o contador não responder", async () => {
    const request = new Request("https://oficina.test/api/bootstrap", { headers: { "CF-Connecting-IP": "203.0.113.66" } });
    const response = await enforceRateLimit(request, {
      RATE_GATE: {
        getByName() {
          return {
            check() {
              return Promise.reject(new Error("durable object unavailable"));
            },
          };
        },
      },
    }, "/api/bootstrap");
    expect(response?.status).toBe(503);
    expect(await response?.json()).toEqual({ error: "Limite de uso indisponível." });
  });
});
