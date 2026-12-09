let startedAt = 0;

/** Isolate lifetime. Date.now() is 0 during Worker module startup, so the clock starts on the first request. */
export function uptimeSeconds(): number {
  const now = Date.now();
  if (startedAt === 0) startedAt = now;
  return Math.floor((now - startedAt) / 1000);
}
