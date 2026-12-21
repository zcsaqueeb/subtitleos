// Book & manga translation server functions.
//
// Everything is bring-your-own-key: plain-text books translate through the
// existing provider dispatcher (all 39 providers), while manga/scanned pages
// are translated by the caller's own vision-capable LLM (OpenAI-compatible,
// Gemini or Claude). No application-owned keys are spent.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isLocalTranslationProvider } from "@/lib/translation/registry";
import { assertSafeExternalUrl, safeFetchExternal } from "@/lib/url-guard.server";

export type MangaBBox = { x: number; y: number; w: number; h: number };

const BookChunkInput = z.object({
  providerId: z.string().min(1).max(40),
  apiKey: z.string().max(400).optional(),
  url: z.string().max(400).optional(),
  model: z.string().max(120).optional(),
  region: z.string().max(40).optional(),
  apiVersion: z.string().max(40).optional(),
  folderId: z.string().max(80).optional(),
  sourceLang: z.string().min(2).max(10),
  targetLang: z.string().min(2).max(10),
  // Paragraphs of one chunk (already split client-side).
  paragraphs: z.array(z.string().max(8000)).min(1).max(40),
});

// Light per-IP protection for free shared relays (in-memory).
async function guardRelay(bucket: string, max: number, windowSeconds: number) {
  const { getClientIp, enforceRateLimits, RateLimitError } =
    await import("@/lib/rate-limit.server");
  const ip = getClientIp();
  try {
    await enforceRateLimits([{ bucket, identifier: ip, max, windowSeconds }]);
  } catch (e) {
    if (e instanceof RateLimitError) throw e;
  }
}

/** Translate one chunk of book paragraphs with any translation provider. */
export const translateBookChunk = createServerFn({ method: "POST" })
  .validator((i: unknown) => BookChunkInput.parse(i))
  .handler(async ({ data }) => {
    await guardRelay("book-translate", 120, 300);
    const { dispatch } = await import("@/lib/translation/dispatcher.server");
    if (data.url) {
      assertSafeExternalUrl(data.url, {
        allowPrivate: isLocalTranslationProvider(data.providerId),
      });
    }
    const base = {
      cues: data.paragraphs,
      sourceLang: data.sourceLang,
      targetLang: data.targetLang,
      apiKey: data.apiKey,
      url: data.url,
      model: data.model,
      region: data.region,
      apiVersion: data.apiVersion,
      folderId: data.folderId,
    };
    let lastError: unknown = null;
    // When the primary is a keyless hosted relay, cascade through the other
    // keyless relays so one flaky free endpoint never stalls a whole book.
    // Personal-key and self-hosted providers fail loudly instead (their keys
    // and endpoints deserve real error messages, not silent fallbacks).
    const KEYLESS_RELAYS = new Set(["gtxFreeAPI", "edgeFreeAPI", "deeplx", "mymemory"]);
    const cascade = !data.apiKey && KEYLESS_RELAYS.has(data.providerId);
    const chain = cascade
      ? [data.providerId, "gtxFreeAPI", "edgeFreeAPI", "mymemory", "deeplx"].filter(
          (id, i, arr) => id && arr.indexOf(id) === i,
        )
      : [data.providerId];
    for (const providerId of chain) {
      try {
        const out = await dispatch({
          ...base,
          providerId,
          // Only the caller's own endpoint/url is forwarded — free fallbacks
          // use their own defaults.
          url: providerId === data.providerId ? data.url : undefined,
          apiKey: providerId === data.providerId ? data.apiKey : undefined,
        });
        return { translations: out.map((t, i) => t ?? data.paragraphs[i] ?? ""), providerId };
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Translation failed");
  });

const MangaPageInput = z.object({
  providerId: z.string().min(1).max(40),
  apiKey: z.string().max(400).optional(),
  url: z.string().max(400).optional(),
  model: z.string().max(120).optional(),
  apiVersion: z.string().max(40).optional(),
  targetLang: z.string().min(2).max(10),
  // Page image as a data URL (jpeg/png/webp), max ~8 MB after base64.
  imageDataUrl: z
    .string()
    .regex(/^data:image\//, "Image must be a data URL")
    .max(11_000_000),
  context: z.string().max(4000).optional(),
});

export type MangaBubble = {
  original: string;
  translation: string;
  bbox?: MangaBBox;
};

function extractJson(content: string): any | null {
  try {
    return JSON.parse(content);
  } catch {
    /* fall through */
  }
  const m = content.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      return JSON.parse(m[0]);
    } catch {
      /* ignore */
    }
  }
  return null;
}

function parseBBox(v: any): MangaBBox | undefined {
  if (!v || typeof v !== "object") return undefined;
  const nums = [v.x, v.y, v.w, v.h].map((n) => Number(n));
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  const [x, y, w, h] = nums;
  if (w <= 0 || h <= 0) return undefined;
  // Clamp to the page; models occasionally overshoot slightly.
  return {
    x: Math.max(0, Math.min(1, x)),
    y: Math.max(0, Math.min(1, y)),
    w: Math.min(1, w),
    h: Math.min(1, h),
  };
}

/**
 * Translate one manga/scanned page image with the caller's vision-capable
 * LLM. Returns speech-bubble style pairs plus a plain-text fallback.
 */
export const translateMangaPage = createServerFn({ method: "POST" })
  .validator((i: unknown) => MangaPageInput.parse(i))
  .handler(async ({ data }) => {
    await guardRelay("book-manga", 60, 300);
    const providerId = data.providerId.toLowerCase();
    const { getProvider } = await import("@/lib/translation/registry");
    const spec = getProvider(providerId);
    if (!spec || !spec.implemented) {
      throw new Error(
        `"${data.providerId}" is not available for image translation. Visual mode needs a ` +
          "vision-capable LLM with your own API key — open Provider settings and pick " +
          "OpenAI, Gemini or Claude, then try again.",
      );
    }
    const llmCapable = spec.category === "llm";
    if (!llmCapable) {
      throw new Error(
        "Manga (image) translation needs a vision-capable LLM with your own API key — e.g. OpenAI (gpt-4o / newer), Gemini or Claude.",
      );
    }

    const MIME = data.imageDataUrl.slice(5, data.imageDataUrl.indexOf(";"));
    const b64 = data.imageDataUrl.slice(data.imageDataUrl.indexOf(",") + 1);
    const system = [
      `You are a professional manga/comic translator. Read the page image and extract every text element in reading order (speech balloons, captions, signs, SFX).`,
      `Translate each element into ${data.targetLang} naturally, preserving tone, character voice, and sound effects.`,
      `Keep the original text in "original" exactly as it appears (native script), and the translation in "translation".`,
      `For every element also estimate its "bbox": the text area as normalized coordinates x, y (top-left corner) and w, h (size), each 0 to 1 relative to the full page. This is used to typeset the translation back onto the page.`,
      `Return STRICT JSON only: {"bubbles":[{"original":"...","translation":"...","bbox":{"x":0.1,"y":0.2,"w":0.3,"h":0.08}}]}. No prose, no markdown fences.`,
      data.context
        ? `Story context so far (for continuity, do not translate): ${data.context}`
        : ``,
    ]
      .filter(Boolean)
      .join("\n");

    let content = "";
    if (providerId === "claude") {
      if (!data.apiKey) throw new Error("Claude requires an API key");
      const resp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": data.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: data.model || "claude-sonnet-5-5",
          max_tokens: 8000,
          system,
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "image",
                  source: {
                    type: "base64",
                    media_type: MIME === "image/png" ? "image/png" : "image/jpeg",
                    data: b64,
                  },
                },
                {
                  type: "text",
                  text: "Translate every text element on this page. Return the STRICT JSON described.",
                },
              ],
            },
          ],
        }),
      });
      if (!resp.ok) throw new Error(`Claude: ${resp.status} ${(await resp.text()).slice(0, 200)}`);
      const j = (await resp.json()) as { content?: Array<{ text?: string }> };
      content = j.content?.map((c) => c.text ?? "").join("") ?? "";
    } else if (providerId === "gemini") {
      if (!data.apiKey) throw new Error("Gemini requires an API key");
      const model = data.model || "gemini-2.0-flash";
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(data.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [
              {
                role: "user",
                parts: [
                  { inline_data: { mime_type: MIME || "image/jpeg", data: b64 } },
                  {
                    text: "Translate every text element on this page. Return the STRICT JSON described.",
                  },
                ],
              },
            ],
            generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
          }),
        },
      );
      if (!resp.ok) throw new Error(`Gemini: ${resp.status} ${(await resp.text()).slice(0, 200)}`);
      const j = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      content = j.candidates?.[0]?.content?.parts?.map((x) => x.text ?? "").join("") ?? "";
    } else {
      // OpenAI-compatible (OpenAI, OpenRouter, Groq vision models, custom…).
      const endpoint =
        data.url?.trim() ||
        (spec.kind === "openai-compat"
          ? spec.endpoint
          : "https://api.openai.com/v1/chat/completions");
      const allowPrivate = isLocalTranslationProvider(data.providerId);
      assertSafeExternalUrl(endpoint, { allowPrivate });
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (spec.kind === "openai-compat" && spec.extraHeaders)
        Object.assign(headers, spec.extraHeaders);
      if (data.apiKey) headers.Authorization = `Bearer ${data.apiKey}`;
      const model =
        data.model || (spec.kind === "openai-compat" ? spec.defaultModel : "") || "gpt-4o-mini";
      const resp = await safeFetchExternal(
        endpoint,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: system },
              {
                role: "user",
                content: [
                  {
                    type: "text",
                    text: "Translate every text element on this page. Return the STRICT JSON described.",
                  },
                  { type: "image_url", image_url: { url: data.imageDataUrl } },
                ],
              },
            ],
            temperature: 0.2,
          }),
        },
        { allowPrivate },
      );
      if (!resp.ok)
        throw new Error(`${spec.label}: ${resp.status} ${(await resp.text()).slice(0, 200)}`);
      const j = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
      content = j.choices?.[0]?.message?.content ?? "";
    }

    const parsed = extractJson(content);
    const rawBubbles = Array.isArray(parsed?.bubbles) ? parsed.bubbles : [];
    const bubbles: MangaBubble[] = rawBubbles
      .map((b: any) => ({
        original: String(b?.original ?? "").trim(),
        translation: String(b?.translation ?? "").trim(),
        bbox: parseBBox(b?.bbox),
      }))
      .filter((b: MangaBubble) => b.translation);
    const plainText =
      typeof parsed?.text === "string" && parsed.text.trim()
        ? parsed.text.trim()
        : bubbles.map((b) => b.translation).join("\n");
    return { bubbles, text: plainText };
  });
