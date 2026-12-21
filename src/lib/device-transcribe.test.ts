import { describe, expect, it } from "vitest";

import { deviceChunksToSrt, splitForSpeechT5 } from "@/lib/device-transcribe";

describe("device transcription helpers", () => {
  it("builds a valid SRT from whisper chunks with timestamps", () => {
    const srt = deviceChunksToSrt([
      { text: " Hello. ", timestamp: [0, 1.4] },
      { text: "This is a test.", timestamp: [1.5, 3.2] },
    ]);
    expect(srt).toContain("1\n00:00:00,000 --> 00:00:01,400\nHello.");
    expect(srt).toContain("2\n00:00:01,500 --> 00:00:03,200\nThis is a test.");
  });

  it("estimates an end time when the chunk has none", () => {
    const srt = deviceChunksToSrt([{ text: "Open ended line", timestamp: [2, null] }]);
    // end must be after the start (est. duration or minimum 0.4 s)
    expect(srt).toContain("1\n00:00:02,000 --> ");
    const end = srt.split("--> ")[1]?.trim() ?? "";
    expect(end >= "00:00:02,400").toBe(true);
    expect(end.startsWith("00:00:0")).toBe(true);
  });

  it("skips empty chunks and numbers cues sequentially", () => {
    const srt = deviceChunksToSrt([
      { text: "", timestamp: [0, 1] },
      { text: "   ", timestamp: [1, 2] },
      { text: "Only this survives", timestamp: [2, 3] },
    ]);
    expect(srt).toBe("1\n00:00:02,000 --> 00:00:03,000\nOnly this survives");
  });

  it("splits long text into sentence-sized parts under the cap", () => {
    const text =
      "First sentence is short. ".repeat(40) +
      "A final very long sentence without punctuation follows.";
    const parts = splitForSpeechT5(text);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(430);
    // No text lost (whitespace aside)
    expect(parts.join(" ").replace(/\s+/g, " ").trim()).toBe(text.replace(/\s+/g, " ").trim());
  });

  it("splits oversized single sentences hard at the cap", () => {
    const long = "a".repeat(1000);
    const parts = splitForSpeechT5(long);
    expect(parts.every((p) => p.length <= 430)).toBe(true);
    expect(parts.join("").length).toBe(1000);
  });
});
