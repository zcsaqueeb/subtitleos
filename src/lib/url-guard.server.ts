/**
 * SSRF guards for server-side fetches that use user-supplied URLs.
 * Blocks non-http(s) schemes and private / link-local / loopback / metadata hosts.
 *
 * Exception: providers that are DESIGNED to run on the user's own machine
 * (LM Studio, Ollama, llama.cpp, LiteLLM, self-hosted Whisper / LibreTranslate)
 * are allowed to reach loopback / LAN addresses — see isLocalTranslationProvider
 * / isLocalTranscriptionProvider in the registries, which pass `allowPrivate`.
 */
import { isPrivateHostname } from "./private-host";

export type ExternalUrlOptions = {
  /** Allow loopback / LAN hosts (for intentionally-local provider endpoints). */
  allowPrivate?: boolean;
};

export function assertSafeExternalUrl(raw: string, opts: ExternalUrlOptions = {}): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("Invalid URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("Only http(s) URLs are allowed");
  }
  const host = u.hostname.toLowerCase();
  if (!host) throw new Error("Invalid URL host");
  if (!opts.allowPrivate && isPrivateHostname(host)) {
    throw new Error("Private or link-local addresses are not allowed");
  }
  return u;
}

/**
 * SSRF-hardened fetch for user- or provider-supplied URLs.
 *
 * `assertSafeExternalUrl` alone is not enough: a public URL can 302-redirect
 * to an internal address (169.254.169.254, localhost, …) and Node's fetch
 * would follow it with the guard never seeing the hop. This wrapper handles
 * redirects manually and re-validates EVERY hop before following it.
 *
 * Also normalizes redirect semantics like the platform fetch does:
 * 301/302/303 switch non-GET requests to GET (body dropped); 307/308 keep
 * method and body.
 */
export async function safeFetchExternal(
  raw: string | URL,
  init: RequestInit = {},
  opts: ExternalUrlOptions & { maxRedirects?: number } = {},
): Promise<Response> {
  const maxRedirects = opts.maxRedirects ?? 4;
  let url = typeof raw === "string" ? raw : raw.toString();
  let method = (init.method ?? "GET").toUpperCase();
  let body = init.body as BodyInit | undefined;
  const headers = new Headers(init.headers);
  const guardOpts = { allowPrivate: opts.allowPrivate === true };

  for (let hop = 0; ; hop++) {
    const u = assertSafeExternalUrl(url, guardOpts);
    const response = await fetch(u, { ...init, method, headers, body, redirect: "manual" });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    if (!location || hop >= maxRedirects) return response;

    // Resolve relative redirects against the current URL, then validate.
    url = new URL(location, u).toString();
    if (
      response.status === 303 ||
      ((response.status === 301 || response.status === 302) &&
        method !== "GET" &&
        method !== "HEAD")
    ) {
      method = "GET";
      body = undefined;
      headers.delete("content-type");
      headers.delete("content-length");
    }
    response.body?.cancel().catch(() => {});
  }
}
