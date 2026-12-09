import { describe, expect, it } from "vitest";
import { signAccess } from "./access-fixture";
import { call } from "./helpers";

describe("Cloudflare Access JWT", () => {
  it("recusa token ausente, expirado, com audiência errada ou chave errada", async () => {
    const missing = await call("/ti/", {}, "203.0.113.50");
    expect(missing.status).toBe(401);

    const expired = await signAccess({ exp: Math.floor(Date.now() / 1000) - 60 });
    const expiredResponse = await call("/ti/", { headers: { "Cf-Access-Jwt-Assertion": expired } }, "203.0.113.51");
    expect(expiredResponse.status).toBe(401);

    const wrongAud = await signAccess({ aud: "outra-aplicacao" });
    const audResponse = await call("/ti/", { headers: { "Cf-Access-Jwt-Assertion": wrongAud } }, "203.0.113.52");
    expect(audResponse.status).toBe(401);

    const wrongIss = await signAccess({ iss: "https://outro.cloudflareaccess.com" });
    const issResponse = await call("/ti/", { headers: { "Cf-Access-Jwt-Assertion": wrongIss } }, "203.0.113.53");
    expect(issResponse.status).toBe(401);

    const garbage = await call("/ti/api/session", { headers: { "Cf-Access-Jwt-Assertion": "a.b.c" } }, "203.0.113.54");
    expect(garbage.status).toBe(401);
    expect(await garbage.text()).not.toContain("a.b.c");
  });

  it("aceita um JWT RS256 emitido para o time e a audiência configurados", async () => {
    const jwt = await signAccess();
    const page = await call("/ti/", { headers: { "Cf-Access-Jwt-Assertion": jwt } }, "203.0.113.55");
    expect(page.status).toBe(200);
    expect(page.headers.get("Cache-Control")).toBe("no-store");
    expect(await page.text()).toContain("Controle de TI");

    const script = await call("/ti/ti.js", { headers: { "Cf-Access-Jwt-Assertion": jwt } }, "203.0.113.55");
    expect(script.status).toBe(200);
    expect(await script.text()).toContain("/ti/api/");

    const bare = await call("/ti.js", {}, "203.0.113.56");
    expect(bare.status).toBe(401);
  });
});
