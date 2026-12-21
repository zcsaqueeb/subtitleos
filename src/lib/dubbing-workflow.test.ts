import { expect, it } from "vitest";
import {
  buildDubCues,
  dubAudioFilter,
  estimateSpeechMs,
  mediaExtension,
  normalizeDubScript,
  paceForWindow,
} from "./dubbing-workflow";

it("keeps a recorded take within its selected video segment", () => {
  expect(dubAudioFilter(12, 15, 1)).toBe(
    "atrim=start=0:duration=3,asetpts=PTS-STARTPTS,adelay=12000:all=1,volume=1.00,apad",
  );
});
it("trims early audio instead of ignoring negative timing", () => {
  expect(dubAudioFilter(-1, 3, 0.5)).toBe(
    "atrim=start=1:duration=3,asetpts=PTS-STARTPTS,adelay=0:all=1,volume=0.50,apad",
  );
});
it("normalizes VTT timing for character scripts", () => {
  expect(normalizeDubScript("WEBVTT\n\n00:01.000 --> 00:03.000\nMAYA: Hello")).toBe(
    "1\n00:00:01,000 --> 00:00:03,000\nMAYA: Hello",
  );
});
it("preserves recorded WebM file extensions", () => {
  expect(mediaExtension("audio/webm;codecs=opus")).toBe("webm");
  expect(mediaExtension("audio/ogg")).toBe("ogg");
});

it("keeps a natural pace when a translated line fits its cue window", () => {
  expect(paceForWindow(2000, 4000)).toBe(1);
  expect(paceForWindow(0, 0)).toBe(1);
});

it("speeds speech up — within limits — when a line overflows its window", () => {
  const speed = paceForWindow(4600, 4000);
  expect(speed).toBeGreaterThan(1);
  expect(speed).toBeLessThanOrEqual(1.15);
  expect(paceForWindow(10000, 2000)).toBe(1.15);
});

it("estimates spoken duration from words and characters", () => {
  expect(estimateSpeechMs("")).toBe(0);
  expect(estimateSpeechMs("Hello")).toBeGreaterThanOrEqual(500);
  // ~12 words + 62 chars should land around 4.6-8.5s.
  const est = estimateSpeechMs("This is a longer line with several words to estimate timing for.");
  expect(est).toBeGreaterThan(3000);
  expect(est).toBeLessThan(12000);
});

it("builds timed dub cues from SRT cues and translations", () => {
  const cues = buildDubCues(
    [
      { start: 0.5, end: 2.5, text: "Hello there" },
      { start: 3, end: 4, text: "   " },
      { start: 5, end: 7, text: "General Kenobi" },
    ],
    ["Hola", undefined, "General Kenobi (trad)"],
  );
  expect(cues.map((c) => c.id)).toEqual(["c0", "c2"]);
  expect(cues[0]).toEqual({ id: "c0", start_ms: 500, end_ms: 2500, text: "Hola" });
  expect(cues[1].start_ms).toBe(5000);
  expect(cues[1].text).toBe("General Kenobi (trad)");
});

it("never produces an inverted or zero-length cue window", () => {
  const cues = buildDubCues([{ start: 4, end: 4.05, text: "Whoa" }]);
  expect(cues[0].start_ms).toBe(4000);
  expect(cues[0].end_ms).toBeGreaterThanOrEqual(cues[0].start_ms + 200);
});
