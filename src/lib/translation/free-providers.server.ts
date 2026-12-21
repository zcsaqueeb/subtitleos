import type { DispatchParams } from "./dispatcher.server";
import { detectLanguage } from "./languages";
import { isLocalTranslationProvider } from "./registry";
import { assertSafeExternalUrl, safeFetchExternal } from "../url-guard.server";

/** MyMemory limits each query to 500 UTF-8 bytes, not 500 characters. */
export function splitMyMemoryText(text: string): string[] {
  const encoder = new TextEncoder();
  const chunks: string[] = [];
  let chunk = "";
  let bytes = 0;
  for (const character of text) {
    const size = encoder.encode(character).length;
    if (bytes + size > 500) {
      chunks.push(chunk);
      chunk = "";
      bytes = 0;
    }
    chunk += character;
    bytes += size;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

function languageCode(language: string): string {
  if (language === "zh-hant") return "zh-TW";
  return language;
}

/**
 * Build the DeepLX request endpoint.
 *
 * The free public endpoint was locked down (https://linux.do/t/topic/111737):
 * `https://api.deeplx.org/translate` now answers 200 with the announcement URL
 * instead of a translation, or 401/403. The official keyed form is
 * `https://api.deeplx.org/<api-key>/translate` with a key from
 * https://connect.linux.do ("DeepLX Api Key").
 *
 * Rules:
 * - No URL configured, or the official host without a key segment: inject the
 *   key when one is provided (`https://api.deeplx.org/<key>/translate`).
 * - URL already contains a key segment (`/<key>`): just ensure `/translate` is appended.
 * - Any other URL: used as-is (self-hosted DeepLX, or a full keyed URL the user pasted).
 */
export function deepLXEndpoint(url: string | undefined, apiKey: string | undefined): string {
  const base = (url ?? "").trim() || "https://api.deeplx.org/translate";
  const key = apiKey?.trim();
  if (!key) return base;
  const encoded = encodeURIComponent(key);
  if (/^https:\/\/api\.deeplx\.org\/?$/i.test(base)) {
    return `https://api.deeplx.org/${encoded}/translate`;
  }
  if (/^https:\/\/api\.deeplx\.org\/translate\/?$/i.test(base)) {
    return `https://api.deeplx.org/${encoded}/translate`;
  }
  if (/^https:\/\/api\.deeplx\.org\/[^/]+$/i.test(base)) {
    return `${base}/translate`;
  }
  return base;
}

/**
 * Detect the dead public endpoint's fake success: HTTP 200 whose "translation"
 * is the announcement URL (or any URL when the source text was not a URL).
 */
export function isDeepLXBanner(data: string, sourceText: string): boolean {
  const out = data.trim();
  if (/linux\.do\/t\/topic/i.test(out)) return true;
  if (!/^https?:\/\/\S+$/.test(out)) return false;
  // A URL output is only legitimate when it mirrors a URL input.
  return sourceText.trim() !== out;
}

export async function callMyMemory(p: DispatchParams): Promise<string[]> {
  const out: string[] = [];
  const source = languageCode(
    p.sourceLang === "auto" || p.sourceLang === "multi"
      ? detectLanguage(p.cues.join("\n"))
      : p.sourceLang,
  );
  for (const cue of p.cues) {
    if (!cue.trim()) {
      out.push(cue);
      continue;
    }
    const translated: string[] = [];
    for (const text of splitMyMemoryText(cue)) {
      const url = new URL("https://api.mymemory.translated.net/get");
      url.searchParams.set("q", text);
      url.searchParams.set("langpair", `${source}|${languageCode(p.targetLang)}`);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`MyMemory: ${response.status}`);
      const result = (await response.json()) as {
        responseStatus?: number | string;
        responseDetails?: string;
        quotaFinished?: boolean;
        responseData?: { translatedText?: string };
      };
      if (result.quotaFinished || Number(result.responseStatus) === 429) {
        throw new Error("MyMemory: 429 — free daily translation allowance reached.");
      }
      if (
        Number(result.responseStatus) !== 200 ||
        typeof result.responseData?.translatedText !== "string" ||
        !result.responseData.translatedText.trim()
      ) {
        throw new Error(
          `MyMemory: translation unavailable (${result.responseStatus ?? "invalid response"}). Check the source and target languages.`,
        );
      }
      translated.push(result.responseData.translatedText);
    }
    out.push(translated.join(""));
  }
  return out;
}

export async function callLibreTranslate(p: DispatchParams): Promise<string[]> {
  const endpoint = p.url?.trim();
  if (!endpoint)
    throw new Error(
      "LibreTranslate needs your self-hosted or community /translate endpoint URL. The official hosted service requires a key.",
    );
  assertSafeExternalUrl(endpoint, { allowPrivate: isLocalTranslationProvider(p.providerId) });
  const out: string[] = [];
  for (const text of p.cues) {
    if (!text.trim()) {
      out.push(text);
      continue;
    }
    const response = await safeFetchExternal(
      endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          q: text,
          source: p.sourceLang === "multi" ? "auto" : languageCode(p.sourceLang),
          target: languageCode(p.targetLang),
          format: "text",
          ...(p.apiKey ? { api_key: p.apiKey } : {}),
        }),
      },
      { allowPrivate: isLocalTranslationProvider(p.providerId) },
    );
    if (!response.ok)
      throw new Error(
        `LibreTranslate: ${response.status} — check endpoint access, installed languages and service limits.`,
      );
    const result = (await response.json()) as { translatedText?: string; error?: string };
    if (
      result.error ||
      typeof result.translatedText !== "string" ||
      !result.translatedText.trim()
    ) {
      throw new Error(
        "LibreTranslate returned no translation. Check the installed language pair and endpoint settings.",
      );
    }
    out.push(result.translatedText);
  }
  return out;
}
