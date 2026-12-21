import { describe, expect, it } from "vitest";

import { isLocalTranslationProvider } from "./translation/registry";
import { isLocalTranscriptionProvider } from "./transcription/registry";

describe("isLocalTranslationProvider", () => {
  it("treats local / self-hosted providers as private-capable", () => {
    expect(isLocalTranslationProvider("lmstudio")).toBe(true);
    expect(isLocalTranslationProvider("ollama")).toBe(true);
    expect(isLocalTranslationProvider("llamacpp")).toBe(true);
    expect(isLocalTranslationProvider("litellm")).toBe(true);
    expect(isLocalTranslationProvider("llm")).toBe(true);
    expect(isLocalTranslationProvider("translategemma")).toBe(true);
    expect(isLocalTranslationProvider("libretranslate")).toBe(true);
    expect(isLocalTranslationProvider("deeplx")).toBe(true);
  });

  it("keeps hosted providers restricted to public hosts", () => {
    expect(isLocalTranslationProvider("openai")).toBe(false);
    expect(isLocalTranslationProvider("claude")).toBe(false);
    expect(isLocalTranslationProvider("gemini")).toBe(false);
    expect(isLocalTranslationProvider("gtxFreeAPI")).toBe(false);
    expect(isLocalTranslationProvider("edgeFreeAPI")).toBe(false);
    expect(isLocalTranslationProvider("mymemory")).toBe(false);
    expect(isLocalTranslationProvider(undefined)).toBe(false);
    expect(isLocalTranslationProvider("no-such-provider")).toBe(false);
  });
});

describe("isLocalTranscriptionProvider", () => {
  it("treats self-hosted speech servers as private-capable", () => {
    expect(isLocalTranscriptionProvider("whisper-cpp")).toBe(true);
    expect(isLocalTranscriptionProvider("faster-whisper")).toBe(true);
    expect(isLocalTranscriptionProvider("localai")).toBe(true);
    expect(isLocalTranscriptionProvider("litellm")).toBe(true);
    expect(isLocalTranscriptionProvider("custom")).toBe(true);
  });

  it("keeps hosted ASR restricted to public hosts", () => {
    expect(isLocalTranscriptionProvider("openai")).toBe(false);
    expect(isLocalTranscriptionProvider("deepgram")).toBe(false);
    expect(isLocalTranscriptionProvider("assemblyai")).toBe(false);
    expect(isLocalTranscriptionProvider(undefined)).toBe(false);
    expect(isLocalTranscriptionProvider("no-such-provider")).toBe(false);
  });
});
