import { describe, expect, it } from "vitest";
import {
  buildVoiceCatalog,
  encodeCloneVoice,
  encodeElevenVoice,
  encodeOpenAiVoice,
  missingKeyForVoice,
  parseAiVoice,
  planBatch,
  skipReason,
  type BatchLine,
} from "./dub-ai-voice";
import { DEFAULT_VOICE } from "./dub-voices";

describe("parseAiVoice", () => {
  it("returns none for empty/unknown values", () => {
    expect(parseAiVoice("").kind).toBe("none");
    expect(parseAiVoice(null).kind).toBe("none");
    expect(parseAiVoice(undefined).kind).toBe("none");
    expect(parseAiVoice("garbage").kind).toBe("none");
  });

  it("parses the free on-device voice", () => {
    const info = parseAiVoice("device");
    expect(info.kind).toBe("device");
    expect(info.free).toBe(true);
  });

  it("parses OpenAI voices with a known label", () => {
    const info = parseAiVoice(encodeOpenAiVoice("alloy"));
    expect(info.kind).toBe("openai");
    expect(info.openAiVoice).toBe("alloy");
    expect(info.label).toBe("Alloy");
  });

  it("falls back to the raw name for unknown OpenAI voices", () => {
    const info = parseAiVoice(encodeOpenAiVoice("futurevoice"));
    expect(info.kind).toBe("openai");
    expect(info.openAiVoice).toBe("futurevoice");
  });

  it("parses ElevenLabs catalogue voices", () => {
    const info = parseAiVoice(encodeElevenVoice("EXAVITQu4vr4xnSDxMaL"));
    expect(info.kind).toBe("elevenlabs");
    expect(info.elevenId).toBe("EXAVITQu4vr4xnSDxMaL");
    expect(info.label).toContain("Sarah");
  });

  it("parses cloned voices", () => {
    const info = parseAiVoice(encodeCloneVoice("v_123"));
    expect(info.kind).toBe("clone");
    expect(info.elevenId).toBe("v_123");
  });
});

describe("missingKeyForVoice", () => {
  it("device voices never need a key", () => {
    expect(missingKeyForVoice(parseAiVoice("device"), {})).toBeNull();
  });

  it("ElevenLabs voices need the ElevenLabs key", () => {
    const info = parseAiVoice(encodeElevenVoice("EXAVITQu4vr4xnSDxMaL"));
    expect(missingKeyForVoice(info, {})).toBe("elevenlabs");
    expect(missingKeyForVoice(info, { elevenLabs: "sk" })).toBeNull();
  });

  it("OpenAI voices need the OpenAI key", () => {
    const info = parseAiVoice(encodeOpenAiVoice("alloy"));
    expect(missingKeyForVoice(info, {})).toBe("openai");
    expect(missingKeyForVoice(info, { openAi: "sk" })).toBeNull();
  });
});

describe("buildVoiceCatalog", () => {
  it("always offers the free on-device voice first", () => {
    const groups = buildVoiceCatalog([]);
    expect(groups[0].group).toContain("Free");
    expect(groups[0].options[0].value).toBe("device");
    expect(groups[0].options[0].free).toBe(true);
  });

  it("splits account voices into cloned vs library groups", () => {
    const groups = buildVoiceCatalog([
      { id: "clone1", name: "My Voice", cloned: true },
      { id: "lib1", name: "Rachel", cloned: false },
    ]);
    const byGroup = Object.fromEntries(groups.map((g) => [g.group, g.options]));
    const cloneGroup = Object.keys(byGroup).find((k) => k.includes("cloned"))!;
    expect(byGroup[cloneGroup].map((o) => o.value)).toContain(encodeCloneVoice("clone1"));
    const libGroup = Object.keys(byGroup).find((k) => k.includes("account"))!;
    expect(byGroup[libGroup].map((o) => o.value)).toContain(encodeElevenVoice("lib1"));
  });
});

describe("planBatch / skipReason", () => {
  const line = (patch: Partial<BatchLine>): BatchLine => ({
    dialogueId: "d1",
    characterId: "c1",
    aiVoice: "device",
    speak: "Hello world",
    windowMs: 2000,
    existingAiTake: false,
    ...patch,
  });

  it("keeps lines with a voice, text and character", () => {
    const items = planBatch([line({})]);
    expect(items).toHaveLength(1);
    expect(items[0].speak).toBe("Hello world");
    expect(items[0].voiceValue).toBe("device");
  });

  it("skips unvoiced, textless and unassigned lines", () => {
    const lines = [line({ aiVoice: "" }), line({ speak: "  " }), line({ characterId: null })];
    expect(planBatch(lines)).toHaveLength(0);
    expect(skipReason(lines[0])).toBe("no AI voice assigned");
    expect(skipReason(lines[1])).toBe("no text");
    expect(skipReason(lines[2])).toBe("no character");
  });

  it("uses the default OpenAI voice name constant for encodings", () => {
    expect(DEFAULT_VOICE).toBe("alloy");
    expect(encodeOpenAiVoice(DEFAULT_VOICE)).toBe("openai:alloy");
  });
});
