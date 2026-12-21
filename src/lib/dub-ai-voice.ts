// Movie Dubbing Studio — AI voice assignment + synthesis routing.
//
// Encoded voice values stored on StudioCharacter.aiVoice:
//   ""                → no AI voice (record manually only)
//   "openai:<voice>"  → OpenAI TTS catalogue (needs the user's OpenAI key)
//   "el:<elevenId>"   → ElevenLabs catalogue voice (needs the user's ElevenLabs key)
//   "clone:<voiceId>" → the user's own cloned ElevenLabs voice
//   "device"          → free on-device synthesis (no key, English)
//
// Pure helpers are unit-tested; the async synthesize* wrappers only run in the
// browser and always route through the project's BYOK server functions.

import { ALL_VOICE_OPTIONS, DEFAULT_VOICE, type VoiceOption } from "@/lib/dub-voices";
import { estimateSpeechMs, paceForWindow } from "@/lib/dubbing-workflow";
import { synthesizeDubCues } from "@/lib/dub.functions";
import { synthesizeBrowser } from "@/lib/browser-clone";
import { getUserElevenLabsKey, getUserOpenAiKey } from "@/lib/user-connectors";

export type AiVoiceKind = "none" | "openai" | "elevenlabs" | "clone" | "device";

export type AiVoiceInfo = {
  kind: AiVoiceKind;
  /** Human label shown in the picker. */
  label: string;
  /** OpenAI voice name (kind === "openai"). */
  openAiVoice?: string;
  /** ElevenLabs voice id (kind === "elevenlabs" | "clone"). */
  elevenId?: string;
  /** True when the voice needs no API key at all. */
  free: boolean;
};

/** Parse a stored aiVoice value into its parts. Unknown values degrade to "none". */
export function parseAiVoice(value: string | null | undefined): AiVoiceInfo {
  const v = (value ?? "").trim();
  if (!v) return { kind: "none", label: "Not set", free: false };
  if (v === "device") {
    return { kind: "device", label: "On-device voice (free)", free: true };
  }
  if (v.startsWith("openai:")) {
    const name = v.slice("openai:".length);
    const found = ALL_VOICE_OPTIONS.find((o) => o.kind === "openai" && o.value === name);
    return {
      kind: "openai",
      label: found ? found.label : name,
      openAiVoice: name || DEFAULT_VOICE,
      free: false,
    };
  }
  if (v.startsWith("clone:")) {
    const id = v.slice("clone:".length);
    return { kind: "clone", label: "Cloned voice", elevenId: id, free: false };
  }
  if (v.startsWith("el:")) {
    const id = v.slice("el:".length);
    const found = ALL_VOICE_OPTIONS.find((o) => o.elevenId === id);
    return {
      kind: "elevenlabs",
      label: found ? found.label : "ElevenLabs voice",
      elevenId: id,
      free: false,
    };
  }
  return { kind: "none", label: "Not set", free: false };
}

export function encodeOpenAiVoice(name: string): string {
  return `openai:${name}`;
}
export function encodeElevenVoice(id: string): string {
  return `el:${id}`;
}
export function encodeCloneVoice(id: string): string {
  return `clone:${id}`;
}
export const DEVICE_VOICE_VALUE = "device";

/** Keys needed before a given voice value can synthesize (null = ready). */
export function missingKeyForVoice(
  info: AiVoiceInfo,
  keys: { elevenLabs?: string | null; openAi?: string | null },
): "elevenlabs" | "openai" | null {
  if (info.kind === "elevenlabs" || info.kind === "clone")
    return keys.elevenLabs ? null : "elevenlabs";
  if (info.kind === "openai") return keys.openAi ? null : "openai";
  return null;
}

export type CatalogVoice = {
  value: string;
  label: string;
  group: string;
  free: boolean;
  kind: AiVoiceKind;
};

/** Flat picker model: catalogue + on-device + account voices (cloned). */
export function buildVoiceCatalog(
  accountVoices: Array<{ id: string; name: string; cloned: boolean }>,
): Array<{
  group: string;
  options: CatalogVoice[];
}> {
  const groups: Array<{ group: string; options: CatalogVoice[] }> = [];
  const push = (group: string, options: CatalogVoice[]) => {
    if (options.length) groups.push({ group, options });
  };

  push("Free · on-device (no key)", [
    {
      value: DEVICE_VOICE_VALUE,
      label: "On-device voice — free, no key (English)",
      group: "Free · on-device (no key)",
      free: true,
      kind: "device",
    },
  ]);

  const openai: CatalogVoice[] = ALL_VOICE_OPTIONS.filter((o) => o.kind === "openai").map(
    (o: VoiceOption) => ({
      value: encodeOpenAiVoice(o.value),
      label: `${o.label} — OpenAI`,
      group: "OpenAI catalogue (your key)",
      free: false,
      kind: "openai",
    }),
  );
  push("OpenAI catalogue (your key)", openai);

  const eleven: CatalogVoice[] = ALL_VOICE_OPTIONS.filter((o) => o.kind === "elevenlabs").map(
    (o: VoiceOption) => ({
      value: encodeElevenVoice(o.elevenId as string),
      label: `${o.label}${o.note ? ` · ${o.note}` : ""} — ElevenLabs`,
      group: "ElevenLabs catalogue (your key)",
      free: false,
      kind: "elevenlabs",
    }),
  );
  push("ElevenLabs catalogue (your key)", eleven);

  const cloned = accountVoices
    .filter((v) => v.cloned)
    .map((v) => ({
      value: encodeCloneVoice(v.id),
      label: `${v.name} — my cloned voice`,
      group: "My cloned voices (ElevenLabs)",
      free: false,
      kind: "clone" as AiVoiceKind,
    }));
  const library = accountVoices
    .filter((v) => !v.cloned)
    .map((v) => ({
      value: encodeElevenVoice(v.id),
      label: `${v.name} — ElevenLabs`,
      group: "My ElevenLabs account voices",
      free: false,
      kind: "elevenlabs" as AiVoiceKind,
    }));
  push("My cloned voices (ElevenLabs)", cloned);
  push("My ElevenLabs account voices", library);
  return groups;
}

// ---------------------------------------------------------------------------
// Synthesis
// ---------------------------------------------------------------------------

export type SynthParams = {
  text: string;
  /** Dialogue window the clip should fit into (ms) — used for TTS pacing. */
  windowMs?: number;
  language?: string;
  voiceValue: string;
  /** Browser character id used to load the on-device clone sample (if any). */
  characterId?: string;
};

export type SynthResult = {
  blob: Blob;
  mime: string;
  durationMs: number;
};

/** Base64 (works in browser + tests). */
async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    s += String.fromCharCode.apply(null, Array.from(buf.subarray(i, i + chunk)));
  }
  return btoa(s);
}

/** Measure a blob's duration with an off-DOM audio element when possible. */
export function measureBlobMs(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(blob);
      const audio = new Audio();
      const done = (ms: number) => {
        URL.revokeObjectURL(url);
        resolve(ms);
      };
      audio.addEventListener("loadedmetadata", () => {
        if (Number.isFinite(audio.duration)) done(Math.round(audio.duration * 1000));
        else done(0);
      });
      audio.addEventListener("error", () => done(0));
      audio.src = url;
      audio.load();
    } catch {
      resolve(0);
    }
  });
}

/**
 * Generate one AI take. Cloud voices go through the synthesizeDubCues relay
 * (per-cue speed realizes pacing so the clip fits the dialogue window);
 * the "device" voice renders locally with no key. Returns the audio blob.
 */
export async function synthesizeAiTake(params: SynthParams): Promise<SynthResult> {
  const info = parseAiVoice(params.voiceValue);
  const text = params.text.trim().slice(0, 1200);
  if (!text) throw new Error("Nothing to speak — the dialogue has no text yet.");
  if (info.kind === "device") {
    const wav = await synthesizeBrowser({
      text,
      characterId: params.characterId,
    });
    const durationMs = (await measureBlobMs(wav)) || estimateSpeechMs(text);
    return { blob: wav, mime: "audio/wav", durationMs };
  }
  const elevenKey = getUserElevenLabsKey();
  const openAiKey = getUserOpenAiKey();
  const missing = missingKeyForVoice(info, { elevenLabs: elevenKey, openAi: openAiKey });
  if (missing === "elevenlabs")
    throw new Error("Add your ElevenLabs API key in Settings → Connectors to use this voice.");
  if (missing === "openai")
    throw new Error("Add your OpenAI API key in Settings → Connectors to use this voice.");

  const speed =
    params.windowMs && params.windowMs > 0
      ? paceForWindow(estimateSpeechMs(text), params.windowMs)
      : 1;
  const r = await synthesizeDubCues({
    data: {
      cues: [{ id: "line", text, ...(speed > 1.01 ? { speed } : {}) }],
      language: params.language?.slice(0, 10) || "en",
      voice: info.kind === "openai" ? (info.openAiVoice ?? DEFAULT_VOICE) : "alloy",
      clonedVoiceId: info.elevenId,
      userElevenLabsKey: elevenKey,
      userOpenAiKey: openAiKey,
    },
  });
  const item = r.items[0];
  if (!item) throw new Error("The voice engine returned no audio.");
  const blob = base64ToBlob(item.base64, item.mime);
  const durationMs = (await measureBlobMs(blob)) || estimateSpeechMs(text);
  return { blob, mime: item.mime, durationMs };
}

function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime || "audio/mpeg" });
}

// ---------------------------------------------------------------------------
// Batch planning (pure — unit-tested)
// ---------------------------------------------------------------------------

export type BatchLine = {
  dialogueId: string;
  characterId: string | null;
  aiVoice: string;
  /** Text to speak: translated when present, otherwise original. */
  speak: string;
  windowMs: number;
  /** Existing take count on the timeline for this dialogue. */
  existingAiTake: boolean;
};

export type BatchItem = {
  dialogueId: string;
  characterId: string;
  voiceValue: string;
  characterIdShort: string;
  speak: string;
  windowMs: number;
};

/**
 * Plan the generation order: lines with a voice assigned and text to speak,
 * un-voiced first, grouped per character (keeps provider context warm).
 */
export function planBatch(lines: BatchLine[]): BatchItem[] {
  const items: BatchItem[] = [];
  for (const l of lines) {
    const info = parseAiVoice(l.aiVoice);
    if (info.kind === "none") continue;
    const speak = l.speak.trim();
    if (!speak) continue;
    if (!l.characterId) continue;
    items.push({
      dialogueId: l.dialogueId,
      characterId: l.characterId,
      voiceValue: l.aiVoice,
      characterIdShort: l.characterId,
      speak,
      windowMs: l.windowMs,
    });
  }
  return items;
}

/** Human-readable reason a line will be skipped by batch generation. */
export function skipReason(line: BatchLine): string {
  if (parseAiVoice(line.aiVoice).kind === "none") return "no AI voice assigned";
  if (!line.speak.trim()) return "no text";
  if (!line.characterId) return "no character";
  return "";
}
