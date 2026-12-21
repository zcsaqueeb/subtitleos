// Pure URL-host classification shared by client and server code.
// No server-only imports: both url-guard.server.ts and the provider
// registries need to decide whether a host is loopback / link-local.

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
]);

export function isPrivateIPv4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true; // link-local incl. 169.254.169.254 metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export function isPrivateIPv6(host: string): boolean {
  // Strip brackets if URL.hostname kept them
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "::1" || h === "::") return true;
  if (h.startsWith("fc") || h.startsWith("fd")) return true; // unique local fc00::/7
  if (h.startsWith("fe80")) return true; // link-local
  if (h.startsWith("::ffff:")) {
    // IPv4-mapped
    return isPrivateIPv4(h.slice(7));
  }
  return false;
}

/** True when the hostname refers to loopback, link-local, LAN or metadata addresses. */
export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (host.endsWith(".local") || host.endsWith(".internal")) return true;
  return isPrivateIPv4(host) || isPrivateIPv6(host);
}

/** True when a full URL string points at a private / loopback host. */
export function urlPointsAtPrivateHost(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return isPrivateHostname(u.hostname);
  } catch {
    return false;
  }
}
