import { describe, expect, it } from "vitest";
import {
  ALL_VOICE_OPTIONS,
  DEFAULT_VOICE,
  VOICE_GROUPS,
  findVoiceOption,
  voiceLabel,
} from "@/lib/dub-voices";
import {
  CHARACTER_TYPES,
  defaultVoiceForType,
  emotionSettings,
  EMOTIONS,
} from "@/lib/dub-character-types";

describe("voice catalogue", () => {
  it("exposes grouped options with stable unique values", () => {
    expect(VOICE_GROUPS.length).toBeGreaterThan(2);
    const values = ALL_VOICE_OPTIONS.map((o) => o.value);
    expect(new Set(values).size).toBe(values.length);
    for (const group of VOICE_GROUPS) {
      expect(group.label).toBeTruthy();
      expect(group.options.length).toBeGreaterThan(0);
    }
  });

  it("gives every ElevenLabs option a voice id", () => {
    for (const o of ALL_VOICE_OPTIONS) {
      if (o.kind === "elevenlabs") {
        expect(o.elevenId, `${o.label} missing elevenId`).toBeTruthy();
        expect(o.value).toBe(`el:${o.elevenId}`);
      }
    }
  });

  it("resolves stored raw ids and el: values back to the catalogue", () => {
    const option = ALL_VOICE_OPTIONS.find((o) => o.kind === "elevenlabs")!;
    expect(findVoiceOption(option.elevenId)?.value).toBe(option.value);
    expect(findVoiceOption(option.value)?.elevenId).toBe(option.elevenId);
    expect(findVoiceOption("unknown-voice-id")).toBeUndefined();
  });

  it("labels unknown or empty voices without throwing", () => {
    expect(voiceLabel("")).toBe("No voice");
    expect(voiceLabel("some-custom-id")).toBe("some-custom-id");
    expect(voiceLabel(ALL_VOICE_OPTIONS[0].value)).toContain(ALL_VOICE_OPTIONS[0].label);
  });
});

describe("character type defaults", () => {
  it("map every character type to a valid voice", () => {
    for (const t of CHARACTER_TYPES) {
      expect(t.defaultVoice, `${t.id} has no default voice`).toBeTruthy();
      expect(defaultVoiceForType(t.id)).toBe(t.defaultVoice);
    }
    expect(defaultVoiceForType("made-up-type")).toBe(defaultVoiceForType("neutral"));
    expect(defaultVoiceForType(null)).toBe(defaultVoiceForType("neutral"));
  });

  it("keeps emotion settings in the safe prosody range", () => {
    for (const e of EMOTIONS) {
      const s = emotionSettings(e);
      expect(s.speed).toBeGreaterThanOrEqual(0.85);
      expect(s.speed).toBeLessThanOrEqual(1.15);
      expect(s.stability).toBeGreaterThanOrEqual(0);
      expect(s.stability).toBeLessThanOrEqual(1);
    }
    expect(emotionSettings(undefined)).toEqual(emotionSettings("neutral"));
  });
});
