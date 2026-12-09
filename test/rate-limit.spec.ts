import { describe, expect, it } from "vitest";
import { signAccess } from "./access-fixture";
import { call, login, tiHeaders } from "./helpers";
import { TEST_PIN } from "./pin";

async function statuses(path: string, count: number, init: RequestInit, ip: string): Promise<number[]> {
  const codes: number[] = [];
  for (let i = 0; i < count; i++) codes.push((await call(path, init, ip)).status);
  return codes;
}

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
    expect(blocked.headers.get("Retry-After")).toBe("60");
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

  it("limita qualquer rota do painel, inclusive a saúde", async () => {
    const codes = await statuses("/api/health", 120, {}, "203.0.113.64");
    expect(codes.every((code) => code === 200)).toBe(true);
    const blocked = await call("/api/health", {}, "203.0.113.64");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBe("60");
    expect(await blocked.json()).toEqual({ error: "Muitas solicitações. Aguarde um minuto." });
    const fresh = await call("/api/health", {}, "203.0.113.65");
    expect(fresh.status).toBe(200);
  });
});
