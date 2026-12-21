import { describe, expect, it } from "vitest";
import {
  groupPdfLinesIntoBlocks,
  pickOcrPages,
  regionsFromGeometry,
  type PdfPageGeometry,
  type PdfTextLine,
} from "./book-extract";

function line(x: number, y: number, text: string, h = 11, w = text.length * h * 0.5): PdfTextLine {
  return { x, y, w, h, text };
}

describe("groupPdfLinesIntoBlocks", () => {
  it("merges consecutive body lines into one paragraph block", () => {
    const blocks = groupPdfLinesIntoBlocks([
      line(72, 700, "The quick brown fox"),
      line(72, 686, "jumps over the lazy dog"),
      line(72, 672, "again and again"),
    ]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].lines).toHaveLength(3);
    // bbox spans all three lines
    expect(blocks[0].yBottom).toBeLessThan(672);
    expect(blocks[0].w).toBeGreaterThan(0);
    expect(blocks[0].fontSize).toBeGreaterThan(0);
  });

  it("starts a new block when the vertical gap jumps (paragraph break)", () => {
    const blocks = groupPdfLinesIntoBlocks([
      line(72, 700, "First paragraph line one"),
      line(72, 686, "First paragraph line two"),
      line(72, 640, "Second paragraph starts"), // 46 > 11 * 1.75
    ]);
    expect(blocks).toHaveLength(2);
  });

  it("starts a new block when the font size jumps (heading vs body)", () => {
    const blocks = groupPdfLinesIntoBlocks([
      line(72, 700, "Chapter Title", 20),
      line(72, 668, "Body text right under the heading", 11),
    ]);
    expect(blocks).toHaveLength(2);
  });

  it("keeps two columns as separate blocks (no horizontal overlap)", () => {
    const blocks = groupPdfLinesIntoBlocks([
      line(72, 700, "left column"),
      line(400, 700, "right column"),
    ]);
    expect(blocks).toHaveLength(2);
  });

  it("computes the block bbox from all member lines", () => {
    const blocks = groupPdfLinesIntoBlocks([
      line(72, 700, "wide line that goes far to the right"),
      line(72, 686, "narrow"),
    ]);
    expect(blocks[0].w).toBeCloseTo(36 * 11 * 0.5, 0);
    expect(blocks[0].h).toBeGreaterThan(14);
  });
});

describe("pickOcrPages", () => {
  it("flags only pages without a usable text layer", () => {
    const pages = [
      { text: "A digital page with plenty of readable prose text on it." }, // > 40 chars
      { text: "" }, // scanned
      { text: "12" }, // nearly empty (chapter number only)
      { text: "Another digital page, this one also carries more than forty characters of prose." },
    ];
    expect(pickOcrPages(pages)).toEqual([2, 3]);
  });

  it("returns every page when the file has no text at all", () => {
    expect(pickOcrPages([{ text: "" }, { text: "  " }])).toEqual([1, 2]);
  });

  it("returns nothing for a fully digital file", () => {
    expect(pickOcrPages([{ text: "x".repeat(41) }])).toEqual([]);
  });
});

describe("regionsFromGeometry", () => {
  it("converts PDF user-space blocks into normalized top-left regions", () => {
    const geo: PdfPageGeometry = {
      width: 200,
      height: 400,
      blocks: [
        {
          lines: [{ x: 20, y: 360, w: 80, h: 10, text: "hello" }],
          x: 20,
          yBottom: 350, // block bottom in PDF space
          w: 80,
          h: 20, // spans y 350..370 → top at 400-370=30
          lineHeight: 10,
          fontSize: 10,
        },
      ],
    };
    const regions = regionsFromGeometry(geo);
    expect(regions).toHaveLength(1);
    expect(regions[0].x).toBeCloseTo(0.1);
    expect(regions[0].y).toBeCloseTo(0.075); // 30 / 400
    expect(regions[0].w).toBeCloseTo(0.4);
    expect(regions[0].h).toBeCloseTo(0.05);
    expect(regions[0].fontSize).toBeCloseTo(0.025); // 10 / 400
  });

  it("returns an empty list for missing or degenerate geometry", () => {
    expect(regionsFromGeometry(undefined)).toEqual([]);
    expect(regionsFromGeometry({ width: 0, height: 0, blocks: [] })).toEqual([]);
  });

  it("clamps out-of-page blocks into the unit square", () => {
    const geo: PdfPageGeometry = {
      width: 100,
      height: 100,
      blocks: [
        {
          lines: [{ x: -5, y: 110, w: 120, h: 10, text: "overflow" }],
          x: -5,
          yBottom: -10,
          w: 120,
          h: 130,
          lineHeight: 10,
          fontSize: 10,
        },
      ],
    };
    const [r] = regionsFromGeometry(geo);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x).toBeLessThanOrEqual(1);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeLessThanOrEqual(1);
    expect(r.w).toBeLessThanOrEqual(1);
    expect(r.h).toBeLessThanOrEqual(1);
  });
});
