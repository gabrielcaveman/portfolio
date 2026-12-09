import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import worker from "../src/index";
import { signAccess } from "./access-fixture";
import { TEST_PIN } from "./pin";

export async function call(path: string, init: RequestInit = {}, ip = "203.0.113.10"): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("CF-Connecting-IP")) headers.set("CF-Connecting-IP", ip);
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`https://oficina.test${path}`, { ...init, headers }), env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

export async function login(ip = "203.0.113.20"): Promise<string> {
  const response = await call(
    "/ti/api/login",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "Cf-Access-Jwt-Assertion": await signAccess() },
      body: JSON.stringify({ pin: TEST_PIN }),
    },
    ip,
  );
  if (response.status !== 200) throw new Error(`login failed: ${response.status} ${await response.text()}`);
  const cookie = response.headers.get("Set-Cookie") ?? "";
  const match = /ti_session=([^;]+)/.exec(cookie);
  if (!match?.[1]) throw new Error("missing session cookie");
  return match[1];
}

export function tiHeaders(token: string, jwt: string): HeadersInit {
  return { "Content-Type": "application/json", Cookie: `ti_session=${token}`, "Cf-Access-Jwt-Assertion": jwt };
}
