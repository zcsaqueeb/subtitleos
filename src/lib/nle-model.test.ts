import { describe, expect, it } from "vitest";
import {
  clipAtTime,
  emptyProject,
  newClip,
  splitClip,
  removeClip,
  moveClip,
  projectLength,
  outputDimensions,
  overlayOpacity,
  type TitleLayer,
} from "./nle-model";

describe("non-linear editing", () => {
  it("splits at the source frame while preserving speed and total duration", () => {
    const clip = { ...newClip("movie", 12), in: 2, speed: 2 };
    const result = splitClip({ ...emptyProject(), clips: [clip] }, 2);
    expect(result.clips.map((c) => [c.in, c.out])).toEqual([
      [2, 6],
      [6, 12],
    ]);
    expect(projectLength(result)).toBe(5);
    expect(result.clips[1]?.speed).toBe(2);
  });
  it("does not create zero-length clips at a boundary", () => {
    const project = { ...emptyProject(), clips: [newClip("movie", 4)] };
    expect(splitClip(project, 0)).toBe(project);
    expect(splitClip(project, 4)).toBe(project);
  });
  it("ripple deletion closes the gap and shifts timed overlays", () => {
    const a = newClip("a", 2),
      b = newClip("b", 3),
      c = newClip("c", 4);
    const title: TitleLayer = {
      id: "title",
      kind: "title",
      text: "After cut",
      start: 5,
      end: 7,
      x: 50,
      y: 80,
      size: 6,
      color: "#ffffff",
      font: "sans-serif",
      outline: true,
      background: false,
      motion: "none",
    };
    const result = removeClip({ ...emptyProject(), clips: [a, b, c], overlays: [title] }, b.id);
    expect(projectLength(result)).toBe(6);
    expect(result.overlays[0]?.start).toBe(2);
    expect(result.overlays[0]?.end).toBe(4);
    expect(clipAtTime(result.clips, 2)?.clip.assetId).toBe("c");
  });
  it("reorders independently trimmed segments without changing their source times", () => {
    const a = newClip("a", 2),
      b = { ...newClip("b", 8), in: 3 };
    const result = moveClip({ ...emptyProject(), clips: [a, b] }, b.id, 0);
    expect(result.clips.map((c) => c.assetId)).toEqual(["b", "a"]);
    expect(clipAtTime(result.clips, 1)?.sourceTime).toBe(4);
  });
  it("exports vertical, square and original aspect ratios with even dimensions", () => {
    expect(outputDimensions("9:16", undefined, 1080)).toEqual({ width: 608, height: 1080 });
    expect(outputDimensions("1:1", undefined, 720)).toEqual({ width: 720, height: 720 });
    expect(outputDimensions("original", { width: 1920, height: 1080 }, 720)).toEqual({
      width: 1280,
      height: 720,
    });
  });
  it("shows titles only inside their timed interval and applies fade motion", () => {
    const layer: TitleLayer = {
      id: "t",
      kind: "title",
      text: "Timed",
      start: 1,
      end: 3,
      x: 50,
      y: 50,
      size: 6,
      color: "#ffffff",
      font: "sans-serif",
      outline: true,
      background: false,
      motion: "fade",
    };
    expect(overlayOpacity(layer, 0.9)).toBe(0);
    expect(overlayOpacity(layer, 1.15)).toBeCloseTo(0.5);
    expect(overlayOpacity(layer, 2)).toBe(1);
    expect(overlayOpacity(layer, 3)).toBe(0);
  });
});
