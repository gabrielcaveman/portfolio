import { writeFileSync } from "node:fs";
import { buildSeedSql } from "../src/demo-data.ts";

const sql = await buildSeedSql(new Date());
const outFlag = process.argv.indexOf("--out");
if (outFlag !== -1) {
  const target = process.argv[outFlag + 1];
  if (!target) {
    console.error("Use --out caminho/para/seed.sql");
    process.exit(1);
  }
  writeFileSync(target, sql, "utf8");
} else {
  process.stdout.write(sql);
}
