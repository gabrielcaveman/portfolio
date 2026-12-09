import { applyD1Migrations, env } from "cloudflare:test";
import { seedDemo } from "../src/demo-data";
import { accessJwks, CERTS_URL } from "./access-fixture";

type Migration = { name: string; queries: string[] };

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (url === CERTS_URL) {
    return new Response(JSON.stringify(accessJwks), { status: 200, headers: { "content-type": "application/json" } });
  }
  return realFetch(input, init);
};

const migrations = (env as unknown as { TEST_MIGRATIONS: Migration[] }).TEST_MIGRATIONS;
await applyD1Migrations(env.DB, migrations);
await seedDemo(env.DB, new Date("2026-12-09T12:00:00.000Z"));
