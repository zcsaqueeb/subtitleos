import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { langCode } from "@/lib/lang-code";
import { isLocalTranslationProvider } from "@/lib/translation/registry";
import { assertSafeExternalUrl } from "@/lib/url-guard.server";

const TranslateInput = z.object({
  fileName: z.string().min(1).max(200),
  sourceLang: langCode(),
  targetLang: langCode(),
  content: z.string().min(1).max(200_000),
  // Optional provider overrides (UI passes these from the Provider settings panel)
  providerId: z.string().min(1).max(40).optional(),
  apiKey: z.string().min(1).max(400).optional(),
  url: z.string().url().max(400).optional(),
  model: z.string().min(1).max(120).optional(),
  region: z.string().min(1).max(40).optional(),
  apiVersion: z.string().min(1).max(40).optional(),
  folderId: z.string().min(1).max(80).optional(),
  temperature: z.number().min(0).max(2).optional(),
  batch: z.boolean().optional(),
  // Studio extras
  glossary: z
    .array(
      z.object({
        term: z.string().min(1).max(200),
        translation: z.string().min(1).max(400),
        caseSensitive: z.boolean().optional(),
      }),
    )
    .max(500)
    .optional(),
  priority: z.boolean().optional(),
  // Style preset for the model prompt.
  stylePreset: z
    .enum(["default", "netflix", "anime", "disney", "literal", "natural", "dub"])
    .optional(),
});

/** Split an SRT/VTT into cue blocks and extract translatable text per block. */
function splitSrt(text: string) {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  const blocks = normalized.split(/\n{2,}/);
  return blocks.map((block) => {
    const lines = block.split("\n");
    let textStart = 0;
    for (let i = 0; i < lines.length; i++) {
      if (/-->/.test(lines[i])) {
        textStart = i + 1;
        break;
      }
    }
    return {
      header: lines.slice(0, textStart).join("\n"),
      text: lines.slice(textStart).join("\n"),
    };
  });
}

function joinSrt(blocks: { header: string; text: string }[]) {
  return blocks.map((b) => (b.header ? `${b.header}\n${b.text}` : b.text)).join("\n\n");
}

// Light per-IP protection for the shared free relays (in-memory, no database).
async function guardRelay() {
  try {
    const { getClientIp, enforceRateLimits } = await import("@/lib/rate-limit.server");
    const ip = getClientIp();
    await enforceRateLimits([
      { bucket: "translate:ip", identifier: ip, max: 120, windowSeconds: 60 },
      { bucket: "translate:ip:hour", identifier: ip, max: 1200, windowSeconds: 3600 },
    ]);
  } catch (e) {
    // Rate limiting must never hard-fail a translation on its own.
    const { RateLimitError } = await import("@/lib/rate-limit.server");
    if (e instanceof RateLimitError) throw e;
  }
}

export const translateSubtitles = createServerFn({ method: "POST" })
  .validator((input: unknown) => TranslateInput.parse(input))
  .handler(async ({ data }) => {
    const started = Date.now();
    const providerId = data.providerId || "gtxFreeAPI";
    await guardRelay();

    const blocks = splitSrt(data.content);
    const { dispatch } = await import("@/lib/translation/dispatcher.server");
    if (data.url) {
      // Local providers (LM Studio, Ollama, self-hosted LibreTranslate…) are
      // allowed to reach loopback/LAN; everything else stays public-only.
      assertSafeExternalUrl(data.url, {
        allowPrivate: isLocalTranslationProvider(data.providerId),
      });
    }
    const translations = await dispatch({
      providerId,
      sourceLang: data.sourceLang,
      targetLang: data.targetLang,
      cues: blocks.map((block) => block.text),
      apiKey: data.apiKey,
      url: data.url,
      model: data.model,
      region: data.region,
      apiVersion: data.apiVersion,
      folderId: data.folderId,
      temperature: data.temperature,
      glossary: data.glossary,
      stylePreset: data.stylePreset,
      priority: !!data.priority,
      proPolish: !!data.priority,
    });
    return {
      id: `local-${started}`,
      translatedText: joinSrt(
        blocks.map((block, index) => ({
          header: block.header,
          text: translations[index] ?? block.text,
        })),
      ),
      providerId,
    };
  });

const PolishInput = z.object({
  srt: z.string().min(1).max(400_000),
  targetLang: langCode(),
  // Honour the user's chosen translation provider for the cleanup pass.
  providerId: z.string().max(40).optional(),
  apiKey: z.string().max(400).optional(),
  url: z.string().max(500).optional(),
  model: z.string().max(120).optional(),
  apiVersion: z.string().max(40).optional(),
  /** Mixed-language audio: keep each cue in its own original language. */
  multiLang: z.boolean().optional(),
});

/**
 * Proofread / polish an already-translated SRT.
 * Fixes ONLY: bad translations, literal MT phrases, grammar, awkward wording,
 * spelling, punctuation, name/term/pronoun/honorific consistency, line length.
 * Preserves: meaning, numbering, timestamps, formatting.
 */
export const polishSrt = createServerFn({ method: "POST" })
  .validator((input: unknown) => PolishInput.parse(input))
  .handler(async ({ data }) => {
    const { chatJsonArray } = await import("./translation/dispatcher.server");
    if (data.url) {
      assertSafeExternalUrl(data.url, {
        allowPrivate: isLocalTranslationProvider(data.providerId),
      });
    }

    const blocks = splitSrt(data.srt);
    const cues = blocks.map((b) => b.text);

    // Chunk to keep within model limits — same strategy as translation dispatcher.
    const CHUNK_COUNT = 25;
    const CHUNK_CHARS = 6000;
    const chunks: string[][] = [];
    let cur: string[] = [];
    let curChars = 0;
    for (const c of cues) {
      if (cur.length >= CHUNK_COUNT || curChars + c.length > CHUNK_CHARS) {
        if (cur.length) chunks.push(cur);
        cur = [];
        curChars = 0;
      }
      cur.push(c);
      curChars += c.length;
    }
    if (cur.length) chunks.push(cur);

    const multi = data.multiLang === true;
    const system = [
      multi
        ? `You are a professional subtitle editor working on MIXED-LANGUAGE audio.`
        : `You are a professional subtitle editor and localizer working in ${data.targetLang}.`,
      multi
        ? `Each cue may be in a DIFFERENT language. Keep every cue in its ORIGINAL spoken language and native script — never translate a cue into another language, never romanize, never unify languages.`
        : `Translate/refine each cue naturally while PRESERVING the original meaning, tone, emotion, register, and context.`,
      `Fix ONLY these issues in each cue:`,
      `- Incorrect or misheard transcription / mistranslated lines`,
      multi
        ? `- Literal or garbled phrasing → idiomatic phrasing in that cue's own language`
        : `- Literal / machine-translated phrasing → idiomatic ${data.targetLang}`,
      `- Grammar, spelling, and punctuation errors`,
      `- Unnatural or awkward wording`,
      `- Inconsistent names, terminology, pronouns, and honorifics across cues`,
      `- Capitalization and subtitle readability (max ~42 chars/line, max 2 lines)`,
      ``,
      `STRICT RULES:`,
      `- Do NOT summarize, add, remove, merge, split, or censor dialogue (keep profanity/slang/sensitive content intact).`,
      `- Do NOT change meaning, intent, or speaker voice.`,
      `- Preserve subtitle order and count EXACTLY — one output cue per input cue, same index.`,
      `- Preserve formatting markers (<i>, <b>, line breaks, music notes ♪, ellipses…) as-is.`,
      `- You do NOT receive numbering or timestamps; never invent or output them.`,
      `Return JSON: {"cues": string[]} with EXACTLY the same number of items as the input, in the same order. Each item is the corrected cue text only.`,
    ].join("\n");

    const cfg = {
      providerId: data.providerId,
      apiKey: data.apiKey,
      url: data.url,
      model: data.model,
      apiVersion: data.apiVersion,
    };

    const out: string[] = [];
    for (const slice of chunks) {
      let arr: string[] = [];
      try {
        arr = await chatJsonArray(cfg, system, JSON.stringify({ cues: slice }), "cues");
      } catch (err) {
        // Never lose the transcript because one chunk failed — keep originals.
        if (!out.length && chunks.length === 1) throw err;
        arr = [];
      }
      // Defensive: pad/trim to match input length so SRT alignment is preserved.
      for (let i = 0; i < slice.length; i++) {
        const v = arr[i];
        out.push(typeof v === "string" && v.trim() ? v : slice[i]);
      }
    }

    if (out.length !== blocks.length) {
      // Should be impossible due to padding, but guard anyway.
      while (out.length < blocks.length) out.push(blocks[out.length].text);
    }

    const polished = joinSrt(blocks.map((b, i) => ({ header: b.header, text: out[i] })));
    return { polishedSrt: polished, cueCount: blocks.length };
  });

const RetranslateInput = z.object({
  srt: z.string().min(1).max(400_000),
  indexes: z.array(z.number().int().nonnegative()).min(1).max(500),
  sourceLang: langCode(),
  targetLang: langCode(),
  providerId: z.string().min(1).max(40).optional(),
  apiKey: z.string().min(1).max(400).optional(),
  url: z.string().url().max(400).optional(),
  model: z.string().min(1).max(120).optional(),
  region: z.string().min(1).max(40).optional(),
  apiVersion: z.string().min(1).max(40).optional(),
  folderId: z.string().min(1).max(80).optional(),
  temperature: z.number().min(0).max(2).optional(),
  stylePreset: z
    .enum(["default", "netflix", "anime", "disney", "literal", "natural", "dub"])
    .optional(),
  glossary: z
    .array(
      z.object({
        term: z.string().min(1).max(200),
        translation: z.string().min(1).max(400),
        caseSensitive: z.boolean().optional(),
      }),
    )
    .max(500)
    .optional(),
  priority: z.boolean().optional(),
});

/**
 * Re-translate only the selected cue indexes in an existing SRT and splice
 * the new lines back into the original document. Timestamps preserved.
 */
export const retranslateCues = createServerFn({ method: "POST" })
  .validator((input: unknown) => RetranslateInput.parse(input))
  .handler(async ({ data }) => {
    await guardRelay();
    const blocks = splitSrt(data.srt);
    const cues = blocks.map((b) => b.text);
    const picks = Array.from(new Set(data.indexes.filter((i) => i >= 0 && i < cues.length))).sort(
      (a, b) => a - b,
    );
    if (!picks.length) return { srt: data.srt, count: 0 };
    const selected = picks.map((i) => cues[i]);

    if (data.url) {
      assertSafeExternalUrl(data.url, {
        allowPrivate: isLocalTranslationProvider(data.providerId),
      });
    }

    // Scene context = up to 3 cues before the first pick and after the last pick.
    const CTX = 3;
    const firstIdx = picks[0];
    const lastIdx = picks[picks.length - 1];
    const contextBefore = cues.slice(Math.max(0, firstIdx - CTX), firstIdx);
    const contextAfter = cues.slice(lastIdx + 1, lastIdx + 1 + CTX);

    const { dispatch } = await import("@/lib/translation/dispatcher.server");
    const out = await dispatch({
      providerId: data.providerId || "gtxFreeAPI",
      sourceLang: data.sourceLang,
      targetLang: data.targetLang,
      cues: selected,
      apiKey: data.apiKey,
      url: data.url,
      model: data.model,
      region: data.region,
      apiVersion: data.apiVersion,
      folderId: data.folderId,
      temperature: data.temperature,
      stylePreset: data.stylePreset,
      glossary: data.glossary,
      priority: !!data.priority,
      proPolish: !!data.priority,
      contextBefore,
      contextAfter,
    });

    const next = blocks.slice();
    for (let k = 0; k < picks.length; k++) {
      const idx = picks[k];
      next[idx] = { header: blocks[idx].header, text: out[k] ?? blocks[idx].text };
    }
    return { srt: joinSrt(next), count: picks.length };
  });
