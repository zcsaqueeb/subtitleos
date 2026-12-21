// Shared character-voice catalogue for the dubbing studio. Client-safe.
// Single source of truth: Voice Dubbing (/dub), Multi-Character Studio
// (/dub/projects) and the character-type defaults all read from here so the
// grouped dubbing tools always offer the same real voice actors.

export type VoiceOption = {
  value: string;
  label: string;
  kind: "openai" | "elevenlabs";
  elevenId?: string;
  /** Optional hint shown next to the voice (gender / style). */
  note?: string;
};
export type VoiceGroup = { label: string; options: VoiceOption[] };

const el = (id: string, label: string, note?: string): VoiceOption => ({
  value: `el:${id}`,
  label,
  kind: "elevenlabs",
  elevenId: id,
  ...(note ? { note } : {}),
});

const openai = (v: string): VoiceOption => ({
  value: v,
  label: v[0].toUpperCase() + v.slice(1),
  kind: "openai",
});

export const VOICE_GROUPS: VoiceGroup[] = [
  {
    label: "Standard voices (OpenAI TTS)",
    options: [
      "alloy",
      "ash",
      "ballad",
      "coral",
      "echo",
      "fable",
      "onyx",
      "nova",
      "sage",
      "shimmer",
      "verse",
    ].map(openai),
  },
  {
    label: "Cinematic characters (ElevenLabs)",
    options: [
      el("nPczCjzI2devNBz1zQrb", "Brian", "deep movie narrator"),
      el("JBFqnCBsd6RMkjVDRZzb", "George", "warm lead male"),
      el("N2lVS1w4EtoT3dr4eOWO", "Callum", "intense villain"),
      el("onwK4e9ZLuTAKqWW03F9", "Daniel", "British male narrator"),
      el("bIHbv24MWmeRgasZH58o", "Will", "young hero"),
      el("kPtEHAvRnjUJFv7SK9WI", "Glitch", "robot / sci-fi"),
      el("h6u4tPKmcPlxUdZOaVpH", "The Reindeer", "fantasy creature"),
    ],
  },
  {
    label: "Female characters (ElevenLabs)",
    options: [
      el("EXAVITQu4vr4xnSDxMaL", "Sarah", "soft lead female"),
      el("XrExE9yKIg1WjnnlVkGX", "Matilda", "friendly female"),
      el("cgSgspJ2msm6clMCkdW9", "Jessica", "expressive female"),
      el("pFZP5JQG7iQjIQuC4Bku", "Lily", "warm British female"),
      el("Xb7hH8MSUJpSbSDYk0k2", "Alice", "clear female"),
      el("SAz9YHcvj6GT2YYXdXww", "River", "neutral / non-binary"),
    ],
  },
  {
    label: "Narrators & leads (ElevenLabs · 29 languages)",
    options: [
      el("FGY2WhTYpPnrIDTdsKH5", "Laura", "upbeat female"),
      el("CwhRBWXzGAHq8TQ4Fs17", "Roger", "confident male"),
      el("IKne3meq5aSn9XLyUdCD", "Charlie", "casual male"),
      el("TX3LPaxmHKxFdv7VOQHJ", "Liam", "articulate male"),
      el("cjVigY5qzO86Huf0OWal", "Eric", "smooth male"),
      el("iP95p4xoKVk53GoZ742B", "Chris", "natural male"),
      el("pqHfZKP75CvOlQylNhV4", "Bill", "mature male"),
    ],
  },
  {
    label: "Playful characters (ElevenLabs)",
    options: [
      el("MDLAMJ0jxkpYkjXbmG4t", "Santa"),
      el("SAhdygBsjizE9aIj39dz", "Mrs Claus"),
      el("e79twtVS2278lVZZQiAD", "The Elf"),
    ],
  },
];

export const ALL_VOICE_OPTIONS: VoiceOption[] = VOICE_GROUPS.flatMap((g) => g.options);
export const DEFAULT_VOICE = "alloy";

/** Resolve a stored voice value ("alloy" or "el:<id>") to its catalogue entry. */
export function findVoiceOption(value: string | null | undefined): VoiceOption | undefined {
  if (!value) return undefined;
  return ALL_VOICE_OPTIONS.find((o) => o.value === value || o.elevenId === value);
}

/** Human label for a stored voice value, falling back to the raw id. */
export function voiceLabel(value: string | null | undefined): string {
  if (!value) return "No voice";
  if (value === "custom") return "Custom voice";
  const found = findVoiceOption(value);
  return found ? `${found.label}${found.note ? ` — ${found.note}` : ""}` : value;
}
