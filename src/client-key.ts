/**
 * Rate-limit identity. IPv4 is kept as sent. IPv6 is the /64 network (the first
 * 64 bits), so privacy addresses that only rotate the interface id share a counter.
 * Compressed, padded, and uppercase forms normalize to the same prefix.
 */
export function rateLimitKey(address: string): string {
  const trimmed = address.trim();
  if (isIPv4(trimmed)) return trimmed;
  const groups = parseIPv6(trimmed);
  if (!groups) return trimmed.slice(0, 200);
  const mapped = ipv4FromMapped(groups);
  if (mapped) return mapped;
  return groups
    .slice(0, 4)
    .map((group) => group.toString(16).padStart(4, "0"))
    .join(":");
}

function isIPv4(value: string): boolean {
  const parts = value.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function ipv4ToHextets(value: string): [number, number] | null {
  if (!isIPv4(value)) return null;
  const [a, b, c, d] = value.split(".").map((part) => Number(part));
  return [(a << 8) | b, (c << 8) | d];
}

/** IPv4-mapped form ::ffff:0:0/96. The key is the embedded IPv4, not the shared /64 of all mapped addresses. */
function ipv4FromMapped(groups: number[]): string | null {
  const mapped = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0xffff;
  if (!mapped) return null;
  const high = groups[6] ?? 0;
  const low = groups[7] ?? 0;
  return `${(high >> 8) & 255}.${high & 255}.${(low >> 8) & 255}.${low & 255}`;
}

function parseGroup(group: string): number | null {
  if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
  return Number.parseInt(group, 16);
}

function parseSide(side: string): number[] | null {
  if (!side) return [];
  const groups: number[] = [];
  for (const group of side.split(":")) {
    const value = parseGroup(group);
    if (value === null) return null;
    groups.push(value);
  }
  return groups;
}

function parseIPv6(raw: string): number[] | null {
  let value = raw.trim().toLowerCase();
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);
  const zone = value.indexOf("%");
  if (zone !== -1) value = value.slice(0, zone);
  if (!value.includes(":")) return null;

  if (value.includes(".")) {
    const lastColon = value.lastIndexOf(":");
    const embedded = ipv4ToHextets(value.slice(lastColon + 1));
    if (!embedded) return null;
    value = `${value.slice(0, lastColon + 1)}${embedded[0].toString(16)}:${embedded[1].toString(16)}`;
  }

  const pieces = value.split("::");
  if (pieces.length > 2) return null;
  const left = parseSide(pieces[0] ?? "");
  if (!left) return null;
  if (pieces.length === 1) return left.length === 8 ? left : null;
  const right = parseSide(pieces[1] ?? "");
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}
