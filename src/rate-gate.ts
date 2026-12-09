import { DurableObject } from "cloudflare:workers";

export const LIMITS = {
  general: 120,
  login: 5,
  admin: 20,
  tickets: 10,
} as const;

export type LimitKind = keyof typeof LIMITS;

const WINDOW_SECONDS = 60;

export type LimitDecision = {
  blocked: LimitKind | null;
  retryAfter: number;
};

/**
 * One object per IPv4 address or IPv6 /64. Requests for the same key are serialized by the
 * Durable Object, so the SQLite counters cannot skip the way the Rate Limiting
 * binding did in production.
 */
export class RateGate extends DurableObject<Env> {
  private prunedWindow = -1;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS hits (
          kind TEXT NOT NULL,
          window_start INTEGER NOT NULL,
          n INTEGER NOT NULL,
          PRIMARY KEY (kind, window_start)
        )
      `);
    });
  }

  check(kinds: LimitKind[]): LimitDecision {
    const now = Math.floor(Date.now() / 1000);
    const windowStart = now - (now % WINDOW_SECONDS);
    const retryAfter = WINDOW_SECONDS - (now % WINDOW_SECONDS);
    if (this.prunedWindow !== windowStart) {
      this.ctx.storage.sql.exec("DELETE FROM hits WHERE window_start < ?", windowStart);
      this.prunedWindow = windowStart;
    }
    for (const kind of kinds) {
      if (!(kind in LIMITS)) return { blocked: "general", retryAfter };
      const existing = this.ctx.storage.sql
        .exec<{ n: number }>("SELECT n FROM hits WHERE kind = ? AND window_start = ?", kind, windowStart)
        .toArray()[0];
      const count = existing?.n ?? 0;
      if (count >= LIMITS[kind]) return { blocked: kind, retryAfter };
      if (existing) {
        this.ctx.storage.sql.exec("UPDATE hits SET n = ? WHERE kind = ? AND window_start = ?", count + 1, kind, windowStart);
      } else {
        this.ctx.storage.sql.exec("INSERT INTO hits (kind, window_start, n) VALUES (?, ?, 1)", kind, windowStart);
      }
    }
    return { blocked: null, retryAfter };
  }
}
