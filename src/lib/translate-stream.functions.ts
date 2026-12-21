import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isLocalTranslationProvider } from "@/lib/translation/registry";
import { assertSafeExternalUrl } from "@/lib/url-guard.server";

const ChunkInput = z.object({
  sourceLang: z.string().min(2).max(10),
  targetLang: z.string().min(2).max(10),
  cues: z.array(z.string().max(4000)).min(1).max(20),
  providerId: z.string().min(1).max(40).optional(),
  apiKey: z.string().min(1).max(400).optional(),
  url: z.string().url().max(400).optional(),
  model: z.string().min(1).max(120).optional(),
  region: z.string().min(1).max(40).optional(),
  apiVersion: z.string().min(1).max(40).optional(),
  folderId: z.string().min(1).max(80).optional(),
  temperature: z.number().min(0).max(2).optional(),
  // Studio extras (glossary now travels with the request from local storage)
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
  stylePreset: z
    .enum(["default", "netflix", "anime", "disney", "literal", "natural", "dub"])
    .optional(),
  proPolish: z.boolean().optional(),
});

/** Translate a small batch of cues. No persistence — used for live streaming UI. */
export const translateCuesChunk = createServerFn({ method: "POST" })
  .validator((input: unknown) => ChunkInput.parse(input))
  .handler(async ({ data }) => {
    const providerId = data.providerId || "gtxFreeAPI";

    const { dispatch } = await import("@/lib/translation/dispatcher.server");
    if (data.url) {
      assertSafeExternalUrl(data.url, {
        allowPrivate: isLocalTranslationProvider(data.providerId),
      });
    }

    const fresh = await dispatch({
      providerId,
      sourceLang: data.sourceLang,
      targetLang: data.targetLang,
      cues: data.cues,
      apiKey: data.apiKey,
      url: data.url,
      model: data.model,
      region: data.region,
      apiVersion: data.apiVersion,
      folderId: data.folderId,
      temperature: data.temperature,
      glossary: data.glossary,
      priority: !!data.priority,
      stylePreset: data.stylePreset,
      proPolish: data.proPolish ?? !!data.priority,
    });

    // Pad / trim defensively so the UI never desyncs from the cue stream.
    let translations: string[] = fresh;
    if (translations.length < data.cues.length) {
      translations = [...translations, ...data.cues.slice(translations.length).map((c) => c)];
    } else if (translations.length > data.cues.length) {
      translations = translations.slice(0, data.cues.length);
    }
    return { translations };
  });
