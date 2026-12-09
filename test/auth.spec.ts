import { describe, expect, it } from "vitest";
import { localAccessBypass } from "../src/access";
import { signAccess } from "./access-fixture";
import { call, login, tiHeaders } from "./helpers";
import { TEST_PIN } from "./pin";

describe("autenticação do console de TI", () => {
  it("exige JWT do Access e sessão da aplicação", async () => {
    const open = await call("/api/health", {}, "203.0.113.40");
    expect(open.status).toBe(200);

    const noJwt = await call("/ti/api/accounts", {}, "203.0.113.40");
    expect(noJwt.status).toBe(401);
    expect(await noJwt.json()).toEqual({ error: "Acesso Cloudflare Access necessário." });

    const jwt = await signAccess();
    const noSession = await call("/ti/api/accounts", { headers: { "Cf-Access-Jwt-Assertion": jwt } }, "203.0.113.41");
    expect(noSession.status).toBe(401);
    expect(await noSession.json()).toEqual({ error: "Acesso de TI necessário." });

    const wrong = await call(
      "/ti/api/login",
      { method: "POST", headers: { "Content-Type": "application/json", "Cf-Access-Jwt-Assertion": jwt }, body: JSON.stringify({ pin: "errado" }) },
      "203.0.113.42",
    );
    expect(wrong.status).toBe(401);
    const wrongBody = await wrong.text();
    expect(wrongBody).not.toContain("errado");
    expect(wrongBody).not.toContain(TEST_PIN);

    const token = await login("203.0.113.43");
    const accounts = await call("/ti/api/accounts", { headers: tiHeaders(token, jwt) }, "203.0.113.43");
    expect(accounts.status).toBe(200);
    const listed = await accounts.json<{ accounts: Array<Record<string, unknown>> }>();
    expect(listed.accounts.length).toBeGreaterThanOrEqual(5);
    expect(listed.accounts.some((account) => "password_hash" in account)).toBe(false);
    expect(JSON.stringify(listed)).not.toContain("temporary_password");

    const session = await call("/ti/api/session", { headers: { Cookie: `ti_session=${token}`, "Cf-Access-Jwt-Assertion": jwt } }, "203.0.113.43");
    expect(await session.json()).toEqual({ authenticated: true });

    const out = await call("/ti/api/logout", { method: "POST", headers: tiHeaders(token, jwt), body: "{}" }, "203.0.113.43");
    expect(out.status).toBe(200);
    expect(out.headers.get("Set-Cookie")).toContain("Max-Age=0");
    const after = await call("/ti/api/session", { headers: { Cookie: `ti_session=${token}`, "Cf-Access-Jwt-Assertion": jwt } }, "203.0.113.44");
    expect(await after.json()).toEqual({ authenticated: false });
  });

  it("cria conta, desativa e redefine senha sem devolver o hash", async () => {
    const jwt = await signAccess();
    const token = await login("203.0.113.45");
    const headers = tiHeaders(token, jwt);
    const created = await call(
      "/ti/api/accounts",
      {
        method: "POST",
        headers,
        body: JSON.stringify({ username: "nova.conta", display_name: "Conta Nova", department: "Produção", role: "Solicitante" }),
      },
      "203.0.113.45",
    );
    expect(created.status).toBe(201);
    const body = await created.json<{ temporary_password: string; account: { id: string } }>();
    expect(body.temporary_password.length).toBeGreaterThan(8);
    expect(JSON.stringify(body)).not.toContain("password_hash");

    const duplicate = await call(
      "/ti/api/accounts",
      { method: "POST", headers, body: JSON.stringify({ username: "nova.conta", display_name: "Outra", department: "Produção", role: "Solicitante" }) },
      "203.0.113.45",
    );
    expect(duplicate.status).toBe(409);

    const disabled = await call(
      `/ti/api/accounts/${body.account.id}`,
      { method: "PATCH", headers, body: JSON.stringify({ active: 0 }) },
      "203.0.113.45",
    );
    expect(disabled.status).toBe(200);
    expect(await disabled.json()).toEqual({ ok: true, temporary_password: null });

    const reset = await call(
      `/ti/api/accounts/${body.account.id}`,
      { method: "PATCH", headers, body: JSON.stringify({ active: 1, reset_password: true }) },
      "203.0.113.45",
    );
    const resetBody = await reset.json<{ temporary_password: string }>();
    expect(reset.status).toBe(200);
    expect(resetBody.temporary_password).not.toBe(body.temporary_password);

    const bad = await call(
      `/ti/api/accounts/${body.account.id}`,
      { method: "PATCH", headers, body: JSON.stringify({ active: true }) },
      "203.0.113.45",
    );
    expect(bad.status).toBe(400);

    const opened = await call(
      "/api/tickets",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          department: "Administrativo",
          category: "Tecnologia da Informação",
          requester: "Nilo",
          location: "Escritório",
          title: "Acesso",
          description: "Liberar o console de demonstração.",
          priority: "Normal",
        }),
      },
      "203.0.113.46",
    );
    expect(opened.status).toBe(201);
    const openedBody = await opened.json<{ ticket: { id: string } }>();
    const updated = await call(
      `/ti/api/tickets/${openedBody.ticket.id}`,
      { method: "PATCH", headers, body: JSON.stringify({ status: "Em atendimento" }) },
      "203.0.113.45",
    );
    expect(updated.status).toBe(200);
    const updatedBody = await updated.json<{ ticket: { status: string } }>();
    expect(updatedBody.ticket.status).toBe("Em atendimento");
  });

  it("não libera o bypass local fora do loopback e sem a flag", () => {
    const loopback = new Request("http://127.0.0.1/ti/");
    expect(localAccessBypass(loopback, "")).toBe(false);
    expect(localAccessBypass(loopback, "1")).toBe(true);
    const edged = new Request("http://127.0.0.1/ti/", { headers: { "cf-ray": "abc" } });
    expect(localAccessBypass(edged, "1")).toBe(false);
    const remote = new Request("https://oficina.example/ti/");
    expect(localAccessBypass(remote, "1")).toBe(false);
  });
});
