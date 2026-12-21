import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isPrivateHostname, urlPointsAtPrivateHost } from "./private-host";
import { assertSafeExternalUrl, safeFetchExternal } from "./url-guard.server";

describe("private-host classification", () => {
  it("flags loopback, link-local, LAN and metadata hosts", () => {
    expect(isPrivateHostname("localhost")).toBe(true);
    expect(isPrivateHostname("127.0.0.1")).toBe(true);
    expect(isPrivateHostname("169.254.169.254")).toBe(true);
    expect(isPrivateHostname("10.1.2.3")).toBe(true);
    expect(isPrivateHostname("192.168.0.5")).toBe(true);
    expect(isPrivateHostname("172.16.9.9")).toBe(true);
    expect(isPrivateHostname("::1")).toBe(true);
    expect(isPrivateHostname("metadata.google.internal")).toBe(true);
    expect(isPrivateHostname("box.local")).toBe(true);
  });

  it("allows public hosts", () => {
    expect(isPrivateHostname("api.openai.com")).toBe(false);
    expect(isPrivateHostname("8.8.8.8")).toBe(false);
    expect(isPrivateHostname("example.com")).toBe(false);
  });

  it("classifies full URLs", () => {
    expect(urlPointsAtPrivateHost("http://127.0.0.1:11434/v1")).toBe(true);
    expect(urlPointsAtPrivateHost("https://api.groq.com/openai/v1")).toBe(false);
    expect(urlPointsAtPrivateHost("not a url")).toBe(false);
  });
});

describe("assertSafeExternalUrl", () => {
  it("rejects non-http(s) schemes", () => {
    expect(() => assertSafeExternalUrl("file:///etc/passwd")).toThrow();
    expect(() => assertSafeExternalUrl("ftp://example.com")).toThrow();
  });

  it("rejects private and metadata hosts", () => {
    expect(() => assertSafeExternalUrl("http://169.254.169.254/latest/meta-data")).toThrow();
    expect(() => assertSafeExternalUrl("http://localhost:5000/translate")).toThrow();
    expect(() => assertSafeExternalUrl("http://127.0.0.1:1234/v1")).toThrow();
    expect(() => assertSafeExternalUrl("http://10.0.0.1/")).toThrow();
    expect(() => assertSafeExternalUrl("http://metadata.google.internal/")).toThrow();
  });

  it("allows public http(s) URLs", () => {
    expect(assertSafeExternalUrl("https://api.example.com/v1?x=1").hostname).toBe(
      "api.example.com",
    );
  });

  it("allowPrivate opts in for self-hosted providers but keeps scheme checks", () => {
    expect(
      assertSafeExternalUrl("http://127.0.0.1:1234/v1/chat/completions", { allowPrivate: true })
        .hostname,
    ).toBe("127.0.0.1");
    expect(() => assertSafeExternalUrl("file:///etc/passwd", { allowPrivate: true })).toThrow();
  });
});

describe("safeFetchExternal", () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });

  function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, init });
      return handler(url, init);
    }) as typeof fetch;
    return calls;
  }

  it("follows redirects between public hosts", async () => {
    const calls = mockFetch((url) => {
      if (url === "https://a.example.com/x") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://b.example.com/y" },
        });
      }
      return new Response("ok", { status: 200 });
    });
    const res = await safeFetchExternal("https://a.example.com/x");
    expect(res.status).toBe(200);
    await res.text();
    expect(calls.map((c) => c.url)).toEqual(["https://a.example.com/x", "https://b.example.com/y"]);
  });

  it("refuses redirects to private / metadata hosts (SSRF)", async () => {
    const calls = mockFetch((url) => {
      if (url === "https://public.example.com/start") {
        return new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" },
        });
      }
      return new Response("secret", { status: 200 });
    });
    await expect(safeFetchExternal("https://public.example.com/start")).rejects.toThrow(
      /Private or link-local/,
    );
    // The private hop must never actually be fetched.
    expect(calls.every((c) => !c.url.includes("169.254.169.254"))).toBe(true);
  });

  it("downgrades POST to GET across 301/302 and keeps method for 307", async () => {
    const calls = mockFetch((url, init) => {
      if (url === "https://a.example.com/post") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://b.example.com/next" },
        });
      }
      return new Response(JSON.stringify({ method: init?.method ?? "GET" }), { status: 200 });
    });
    const res = await safeFetchExternal("https://a.example.com/post", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q: 1 }),
    });
    await res.json();
    expect(calls[1].init?.method).toBe("GET");
    expect(calls[1].init?.body).toBeUndefined();

    const calls2 = mockFetch((url, init) => {
      if (url === "https://a.example.com/post") {
        return new Response(null, {
          status: 307,
          headers: { location: "https://b.example.com/next" },
        });
      }
      return new Response("ok", { status: 200 });
    });
    await safeFetchExternal("https://a.example.com/post", {
      method: "POST",
      body: JSON.stringify({ q: 1 }),
    });
    expect(calls2[1].init?.method).toBe("POST");
    expect(calls2[1].init?.body).toBe(JSON.stringify({ q: 1 }));
  });

  it("honours allowPrivate for local provider endpoints", async () => {
    const calls = mockFetch(() => new Response("ok", { status: 200 }));
    const res = await safeFetchExternal(
      "http://127.0.0.1:11434/v1/chat/completions",
      { method: "POST", body: "{}" },
      { allowPrivate: true },
    );
    expect(res.status).toBe(200);
    expect(calls[0].url).toBe("http://127.0.0.1:11434/v1/chat/completions");
  });

  it("blocks private hosts outright without allowPrivate", async () => {
    mockFetch(() => new Response("ok", { status: 200 }));
    await expect(safeFetchExternal("http://127.0.0.1:8080/v1")).rejects.toThrow(
      /Private or link-local/,
    );
  });
});
