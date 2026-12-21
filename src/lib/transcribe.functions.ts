import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { dispatchTranscription } from "@/lib/transcription/dispatcher.server";
import { isLocalTranscriptionProvider } from "@/lib/transcription/registry";
import { assertSafeExternalUrl } from "@/lib/url-guard.server";

const TranscribeInput = z.object({
  fileName: z.string().min(1).max(200),
  mime: z.string().min(1).max(120),
  base64: z.string().min(16).max(35_000_000),
  durationSec: z
    .number()
    .positive()
    .max(60 * 60 * 12)
    .optional(),
  language: z.string().min(2).max(10).optional(),
  providerId: z.string().min(1).max(40).optional(),
  apiKey: z.string().min(1).max(400).optional(),
  url: z.string().url().max(400).optional(),
  model: z.string().min(1).max(120).optional(),
  // Stable per-file id so chunked uploads can be correlated client-side.
  fileId: z.string().min(4).max(80).optional(),
  chunkIndex: z.number().int().min(0).max(10000).optional(),
});

// Light per-IP protection for shared/free transcription relays (in-memory).
async function guardRelay() {
  const { getClientIp, enforceRateLimits, RateLimitError } =
    await import("@/lib/rate-limit.server");
  const ip = getClientIp();
  try {
    await enforceRateLimits([
      { bucket: "transcribe:ip", identifier: ip, max: 90, windowSeconds: 60 },
      { bucket: "transcribe:ip:hour", identifier: ip, max: 600, windowSeconds: 3600 },
    ]);
  } catch (e) {
    if (e instanceof RateLimitError) throw e;
  }
}

export const transcribeAudio = createServerFn({ method: "POST" })
  .validator((data: unknown) => TranscribeInput.parse(data))
  .handler(async ({ data }) => {
    await guardRelay();

    const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
    if (bytes.byteLength > 25 * 1024 * 1024) {
      throw new Error("Chunk too large (max ~25 MiB). Use client-side chunking for big files.");
    }

    if (data.url) {
      // Self-hosted Whisper / LocalAI endpoints are intentionally reachable.
      assertSafeExternalUrl(data.url, {
        allowPrivate: isLocalTranscriptionProvider(data.providerId),
      });
    }
    const providerId = data.providerId || "openai";
    const res = await dispatchTranscription({
      providerId,
      apiKey: data.apiKey,
      url: data.url,
      model: data.model,
      language: data.language,
      fileName: data.fileName,
      mime: data.mime,
      bytes,
      durationSec: data.durationSec ?? Math.max(1, bytes.byteLength / (16000 * 2)),
    });

    return { srt: res.srt, text: res.text, language: data.language };
  });
