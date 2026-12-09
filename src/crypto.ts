/** PBKDF2-SHA256 iterations. Python used 240_000, which exceeds the Workers Free 10 ms CPU budget. */
export const PBKDF2_ITERATIONS = 20_000;
const PIN_MAX_CHARS = 128;

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return !crypto.subtle.timingSafeEqual(a, a);
  return crypto.subtle.timingSafeEqual(a, b);
}

async function pbkdf2(value: string, salt: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(value), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return new Uint8Array(bits);
}

/** `saltHex:hashHex`. The plaintext is not retained. */
export async function hashSecret(value: string, salt = crypto.getRandomValues(new Uint8Array(16))): Promise<string> {
  const digest = await pbkdf2(value, salt);
  return `${bytesToHex(salt)}:${bytesToHex(digest)}`;
}

/**
 * Compare a password or PIN with a stored `salt:hash`. Always runs PBKDF2 so a malformed
 * stored value does not return early.
 */
export async function verifySecret(value: string, stored: string): Promise<boolean> {
  const [saltHex = "", hashHex = ""] = stored.split(":");
  const saltOk = /^[0-9a-f]{32}$/i.test(saltHex) && /^[0-9a-f]{64}$/i.test(hashHex);
  const salt = saltOk ? hexToBytes(saltHex) : new Uint8Array(16);
  const derived = await pbkdf2(value.slice(0, PIN_MAX_CHARS), salt);
  const expected = saltOk ? hexToBytes(hashHex) : derived;
  return saltOk && timingSafeEqualBytes(derived, expected);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}
