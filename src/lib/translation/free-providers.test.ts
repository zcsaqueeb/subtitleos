import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatch } from "./dispatcher.server";
import { deepLXEndpoint, isDeepLXBanner, splitMyMemoryText } from "./free-providers.server";
import { getProvider, isFreeProvider } from "./registry";

afterEach(() => vi.unstubAllGlobals());

describe("additional free providers", () => {
  it.each(["mymemory", "libretranslate"])("%s requires no account key", (id) => {
    expect(isFreeProvider(id)).toBe(true);
    expect(getProvider(id)?.requiresApiKey).toBe(false);
  });

  it("splits UTF-8 text at the actual 500-byte MyMemory limit without losing characters", () => {
    const text = "नमस्ते 🌍".repeat(100);
    const parts = splitMyMemoryText(text);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join("")).toBe(text);
    for (const part of parts)
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(500);
  });

  it("translates MyMemory cues in order without a key and preserves empty cues", async () => {
    const fetchMock = vi.fn(async (_url: unknown) =>
      Response.json({ responseStatus: 200, responseData: { translatedText: "Hola &amp; adiós" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await dispatch({
      providerId: "mymemory",
      sourceLang: "en",
      targetLang: "es",
      cues: ["Hello & goodbye", ""],
    });
    expect(result).toEqual(["Hola & adiós", ""]);
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.searchParams.get("langpair")).toBe("en|es");
    expect(url.searchParams.has("key")).toBe(false);
  });

  it("rejects MyMemory quota responses instead of exporting an error as subtitles", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          responseStatus: 429,
          quotaFinished: true,
          responseData: { translatedText: "LIMIT REACHED" },
        }),
      ),
    );
    await expect(
      dispatch({ providerId: "mymemory", sourceLang: "en", targetLang: "es", cues: ["Hello"] }),
    ).rejects.toThrow("429");
  });

  it("requires an explicit LibreTranslate endpoint", async () => {
    await expect(
      dispatch({
        providerId: "libretranslate",
        sourceLang: "auto",
        targetLang: "es",
        cues: ["Hello"],
      }),
    ).rejects.toThrow("endpoint URL");
  });

  it("uses LibreTranslate automatic detection and passes a personal key only when provided", async () => {
    const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) =>
      Response.json({ translatedText: "Hola" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(
      await dispatch({
        providerId: "libretranslate",
        url: "https://translate.example.org/translate",
        sourceLang: "auto",
        targetLang: "es",
        cues: ["Hello"],
      }),
    ).toEqual(["Hola"]);
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body).toEqual({ q: "Hello", source: "auto", target: "es", format: "text" });
  });

  it.each(["mymemory", "libretranslate"])(
    "%s rejects Roman Hindi instead of silently returning Devanagari",
    async (providerId) => {
      await expect(
        dispatch({ providerId, sourceLang: "en", targetLang: "hi-Latn", cues: ["Hello"] }),
      ).rejects.toThrow("cannot output Hinglish");
    },
  );
});

describe("DeepLX keyed endpoint (public free endpoint was locked down)", () => {
  it("injects the personal key into the official api.deeplx.org path", () => {
    expect(deepLXEndpoint(undefined, "abc123")).toBe("https://api.deeplx.org/abc123/translate");
    expect(deepLXEndpoint("https://api.deeplx.org/translate", "abc123")).toBe(
      "https://api.deeplx.org/abc123/translate",
    );
    expect(deepLXEndpoint("https://api.deeplx.org/", "abc123")).toBe(
      "https://api.deeplx.org/abc123/translate",
    );
  });

  it("keeps custom self-hosted URLs and already-keyed URLs untouched", () => {
    expect(deepLXEndpoint("http://127.0.0.1:1188/translate", "abc123")).toBe(
      "http://127.0.0.1:1188/translate",
    );
    expect(deepLXEndpoint("https://api.deeplx.org/xyz/translate", "abc123")).toBe(
      "https://api.deeplx.org/xyz/translate",
    );
    expect(deepLXEndpoint("https://api.deeplx.org/xyz", "abc123")).toBe(
      "https://api.deeplx.org/xyz/translate",
    );
    expect(deepLXEndpoint(undefined, undefined)).toBe("https://api.deeplx.org/translate");
  });

  it("dispatches through the keyed endpoint with Bearer auth", async () => {
    const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) =>
      Response.json({ code: 200, data: "Hallo" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await dispatch({
      providerId: "deeplx",
      sourceLang: "en",
      targetLang: "de",
      cues: ["Hello"],
      apiKey: "my-key",
    });
    expect(result).toEqual(["Hallo"]);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://api.deeplx.org/my-key/translate");
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer my-key");
  });

  it("rejects the announcement-URL pseudo-translation instead of exporting it as subtitles", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ code: 200, data: "https://linux.do/t/topic/111737" })),
    );
    await expect(
      dispatch({ providerId: "deeplx", sourceLang: "en", targetLang: "de", cues: ["Hello"] }),
    ).rejects.toThrow("requires a personal key");
  });

  it("flags any URL answer to a non-URL cue as an upstream banner", () => {
    expect(isDeepLXBanner("https://example.com/notice", "Hello")).toBe(true);
    expect(isDeepLXBanner("https://example.com", "https://example.com")).toBe(false);
    expect(isDeepLXBanner("Hallo", "Hello")).toBe(false);
  });

  it("reports auth failures as key-required", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("denied", { status: 401 })),
    );
    await expect(
      dispatch({ providerId: "deeplx", sourceLang: "en", targetLang: "de", cues: ["Hello"] }),
    ).rejects.toThrow("requires a personal key");
  });
});
