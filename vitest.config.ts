import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { hashSecret, hexToBytes } from "./src/crypto.ts";
import { TEST_PIN, TEST_SALT } from "./test/pin.ts";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("migrations");
  const pinHash = await hashSecret(TEST_PIN, hexToBytes(TEST_SALT));
  process.env.TI_PIN_HASH = pinHash;
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            TI_PIN_HASH: pinHash,
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/setup.ts"],
      fileParallelism: false,
    },
  };
});
