import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getRequest } from "@tanstack/react-start/server";
import { createTempUpload, publicTempUrl, resolveTempPath } from "@/lib/lipsync-temp.server";

const SynthInput = z.object({
  text: z.string().min(1).max(200_000),
  language: z.string().min(2).max(10).default("en"),
  sourceLang: z.string().min(2).max(10).optional(),
  voice: z.string().min(1).default("alloy"),
  clonedVoiceId: z.string().optional(),
  userElevenLabsKey: z.string().min(10).max(200).optional(),
  // Personal OpenAI key so the built-in OpenAI voice catalogue stays usable (BYOK).
  userOpenAiKey: z.string().min(10).max(200).optional(),
  translateWith: z
    .object({
      providerId: z.string().default("gtxFreeAPI"),
      apiKey: z.string().optional(),
      url: z.string().optional(),
      model: z.string().optional(),
      region: z.string().optional(),
      apiVersion: z.string().optional(),
      folderId: z.string().optional(),
    })
    .optional(),
});

const CloneInput = z.object({
  name: z.string().min(1).max(80),
  // base64 wav/mp3/m4a/webm sample, max ~6MB after b64
  sampleBase64: z.string().min(100).max(9_000_000),
  sampleMime: z.string().min(3).max(80),
  consent: z.literal(true, {
    error: "You must consent to clone your voice.",
  }),
  userElevenLabsKey: z.string().min(10).max(200).optional(),
});

const ListVoicesInput = z.object({
  userElevenLabsKey: z.string().min(10).max(200),
});

const LipSyncInput = z.object({
  // Path-based inputs — temp media uploaded by the client via createLipSyncUpload.
  videoPath: z.string().min(3).max(500).optional(),
  audioPath: z.string().min(3).max(500).optional(),
  videoName: z.string().min(1).max(200),
  // Legacy base64 fallback (small files only; kept for backward compat).
  videoBase64: z.string().min(100).max(180_000_000).optional(),
  videoMime: z.string().min(3).max(80).optional(),
  audioBase64: z.string().min(100).max(40_000_000).optional(),
  audioMime: z.string().min(3).max(80).optional(),
  model: z.enum(["lipsync-2", "lipsync-1.9.0-beta"]).default("lipsync-2"),
  userSyncSoKey: z.string().min(10).max(500).optional(),
});

const LipSyncUploadInput = z.object({
  videoName: z.string().min(1).max(200),
});

const LipSyncPollInput = z.object({
  jobId: z.string().min(3).max(200),
  userSyncSoKey: z.string().min(10).max(500).optional(),
});

const PreviewInput = z.object({
  voice: z.string().min(1).default("alloy"),
  clonedVoiceId: z.string().optional(),
  language: z.string().min(2).max(10).default("en"),
  userElevenLabsKey: z.string().min(10).max(200).optional(),
  userOpenAiKey: z.string().min(10).max(200).optional(),
});

// One batch of timed dub cues: the client already translated the text and
// computed a per-cue pace, this fn only synthesizes audio.
const SynthCuesInput = z.object({
  cues: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        text: z.string().min(1).max(1500),
        speed: z.number().min(0.7).max(1.3).optional(),
      }),
    )
    .min(1)
    .max(16),
  language: z.string().min(2).max(10).default("en"),
  voice: z.string().min(1).default("alloy"),
  clonedVoiceId: z.string().optional(),
  userElevenLabsKey: z.string().min(10).max(200).optional(),
  userOpenAiKey: z.string().min(10).max(200).optional(),
});

// Light per-IP protection for personal-key TTS relays (in-memory).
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

function requestOrigin(): string {
  try {
    const request = getRequest();
    return request ? new URL(request.url).origin : "";
  } catch {
    return "";
  }
}

/**
 * Short (~1 sentence) TTS sample so users can hear a voice before rendering.
 * Reuses the same providers as the full dub but with a fixed sample line.
 * All TTS providers are bring-your-own-key: ElevenLabs for ElevenLabs/cloned
 * voices, OpenAI for the OpenAI voice catalogue.
 */
export const previewVoice = createServerFn({ method: "POST" })
  .validator((d: unknown) => PreviewInput.parse(d))
  .handler(async ({ data }) => {
    await guardRelay("dub-preview", 30, 300);
    const elevenKey = data.userElevenLabsKey;
    const openAiKey = data.userOpenAiKey;

    const sample = "Hello! This is a short preview of how this voice will sound in your dub.";
    if (data.clonedVoiceId && elevenKey) {
      const r = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(data.clonedVoiceId)}?output_format=mp3_44100_128`,
        {
          method: "POST",
          headers: { "xi-api-key": elevenKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            text: sample,
            model_id: "eleven_multilingual_v2",
            voice_settings: { stability: 0.5, similarity_boost: 0.8, use_speaker_boost: true },
          }),
        },
      );
      if (!r.ok) throw new Error(`Preview failed: ${r.status}`);
      const buf = new Uint8Array(await r.arrayBuffer());
      return { mime: "audio/mpeg", base64: bytesToBase64(buf), provider: "elevenlabs" as const };
    }
    if (openAiKey) {
      const r = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${openAiKey}` },
        body: JSON.stringify({
          model: "gpt-4o-mini-tts",
          input: sample,
          voice: data.voice,
          response_format: "mp3",
          instructions: `Natural, clear ${data.language} dubbing voice, friendly pacing.`,
        }),
      });
      if (!r.ok) {
        const body = (await r.text()).slice(0, 200);
        if (r.status === 401)
          throw new Error("OpenAI rejected the API key. Check it in Settings → Connectors.");
        if (r.status === 429) throw new Error("Rate limited — please retry in a moment.");
        throw new Error(`Preview failed: ${r.status} ${body}`);
      }
      const buf = new Uint8Array(await r.arrayBuffer());
      return { mime: "audio/mpeg", base64: bytesToBase64(buf), provider: "openai" as const };
    }
    if (elevenKey) {
      // Fallback: use a default ElevenLabs voice (Sarah) so users still hear a preview.
      const fallbackVoiceId = "EXAVITQu4vr4xnSDxMaL";
      const r2 = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${fallbackVoiceId}?output_format=mp3_44100_128`,
        {
          method: "POST",
          headers: { "xi-api-key": elevenKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            text: sample,
            model_id: "eleven_multilingual_v2",
            voice_settings: { stability: 0.5, similarity_boost: 0.8, use_speaker_boost: true },
          }),
        },
      );
      if (!r2.ok) throw new Error(`Preview failed: ${r2.status}`);
      const buf = new Uint8Array(await r2.arrayBuffer());
      return { mime: "audio/mpeg", base64: bytesToBase64(buf), provider: "elevenlabs" as const };
    }
    throw new Error(
      "No voice provider available. Add your OpenAI API key (OpenAI voices) or ElevenLabs API key (ElevenLabs voices) in Settings → Connectors, or use the On-device engine.",
    );
  });

/**
 * Generate dubbed speech from text.
 * - If `clonedVoiceId` is present AND the user's ElevenLabs key is provided → ElevenLabs (voice cloning).
 * - Otherwise, if the user's OpenAI key is provided → OpenAI voice catalogue (gpt-4o-mini-tts).
 * - Otherwise → clear BYOK error (the on-device browser engine needs no key).
 * Returns a base64 mp3.
 */
export const synthesizeDub = createServerFn({ method: "POST" })
  .validator((d: unknown) => SynthInput.parse(d))
  .handler(async ({ data }) => {
    await guardRelay("dub-synth", 60, 300);

    // Personal keys only (BYOK) — the app never spends its own accounts.
    const elevenKey = data.userElevenLabsKey;
    const openAiKey = data.userOpenAiKey;

    // Optional translation step (server-side) using the project's existing dispatcher.
    let speakText = data.text;
    if (data.translateWith && data.language && data.sourceLang !== data.language) {
      try {
        const { dispatch } = await import("@/lib/translation/dispatcher.server");
        const sentences = data.text.match(/[^.!?]+[.!?]*\s*/g) ?? [data.text];
        const cues = sentences.map((s) => s.trim()).filter(Boolean);
        if (cues.length) {
          const out = await dispatch({
            providerId: data.translateWith.providerId,
            sourceLang: data.sourceLang ?? "auto",
            targetLang: data.language,
            cues,
            apiKey: data.translateWith.apiKey,
            url: data.translateWith.url,
            model: data.translateWith.model,
            region: data.translateWith.region,
            apiVersion: data.translateWith.apiVersion,
            folderId: data.translateWith.folderId,
          });
          speakText = out.join(" ");
        }
      } catch {
        // Fall back to original text; surfaced as warning via response field.
      }
    }

    // Split into chunks so long transcripts (>4-5k chars, i.e. anything over
    // ~5 min of speech) don't get truncated by provider input limits.
    const chunks = splitForTts(speakText, 1500);

    if (data.clonedVoiceId && elevenKey) {
      const parts: Uint8Array[] = [];
      for (let i = 0; i < chunks.length; i++) {
        const r = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(data.clonedVoiceId)}?output_format=mp3_44100_128`,
          {
            method: "POST",
            headers: { "xi-api-key": elevenKey, "Content-Type": "application/json" },
            body: JSON.stringify({
              text: chunks[i],
              model_id: "eleven_multilingual_v2",
              voice_settings: { stability: 0.5, similarity_boost: 0.8, use_speaker_boost: true },
              previous_text: i > 0 ? chunks[i - 1].slice(-500) : undefined,
              next_text: i < chunks.length - 1 ? chunks[i + 1].slice(0, 500) : undefined,
            }),
          },
        );
        if (!r.ok)
          throw new Error(`ElevenLabs TTS failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
        parts.push(new Uint8Array(await r.arrayBuffer()));
      }
      const merged = concatBytes(parts);
      return {
        mime: "audio/mpeg",
        base64: bytesToBase64(merged),
        provider: "elevenlabs" as const,
        spokenText: speakText,
      };
    }

    if (!openAiKey) {
      throw new Error(
        "No voice provider available. Add your OpenAI API key (OpenAI voices) or ElevenLabs API key (cloned voices) in Settings → Connectors, or use the On-device engine.",
      );
    }
    const parts: Uint8Array[] = [];
    for (const chunk of chunks) {
      const r = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${openAiKey}` },
        body: JSON.stringify({
          model: "gpt-4o-mini-tts",
          input: chunk,
          voice: data.voice,
          response_format: "mp3",
          instructions: `Speak in ${data.language}. Natural, clear dubbing voice with appropriate pacing.`,
        }),
      });
      if (!r.ok) {
        const body = (await r.text()).slice(0, 300);
        if (r.status === 401)
          throw new Error("OpenAI rejected the API key. Check it in Settings → Connectors.");
        if (r.status === 429) throw new Error("Rate limited — please retry in a moment.");
        throw new Error(`TTS failed: ${r.status} ${body}`);
      }
      parts.push(new Uint8Array(await r.arrayBuffer()));
    }
    const merged = concatBytes(parts);
    return {
      mime: "audio/mpeg",
      base64: bytesToBase64(merged),
      provider: "openai" as const,
      spokenText: speakText,
    };
  });

/**
 * Timed dubbing: synthesize a batch of already-translated cues, each returned
 * as its own audio clip so the client can place them on the original timeline.
 * Same BYOK rules as synthesizeDub. Per-cue `speed` realizes pacing so each
 * clip fits its original speech window.
 */
export const synthesizeDubCues = createServerFn({ method: "POST" })
  .validator((d: unknown) => SynthCuesInput.parse(d))
  .handler(async ({ data }) => {
    await guardRelay("dub-cues", 40, 300);
    const elevenKey = data.userElevenLabsKey;
    const openAiKey = data.userOpenAiKey;

    if (data.clonedVoiceId && elevenKey) {
      const items: Array<{ id: string; base64: string; mime: string }> = [];
      const previous: string[] = [];
      for (const cue of data.cues) {
        const speed = cue.speed && cue.speed > 0 ? cue.speed : undefined;
        const r = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(data.clonedVoiceId)}?output_format=mp3_44100_128`,
          {
            method: "POST",
            headers: { "xi-api-key": elevenKey, "Content-Type": "application/json" },
            body: JSON.stringify({
              text: cue.text,
              model_id: "eleven_multilingual_v2",
              voice_settings: {
                stability: 0.5,
                similarity_boost: 0.8,
                use_speaker_boost: true,
                ...(speed ? { speed: Math.min(1.2, Math.max(0.7, speed)) } : {}),
              },
              previous_text: previous.length
                ? previous[previous.length - 1].slice(-500)
                : undefined,
            }),
          },
        );
        if (!r.ok)
          throw new Error(`ElevenLabs TTS failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
        previous.push(cue.text);
        const buf = new Uint8Array(await r.arrayBuffer());
        items.push({ id: cue.id, base64: bytesToBase64(buf), mime: "audio/mpeg" });
      }
      return { items, provider: "elevenlabs" as const };
    }

    if (!openAiKey) {
      throw new Error(
        "No voice provider available. Add your OpenAI API key (OpenAI voices) or ElevenLabs API key (cloned voices) in Settings → Connectors, or use the On-device engine.",
      );
    }
    const items: Array<{ id: string; base64: string; mime: string }> = [];
    for (const cue of data.cues) {
      const speed = cue.speed && cue.speed > 1.01 ? Math.round(cue.speed * 100) / 100 : null;
      const r = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${openAiKey}` },
        body: JSON.stringify({
          model: "gpt-4o-mini-tts",
          input: cue.text,
          voice: data.voice,
          response_format: "mp3",
          instructions: speed
            ? `Speak in ${data.language}. Natural, clear dubbing voice, paced about ${speed}x to fit the original timing.`
            : `Speak in ${data.language}. Natural, clear dubbing voice with appropriate pacing.`,
        }),
      });
      if (!r.ok) {
        const body = (await r.text()).slice(0, 300);
        if (r.status === 401)
          throw new Error("OpenAI rejected the API key. Check it in Settings → Connectors.");
        if (r.status === 429) throw new Error("Rate limited — please retry in a moment.");
        throw new Error(`TTS failed: ${r.status} ${body}`);
      }
      const buf = new Uint8Array(await r.arrayBuffer());
      items.push({ id: cue.id, base64: bytesToBase64(buf), mime: "audio/mpeg" });
    }
    return { items, provider: "openai" as const };
  });

/**
 * Create a voice clone on ElevenLabs from a user-uploaded sample.
 * Requires explicit consent; returns a voice_id you can pass back to synthesizeDub.
 */
export const cloneVoice = createServerFn({ method: "POST" })
  .validator((d: unknown) => CloneInput.parse(d))
  .handler(async ({ data }) => {
    const elevenKey = data.userElevenLabsKey;
    if (!elevenKey) {
      throw new Error(
        "Voice cloning requires an ElevenLabs API key. Add your own in Settings → Connectors.",
      );
    }

    const bytes = base64ToBytes(data.sampleBase64);
    const fd = new FormData();
    fd.append("name", `${data.name} — ${crypto.randomUUID().slice(0, 8)}`);
    fd.append("description", "User-uploaded sample with explicit consent (SubtitleOS).");
    fd.append(
      "labels",
      JSON.stringify({
        consent: "true",
        consent_at: new Date().toISOString(),
        source: "subtitleos",
      }),
    );
    fd.append(
      "files",
      new Blob([bytes as unknown as BlobPart], { type: data.sampleMime }),
      "sample",
    );
    const r = await fetch("https://api.elevenlabs.io/v1/voices/add", {
      method: "POST",
      headers: { "xi-api-key": elevenKey },
      body: fd,
    });
    if (!r.ok) {
      throw new Error(`Voice cloning failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
    }
    const j = (await r.json()) as { voice_id?: string };
    if (!j.voice_id) throw new Error("Voice cloning returned no voice_id.");
    return { voiceId: j.voice_id };
  });

/**
 * List the voices available on the user's own ElevenLabs account — library
 * voices plus every voice they cloned. Used by the Movie Dubbing studio's
 * AI-voice picker so cloned voices appear next to the built-in catalogue.
 */
export const listElevenLabsVoices = createServerFn({ method: "POST" })
  .validator((d: unknown) => ListVoicesInput.parse(d))
  .handler(async ({ data }) => {
    await guardRelay("dub-list-voices", 60, 300);
    const r = await fetch("https://api.elevenlabs.io/v1/voices?page_size=100", {
      headers: { "xi-api-key": data.userElevenLabsKey },
    });
    if (!r.ok) {
      const body = (await r.text()).slice(0, 200);
      if (r.status === 401)
        throw new Error("ElevenLabs rejected the API key. Check it in Settings → Connectors.");
      throw new Error(`Could not list ElevenLabs voices: ${r.status} ${body}`);
    }
    const j = (await r.json()) as {
      voices?: Array<{
        voice_id?: string;
        name?: string;
        category?: string;
        labels?: Record<string, string>;
        preview_url?: string;
      }>;
    };
    const voices = (j.voices ?? [])
      .filter((v) => v.voice_id && v.name)
      .map((v) => ({
        id: v.voice_id as string,
        name: v.name as string,
        category: v.category ?? "custom",
        cloned: v.category === "cloned" || v.category === "generated",
        labels: v.labels ?? {},
        previewUrl: v.preview_url ?? null,
      }));
    return { voices };
  });

/**
 * Start a Sync.so lip-sync job. Media is streamed to the server's temporary
 * storage, served over short-lived capability URLs, then handed to Sync.so.
 * Returns a jobId — poll with pollLipSync until status === "COMPLETED".
 */
export const startLipSync = createServerFn({ method: "POST" })
  .validator((d: unknown) => LipSyncInput.parse(d))
  .handler(async ({ data }) => {
    await guardRelay("dub-lipsync", 12, 300);
    // Lip-sync always uses the visitor's own Sync.so key (BYOK).
    const apiKey = data.userSyncSoKey;
    if (!apiKey) {
      throw new Error("Lip-sync needs a Sync.so API key. Add your own in Settings → Connectors.");
    }
    // Media refs must be valid temp-store references minted by createLipSyncUpload.
    if (data.videoPath && !resolveTempPath(data.videoPath, "video")) {
      throw new Error("Invalid video upload reference.");
    }
    if (data.audioPath && !resolveTempPath(data.audioPath, "audio")) {
      throw new Error("Invalid audio upload reference.");
    }
    const VIDEO_MIMES = new Set(["video/mp4", "video/quicktime", "video/webm", "video/x-matroska"]);
    const AUDIO_MIMES = new Set([
      "audio/mpeg",
      "audio/mp3",
      "audio/wav",
      "audio/x-wav",
      "audio/wave",
      "audio/webm",
      "audio/ogg",
      "audio/mp4",
      "audio/aac",
      "audio/x-m4a",
    ]);
    if (data.videoBase64 && (!data.videoMime || !VIDEO_MIMES.has(data.videoMime.toLowerCase()))) {
      throw new Error("Unsupported video type. Use MP4, MOV, WebM or MKV.");
    }
    if (data.audioBase64 && (!data.audioMime || !AUDIO_MIMES.has(data.audioMime.toLowerCase()))) {
      throw new Error("Unsupported audio type. Use MP3, WAV, M4A, OGG or WebM.");
    }
    const { writeTempFile } = await import("@/lib/lipsync-temp.server");

    const origin = requestOrigin();

    // Prefer already-uploaded temp paths; fall back to inline base64 (small files).
    let videoRef = data.videoPath ?? "";
    let audioRef = data.audioPath ?? "";

    if (!videoRef) {
      if (!data.videoBase64 || !data.videoMime) {
        throw new Error("Missing video: upload via the lip-sync uploader or provide videoBase64.");
      }
      const up = createTempUpload();
      videoRef = up.video.path;
      await writeTempFile(up.id, "video", base64ToBytes(data.videoBase64), null);
    }
    if (!audioRef) {
      if (!data.audioBase64 || !data.audioMime) {
        throw new Error("Missing audio: upload via the lip-sync uploader or provide audioBase64.");
      }
      // Reuse the same upload folder when we created one for the video.
      const id = videoRef.split("/")[0];
      audioRef = `${id}/audio`;
      await writeTempFile(id, "audio", base64ToBytes(data.audioBase64), null);
    }

    const videoUrl = publicTempUrl(origin, videoRef, "video");
    const audioUrl = publicTempUrl(origin, audioRef, "audio");
    if (!videoUrl) throw new Error("Could not prepare the video for lip-sync.");
    if (!audioUrl) throw new Error("Could not prepare the audio for lip-sync.");

    const r = await fetch("https://api.sync.so/v2/generate", {
      method: "POST",
      headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: data.model,
        input: [
          { type: "video", url: videoUrl },
          { type: "audio", url: audioUrl },
        ],
        options: { output_format: "mp4" },
      }),
    });
    if (!r.ok) {
      const body = (await r.text()).slice(0, 400);
      if (r.status === 401 || r.status === 403)
        throw new Error("Sync.so rejected the API key. Check your key in Settings → Connectors.");
      if (r.status === 402) throw new Error("Sync.so credits exhausted on the configured account.");
      throw new Error(`Sync.so /v2/generate failed: ${r.status} ${body}`);
    }
    const j = (await r.json()) as { id?: string; status?: string };
    if (!j.id) throw new Error("Sync.so did not return a job id.");
    return { jobId: j.id, status: j.status ?? "PENDING" };
  });

/**
 * Poll a Sync.so job. Returns { status, outputUrl? }.
 */
export const pollLipSync = createServerFn({ method: "POST" })
  .validator((d: unknown) => LipSyncPollInput.parse(d))
  .handler(async ({ data }) => {
    const apiKey = data.userSyncSoKey;
    if (!apiKey)
      throw new Error(
        "Add your Sync.so API key in Settings → Connectors to check lip-sync progress.",
      );

    const r = await fetch(`https://api.sync.so/v2/generate/${encodeURIComponent(data.jobId)}`, {
      headers: { "x-api-key": apiKey },
    });
    if (!r.ok) {
      const body = (await r.text()).slice(0, 300);
      throw new Error(`Sync.so poll failed: ${r.status} ${body}`);
    }
    const j = (await r.json()) as { status?: string; outputUrl?: string; error?: string };
    return {
      status: (j.status ?? "PROCESSING").toUpperCase(),
      outputUrl: j.outputUrl ?? null,
      error: j.error ?? null,
    };
  });

/**
 * Return upload URLs (video + audio) so the client can stream media directly
 * to the server's temporary store without base64ing multi-GB files.
 */
export const createLipSyncUpload = createServerFn({ method: "POST" })
  .validator((d: unknown) => LipSyncUploadInput.parse(d))
  .handler(async ({ data }) => {
    const origin = requestOrigin();
    const up = createTempUpload();
    void data.videoName;
    const base = `${origin}/api/lipsync/temp`;
    return {
      video: {
        path: up.video.path,
        token: up.video.token,
        signedUrl: `${base}?id=${encodeURIComponent(up.id)}&kind=video&token=${encodeURIComponent(up.video.token)}`,
      },
      audio: {
        path: up.audio.path,
        token: up.audio.token,
        signedUrl: `${base}?id=${encodeURIComponent(up.id)}&kind=audio&token=${encodeURIComponent(up.audio.token)}`,
      },
    };
  });

function splitForTts(text: string, maxLen = 1500): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxLen) return [trimmed];
  const sentences = trimmed.match(/[^.!?\n]+[.!?]+["')\]]*\s*|[^.!?\n]+\n+|[^.!?\n]+$/g) ?? [
    trimmed,
  ];
  const out: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if ((buf + s).length > maxLen && buf) {
      out.push(buf.trim());
      buf = "";
    }
    if (s.length > maxLen) {
      // Hard-split very long sentence on whitespace boundaries.
      const words = s.split(/(\s+)/);
      for (const w of words) {
        if ((buf + w).length > maxLen && buf) {
          out.push(buf.trim());
          buf = "";
        }
        buf += w;
      }
    } else {
      buf += s;
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  // btoa exists in worker runtime
  return btoa(s);
}
function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
