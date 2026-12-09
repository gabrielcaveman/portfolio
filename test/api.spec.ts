import { describe, expect, it } from "vitest";
import { call } from "./helpers";

describe("painel operacional", () => {
  it("responde saúde sem banco e com cabeçalhos de segurança", async () => {
    const response = await call("/api/health", {}, "203.0.113.30");
    expect(response.status).toBe(200);
    const body = await response.json<{ status: string; uptime_seconds: number; timestamp: string }>();
    expect(body.status).toBe("UP");
    expect(body.uptime_seconds).toBeGreaterThanOrEqual(0);
    expect(body.uptime_seconds).toBeLessThan(120);
    expect(body.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$/);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
    expect(response.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
  });

  it("entrega a simulação fictícia com a mesma forma do painel local", async () => {
    const response = await call("/api/bootstrap", {}, "203.0.113.31");
    expect(response.status).toBe(200);
    const body = await response.json<{
      simulation: boolean;
      employee_count: number;
      employees: Array<{ id: string; role: string; base_salary: number; benefits: number; total_cost: number }>;
      products: Array<{ name: string; unit_cost: number; suggested_price: number }>;
      orders: Array<{ id: string; product: string; status: string; location_id: string; priority: string }>;
      locations: Array<{ id: string }>;
      monthly: Array<{ month: string }>;
      benchmark: { reference: number };
    }>();
    expect(body.simulation).toBe(true);
    expect(body.employee_count).toBe(50);
    const first = body.employees.find((employee) => employee.id === "SIM-001");
    expect(first).toMatchObject({ id: "SIM-001", role: "Projetista", base_salary: 3520, benefits: 598.4 });
    expect(first?.total_cost).toBeCloseTo(3520 + 598.4 + 3520 * 0.62, 2);
    expect(body.products).toHaveLength(6);
    const kitchen = body.products.find((product) => product.name === "Cozinha planejada linear");
    expect(kitchen?.suggested_price).toBeGreaterThan(kitchen?.unit_cost ?? 0);
    expect(body.orders).toHaveLength(28);
    expect(body.orders.find((order) => order.id === "PED-26-0001")).toMatchObject({
      product: "Painel de TV planejado",
      status: "Em corte",
      location_id: "LOC-ACAB-01",
      priority: "Normal",
    });
    expect(body.locations).toHaveLength(9);
    expect(body.monthly[0]?.month).toBe("2025-12");
    expect(body.monthly[11]?.month).toBe("2026-11");
    expect(body.benchmark.reference).toBe(12500);
  });

  it("registra chamado, movimenta pedido e atualiza etapa", async () => {
    const created = await call(
      "/api/tickets",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://oficina.test" },
        body: JSON.stringify({
          department: "Produção",
          category: "Manutenção",
          requester: "Ana",
          location: "Corte",
          title: "Serra parada",
          description: "A seccionadora da simulação não liga.",
          priority: "Alta",
        }),
      },
      "203.0.113.32",
    );
    expect(created.status).toBe(201);
    const ticket = await created.json<{ ticket: { id: string; status: string } }>();
    expect(ticket.ticket.id).toMatch(/^CH-\d{6}-[0-9A-F]{6}$/);
    expect(ticket.ticket.status).toBe("Aberto");

    const invalid = await call(
      "/api/tickets",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "incompleto" }) },
      "203.0.113.32",
    );
    expect(invalid.status).toBe(400);

    const foreign = await call(
      "/api/tickets",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
        body: JSON.stringify({
          department: "Produção",
          category: "Manutenção",
          requester: "Ana",
          title: "Outro",
          description: "Não deve entrar.",
          priority: "Normal",
        }),
      },
      "203.0.113.33",
    );
    expect(foreign.status).toBe(403);

    const moved = await call(
      "/api/move",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: "PED-26-0001", location_id: "LOC-EXP-01" }),
      },
      "203.0.113.32",
    );
    expect(moved.status).toBe(200);
    const moveBody = await moved.json<{ order: { location_label: string } }>();
    expect(moveBody.order.location_label).toBe("Expedição · Pronto para envio · 01");

    const missing = await call(
      "/api/move",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ order_id: "NAO", location_id: "LOC-EXP-01" }) },
      "203.0.113.32",
    );
    expect(missing.status).toBe(404);

    const patched = await call(
      "/api/orders/PED-26-0001",
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "Em montagem" }) },
      "203.0.113.32",
    );
    expect(patched.status).toBe(200);
    const badStatus = await call(
      "/api/orders/PED-26-0001",
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "Entregue" }) },
      "203.0.113.32",
    );
    expect(badStatus.status).toBe(400);
  });

  it("gera QR em SVG e planilha xlsx", async () => {
    const qr = await call("/api/qr/order/PED-26-0002", {}, "203.0.113.34");
    expect(qr.status).toBe(200);
    expect(qr.headers.get("Content-Type")).toContain("image/svg+xml");
    const svg = await qr.text();
    expect(svg).toContain("<svg");
    expect(svg).toContain("#17392f");
    const missing = await call("/api/qr/order/NAO-EXISTE", {}, "203.0.113.34");
    expect(missing.status).toBe(404);

    const sheet = await call("/api/export.xlsx", {}, "203.0.113.34");
    expect(sheet.status).toBe(200);
    expect(sheet.headers.get("Content-Type")).toContain("spreadsheetml.sheet");
    expect(sheet.headers.get("Content-Disposition")).toContain("oficina-atlas-simulacao-");
    const bytes = new Uint8Array(await sheet.arrayBuffer());
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("Premissas");
    expect(text).toContain("PED-26-0002");
    expect(text).toContain("Simulação fictícia");
  });

  it("serve a página do pedido e rejeita payload grande", async () => {
    const page = await call("/lp/PED-26-0001", {}, "203.0.113.35");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Oficina Atlas");
    const huge = await call(
      "/api/move",
      { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": "13000" }, body: "{}" },
      "203.0.113.35",
    );
    expect(huge.status).toBe(400);
  });
});
