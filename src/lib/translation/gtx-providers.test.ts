import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EDGE_RETIRED_MESSAGE,
  parseGtxDictResponse,
  parseTranslatePaResponse,
} from "./dispatcher.server";
import { dispatch } from "./dispatcher.server";

afterEach(() => vi.unstubAllGlobals());

describe("GTX translate-pa response parsing", () => {
  it("joins segment-array rows and decodes entities + <brk> markers", () => {
    const rows = parseTranslatePaResponse(
      [[["Hola &amp; ", "adiós"], "<brk>mundo", "Saludos"], "en"], // 3 cues
      3,
    );
    expect(rows).toEqual(["Hola & adiós", "\nmundo", "Saludos"]);
  });

  it("rejects a mismatched row count instead of misaligning cues", () => {
    expect(() => parseTranslatePaResponse([[["one"], ["two"]], "en"], 3)).toThrow(
      /1|2 rows for 3 cues/,
    );
  });

  it("rejects responses whose first element is not a row array", () => {
    expect(() => parseTranslatePaResponse(["unexpected"], 1)).toThrow(/unexpected response shape/);
  });
});

describe("GTX Chrome-dictionary response parsing", () => {
  it("reads plain-string rows (explicit source language)", () => {
    expect(parseGtxDictResponse(["Hola", "Mundo"], 2)).toEqual(["Hola", "Mundo"]);
  });

  it("reads [text, detectedLang] pairs (auto source detection)", () => {
    expect(
      parseGtxDictResponse(
        [
          ["Hola", "en"],
          ["Mundo", "en"],
        ],
        2,
      ),
    ).toEqual(["Hola", "Mundo"]);
  });

  it("rejects a mismatched row count", () => {
    expect(() => parseGtxDictResponse(["only"], 2)).toThrow(/1 rows for 2 cues/);
  });
});

describe("GTX provider endpoint fallback", () => {
  function stubFetch(handler: (url: string) => Response) {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown, _init?: unknown) => {
        const url = String(input);
        calls.push(url);
        return handler(url);
      }),
    );
    return calls;
  }

  it("falls back to the Chrome dictionary endpoint when translate-pa denies access", async () => {
    const calls = stubFetch((url) => {
      if (url.includes("translate-pa.googleapis.com"))
        return new Response("denied", { status: 403 });
      if (url.includes("clients5.google.com"))
        return Response.json([
          ["Hola", "en"],
          ["Mundo", "en"],
          ["Hola", "en"],
        ]);
      return new Response("unexpected", { status: 500 });
    });

    const result = await dispatch({
      providerId: "gtxFreeAPI",
      sourceLang: "auto",
      targetLang: "es",
      cues: ["Hello", "World", "Hi"],
    });

    expect(result).toEqual(["Hola", "Mundo", "Hola"]);
    expect(calls[0]).toContain("translate-pa.googleapis.com");
    expect(calls[1]).toContain("clients5.google.com");
    expect(calls[1]).toContain("client=dict-chrome-ex");
    // 3 non-empty cues must be sent as 3 q params.
    expect(calls[1].match(/q=/g)?.length).toBe(3);
  });

  it("falls back to legacy gtx when translate-pa and the dict endpoint both fail", async () => {
    stubFetch((url) => {
      if (url.includes("translate-pa.googleapis.com"))
        return new Response("denied", { status: 403 });
      if (url.includes("clients5.google.com")) return new Response("rate limited", { status: 429 });
      return Response.json([[["Hola", "Hello", null, null]], null, "en", [], []]);
    });

    const result = await dispatch({
      providerId: "gtxFreeAPI",
      sourceLang: "auto",
      targetLang: "es",
      cues: ["Hello"],
    });
    expect(result).toEqual(["Hola"]);
  });

  it("aggregates every engine failure into one actionable error", async () => {
    stubFetch(() => new Response("nope", { status: 403 }));
    await expect(
      dispatch({
        providerId: "gtxFreeAPI",
        sourceLang: "en",
        targetLang: "es",
        cues: ["Hello"],
      }),
    ).rejects.toThrow(/GTX API \(Free\).*translate-pa.*Chrome dictionary.*legacy gtx/s);
  });

  it("keeps empty cues in place without sending them to Google", async () => {
    const calls = stubFetch((url) => {
      if (url.includes("translate-pa.googleapis.com"))
        return new Response("denied", { status: 403 });
      return Response.json([["Hola", "en"]]);
    });

    const result = await dispatch({
      providerId: "gtxFreeAPI",
      sourceLang: "auto",
      targetLang: "es",
      cues: ["", "Hello", ""],
    });

    expect(result).toEqual(["", "Hola", ""]);
    // Only the one non-empty cue was requested.
    expect(calls[1].match(/q=/g)?.length).toBe(1);
  });
});

describe("Edge free provider after Microsoft retired the auth endpoint", () => {
  it("explains the shutdown instead of surfacing a raw 404", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );
    await expect(
      dispatch({
        providerId: "edgeFreeAPI",
        sourceLang: "en",
        targetLang: "es",
        cues: ["Hello"],
      }),
    ).rejects.toThrow(EDGE_RETIRED_MESSAGE);
  });

  it("skips the dead auth endpoint entirely when an Azure key is provided", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        calls.push(String(input));
        return Response.json([{ translations: [{ text: "Hola" }] }]);
      }),
    );
    const result = await dispatch({
      providerId: "edgeFreeAPI",
      sourceLang: "en",
      targetLang: "es",
      cues: ["Hello"],
      apiKey: "test-key",
    });
    expect(result).toEqual(["Hola"]);
    expect(calls.every((url) => !url.includes("edge.microsoft.com"))).toBe(true);
  });
});
