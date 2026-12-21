// Live review renderer for Book & Manga Translation.
//
// Builds the "as it will look" image of a page in the browser while the
// translation is still running: translated text is typeset back at the
// ORIGINAL text locations — speech bubbles (vision models give normalized
// bboxes), paragraph regions (recorded from PDF text geometry / OCR boxes)
// or a translation panel when no positions are known. Pages without any
// image (EPUB/TXT/DOCX…) are typeset as a clean reading page instead.
//
// Everything here is pure canvas work on data the page already carries, so
// the live review works even after the source file is gone (saved library).

import type { BookPage } from "./book-library";
import { isPdf, openPdfDoc } from "./book-extract";

export type LiveViewMode = "translated" | "original" | "both";

export type LiveRender = {
  dataUrl: string;
  /** How the image was produced — useful for the UI to label the view. */
  kind: "bubbles" | "regions" | "image" | "panel" | "text";
};

const PAGE_FONT = `Inter, "Noto Sans", sans-serif`;

/** Decode an image URL/data-URL fully before drawing (data URLs included). */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => (img.naturalWidth ? resolve(img) : reject(new Error("Empty image")));
    img.onerror = () => reject(new Error("Image could not be decoded"));
    img.src = src;
  });
}

// ---------------------------------------------------------------------------
// Page image resolution — stored preview first, then lazy PDF re-render.
// ---------------------------------------------------------------------------
const previewCache = new WeakMap<File, Map<number, string>>();
const docCache = new WeakMap<File, Promise<any>>();

async function cachedDoc(file: File): Promise<any> {
  let cached = docCache.get(file);
  if (!cached) {
    cached = openPdfDoc(file);
    docCache.set(file, cached);
  }
  return cached;
}

async function renderPdfPreview(file: File, pageNumber: number): Promise<string | null> {
  try {
    const perFile = previewCache.get(file) ?? new Map<number, string>();
    const hit = perFile.get(pageNumber);
    if (hit) return hit;
    const { renderPdfPageDataUrl } = await import("./book-extract");
    const doc = await cachedDoc(file);
    const dataUrl = await renderPdfPageDataUrl(doc, pageNumber, 1100, 0.8);
    perFile.set(pageNumber, dataUrl);
    previewCache.set(file, perFile);
    return dataUrl;
  } catch {
    return null;
  }
}

async function resolvePageImage(page: BookPage, file?: File | null): Promise<string | null> {
  if (page.image) return page.image;
  if (file && isPdf(file)) return renderPdfPreview(file, page.index);
  return null;
}

// ---------------------------------------------------------------------------
// Canvas text helpers
// ---------------------------------------------------------------------------

/** Word/character wrap for canvas text (spaces when the language has them). */
function wrapLiveText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }
    const tokens = para.includes(" ") ? para.split(/ +/) : Array.from(para);
    let line = "";
    for (let token of tokens) {
      while (ctx.measureText(token).width > maxWidth && token.length > 1) {
        let fit = token.length;
        while (fit > 1 && ctx.measureText(line + token.slice(0, fit)).width > maxWidth) fit--;
        const head = token.slice(0, fit);
        if (line) {
          lines.push(line);
          line = "";
        }
        if (fit === token.length) {
          line = head;
          token = "";
          break;
        }
        lines.push(head);
        token = token.slice(fit);
      }
      if (!token) continue;
      const candidate = line ? `${line} ${token}` : token;
      if (ctx.measureText(candidate).width <= maxWidth) line = candidate;
      else {
        lines.push(line);
        line = token;
      }
    }
    lines.push(line);
  }
  return lines;
}

type Fitted = { px: number; lines: string[]; lead: number };

/** Shrink-to-fit text inside a pixel box; starts at startPx, never below minPx. */
function fitTextInBox(
  ctx: CanvasRenderingContext2D,
  text: string,
  boxW: number,
  boxH: number,
  startPx: number,
  minPx: number,
): Fitted {
  let px = Math.max(minPx, Math.min(startPx, boxH));
  for (;;) {
    ctx.font = `400 ${px}px ${PAGE_FONT}`;
    const lines = wrapLiveText(ctx, text, boxW);
    const lead = px * 1.26;
    const totalH = lines.length * lead;
    const widest = lines.reduce((m, l) => Math.max(m, ctx.measureText(l).width), 1);
    if ((totalH <= boxH && widest <= boxW) || px <= minPx) return { px, lines, lead };
    px = Math.max(minPx, px * 0.9);
    if (px <= minPx) {
      ctx.font = `400 ${px}px ${PAGE_FONT}`;
      return { px, lines: wrapLiveText(ctx, text, boxW), lead: px * 1.26 };
    }
  }
}

function medianOf(values: number[]): number {
  if (!values.length) return 128;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

type Colors = { patch: string; ink: string };
const FALLBACK_COLORS: Colors = { patch: "#ffffff", ink: "#111111" };

/**
 * Sample the page image around a rect so the covering patch matches the real
 * background (white on ordinary pages, the panel/bubble fill in comics).
 * A coarse grid over the rect + strips just outside gives a robust median.
 */
function sampleColors(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  rect: { x: number; y: number; w: number; h: number },
): Colors {
  if (!W || !H) return FALLBACK_COLORS;
  const clampX = (x: number) => Math.max(0, Math.min(W - 1, Math.round(x)));
  const clampY = (y: number) => Math.max(0, Math.min(H - 1, Math.round(y)));
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const grab = (x: number, y: number) => {
    const d = ctx.getImageData(clampX(x), clampY(y), 1, 1).data;
    rs.push(d[0]);
    gs.push(d[1]);
    bs.push(d[2]);
  };
  const { x, y, w, h } = rect;
  // Strips just above and below the box are most likely pure background.
  for (let i = 0; i <= 8; i++) {
    const gx = x + (w * i) / 8;
    grab(gx, y - h * 0.18);
    grab(gx, y + h * 1.14);
  }
  // Coarse grid inside the box — text ink is a minority, so the median wins.
  for (let r = 0; r <= 4; r++) {
    for (let c = 0; c <= 6; c++) grab(x + (w * c) / 6, y + (h * r) / 4);
  }
  if (!rs.length) return FALLBACK_COLORS;
  const r = medianOf(rs);
  const g = medianOf(gs);
  const b = medianOf(bs);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return { patch: `rgb(${r},${g},${b})`, ink: lum > 140 ? "#111111" : "#f5f5f5" };
}

/** Draw a translated paragraph into one normalized region of the page. */
function drawRegion(
  pageCtx: CanvasRenderingContext2D,
  samplingCtx: CanvasRenderingContext2D,
  W: number,
  H: number,
  region: { x: number; y: number; w: number; h: number; fontSize?: number },
  paragraph: string,
): void {
  if (!paragraph.trim()) return;
  // Generous padding so OCR/PDF boxes never leave ghost ink at the edges.
  const pad = Math.max(3, H * 0.01);
  const rx = Math.max(0, region.x * W - pad);
  const ry = Math.max(0, region.y * H - pad);
  const rw = Math.min(W - rx, region.w * W + pad * 2);
  const rh = Math.min(H - ry, region.h * H + pad * 2);
  if (rw < 6 || rh < 6) return;
  const colors = sampleColors(samplingCtx, W, H, {
    x: region.x * W,
    y: region.y * H,
    w: region.w * W,
    h: region.h * H,
  });
  // Allow the box to grow downward a little (paragraph gaps give room) so
  // longer translations stay readable instead of being crushed.
  const growMax = Math.min(rh * 0.9, H * 0.045);
  let boxH = rh;
  const startPx = region.fontSize
    ? Math.max(7, region.fontSize * H)
    : Math.max(9, Math.min(rh / 2, rw / 8));
  const minPx = Math.max(6, startPx * 0.55);
  pageCtx.save();
  let fitted = fitTextInBox(pageCtx, paragraph, rw - 6, boxH - 4, startPx, minPx);
  const need = fitted.lines.length * fitted.lead + 4;
  if (need > boxH && need <= boxH + growMax) boxH = need;
  else if (need > boxH) fitted = fitTextInBox(pageCtx, paragraph, rw - 6, boxH - 4, minPx, minPx);
  pageCtx.fillStyle = colors.patch;
  pageCtx.beginPath();
  pageCtx.roundRect(rx, ry, rw, boxH, Math.min(rw, boxH) * 0.04);
  pageCtx.fill();
  pageCtx.clip();
  pageCtx.fillStyle = colors.ink;
  pageCtx.textBaseline = "top";
  const lead = fitted.lead;
  let ty = ry + Math.max(0, (boxH - fitted.lines.length * lead) / 2);
  for (const line of fitted.lines) {
    if (ty + fitted.px > ry + boxH + 1) break;
    if (line) pageCtx.fillText(line, rx + 3, ty, rw - 6);
    ty += lead;
  }
  pageCtx.restore();
}

// ---------------------------------------------------------------------------
// Renderers per page shape
// ---------------------------------------------------------------------------

async function drawImageBase(page: BookPage, src: string): Promise<HTMLCanvasElement> {
  const img = await loadImage(src);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  return canvas;
}

/** Manga/comic bubbles: white patch per bubble bbox + fitted translation. */
async function renderBubbles(page: BookPage, src: string): Promise<LiveRender | null> {
  const withBox = (page.bubbles ?? []).filter((b) => b.bbox && b.translation);
  if (!withBox.length) return null;
  const canvas = await drawImageBase(page, src);
  const ctx = canvas.getContext("2d")!;
  const W = canvas.width;
  const H = canvas.height;
  for (const b of withBox) {
    const { x, y, w, h } = b.bbox!;
    const bx = Math.max(0, x * W);
    const by = Math.max(0, y * H);
    const bw = Math.max(8, Math.min(W - bx, w * W));
    const bh = Math.max(8, Math.min(H - by, h * H));
    const colors = sampleColors(ctx, W, H, { x: bx, y: by, w: bw, h: bh });
    ctx.save();
    ctx.fillStyle = colors.patch;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, Math.min(bw, bh) * 0.08);
    ctx.fill();
    ctx.clip();
    const startPx = Math.max(
      10,
      Math.min((bh / Math.max(1, b.translation.split("\n").length)) * 0.9, bw / 6),
    );
    const fitted = fitTextInBox(
      ctx,
      b.translation,
      bw * 0.9,
      bh * 0.94,
      startPx,
      Math.max(8, startPx * 0.5),
    );
    ctx.font = `600 ${fitted.px}px ${PAGE_FONT}`;
    ctx.fillStyle = colors.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let ly = by + bh / 2 - (fitted.lines.length * fitted.lead) / 2 + fitted.lead / 2;
    for (const line of fitted.lines) {
      ctx.fillText(line, bx + bw / 2, ly, bw * 0.92);
      ly += fitted.lead;
    }
    ctx.restore();
  }
  return { dataUrl: canvas.toDataURL("image/jpeg", 0.9), kind: "bubbles" };
}

/** Text-PDF / OCR pages: paragraph overlays at the recorded regions. */
async function renderRegions(page: BookPage, src: string): Promise<LiveRender | null> {
  const regions = page.regions ?? [];
  const paragraphs = page.translated
    .split(/\n{2,}/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!regions.length || !paragraphs.length) return null;
  const canvas = await drawImageBase(page, src);
  const ctx = canvas.getContext("2d")!;
  const sampling = canvas.getContext("2d", { willReadFrequently: true })!;
  for (const [i, region] of regions.entries()) {
    const para = paragraphs[i];
    if (!para) break; // untranslated regions keep the original text
    try {
      drawRegion(ctx, sampling, canvas.width, canvas.height, region, para);
    } catch {
      /* leave this region untouched */
    }
  }
  return { dataUrl: canvas.toDataURL("image/jpeg", 0.9), kind: "regions" };
}

/** Translations but no reliable positions: page art + a panel underneath. */
async function renderPanel(page: BookPage, src: string): Promise<LiveRender> {
  const base = await drawImageBase(page, src);
  const text = page.bubbles?.length
    ? page.bubbles.map((b) => b.translation).join("\n")
    : page.translated;
  const size = Math.round(base.width * 0.021);
  const probe = document.createElement("canvas").getContext("2d")!;
  probe.font = `600 ${size}px ${PAGE_FONT}`;
  const lines = wrapLiveText(probe, text || "", base.width * 0.92);
  const panelH = Math.min(
    base.height * 0.55,
    Math.max(size * 3, lines.length * size * 1.35 + size * 2),
  );
  const out = document.createElement("canvas");
  out.width = base.width;
  out.height = base.height + Math.round(panelH);
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(base, 0, 0);
  ctx.fillStyle = "#111111";
  ctx.font = `600 ${size}px ${PAGE_FONT}`;
  ctx.textBaseline = "top";
  let ty = base.height + size;
  for (const line of lines) {
    if (ty > out.height - size) break;
    ctx.fillText(line, out.width * 0.04, ty);
    ty += size * 1.35;
  }
  return { dataUrl: out.toDataURL("image/jpeg", 0.9), kind: "panel" };
}

/** Imageless pages (EPUB/TXT/DOCX…): typeset a clean reading page. */
async function renderTextPage(page: BookPage, mode: LiveViewMode): Promise<LiveRender> {
  const W = 1000;
  const H = 1414;
  const margin = 88;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  // Heading
  ctx.fillStyle = "#111111";
  ctx.font = `700 30px ${PAGE_FONT}`;
  let y = margin + 10;
  for (const line of wrapLiveText(ctx, page.label, W - margin * 2)) {
    ctx.fillText(line, margin, y);
    y += 40;
  }
  ctx.fillStyle = "#d8d8d8";
  ctx.fillRect(margin, y + 4, W - margin * 2, 2);
  y += 40;

  const originals = (page.source || "").split(/\n{2,}/).filter((t) => t.trim());
  const translated = page.bubbles?.length
    ? page.bubbles.map((b) => b.translation).join("\n\n")
    : page.translated;
  const paras = (mode === "original" ? page.source || "" : translated)
    .split(/\n{2,}/)
    .filter((t) => t.trim());

  const drawParas = (list: string[], color: string, size: number, leading: number) => {
    for (const para of list) {
      ctx.fillStyle = color;
      ctx.font = `400 ${size}px ${PAGE_FONT}`;
      const lines = wrapLiveText(ctx, para.trim(), W - margin * 2);
      for (const line of lines) {
        if (y > H - margin) return false;
        ctx.fillText(line, margin, y, W - margin * 2);
        y += leading;
      }
      y += size * 0.7;
    }
    return true;
  };

  if (mode === "both") {
    // Original in gray above, translation below, alternating per paragraph.
    for (let i = 0; i < Math.max(originals.length, paras.length); i++) {
      if (originals[i]) {
        ctx.fillStyle = "#8a8a8a";
        ctx.font = `400 19px ${PAGE_FONT}`;
        for (const line of wrapLiveText(ctx, originals[i].trim(), W - margin * 2)) {
          if (y > H - margin) break;
          ctx.fillText(line, margin, y);
          y += 26;
        }
        y += 8;
      }
      if (paras[i]) {
        ctx.fillStyle = "#111111";
        ctx.font = `400 22px ${PAGE_FONT}`;
        for (const line of wrapLiveText(ctx, paras[i].trim(), W - margin * 2)) {
          if (y > H - margin) break;
          ctx.fillText(line, margin, y);
          y += 31;
        }
        y += 14;
      }
      if (y > H - margin) break;
    }
  } else {
    drawParas(paras, "#111111", 22, 31);
  }
  if (y <= margin + 60) {
    // Nothing was typeset (page still pending or empty) — say so instead of
    // showing a silently blank reading page.
    ctx.fillStyle = "#b9b9b9";
    ctx.font = `italic 21px ${PAGE_FONT}`;
    ctx.textAlign = "left";
    const note =
      mode === "original"
        ? "No text on this page."
        : "This page has not been translated yet — its text appears here as the translation runs.";
    for (const line of wrapLiveText(ctx, note, W - margin * 2)) {
      ctx.fillText(line, margin, y + 60);
      y += 30;
    }
  }
  // Footer page number
  ctx.fillStyle = "#9a9a9a";
  ctx.font = `400 16px ${PAGE_FONT}`;
  ctx.textAlign = "center";
  ctx.fillText(String(page.index), W / 2, H - 44);
  return { dataUrl: canvas.toDataURL("image/jpeg", 0.92), kind: "text" };
}

/** Decode a rendered data URL back into a canvas (for compositing). */
async function canvasFromDataUrl(dataUrl: string): Promise<HTMLCanvasElement> {
  const img = await loadImage(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext("2d")!.drawImage(img, 0, 0);
  return canvas;
}

/** Side-by-side composite: original on the left, translated on the right. */
async function composeSideBySide(
  originalSrc: string | null,
  translatedCanvas: HTMLCanvasElement,
): Promise<string> {
  const half = 760;
  const scale = half / translatedCanvas.width;
  const tH = Math.round(translatedCanvas.height * scale);
  const labelH = 34;
  const out = document.createElement("canvas");
  out.width = half * 2 + 12;
  out.height = tH + labelH;
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.fillStyle = "#8a8a8a";
  ctx.font = `600 16px ${PAGE_FONT}`;
  ctx.textBaseline = "middle";
  ctx.fillText("Original", 14, labelH / 2);
  ctx.fillText("Translated", half + 26, labelH / 2);
  if (originalSrc) {
    try {
      const img = await loadImage(originalSrc);
      const oScale = half / img.naturalWidth;
      const oH = Math.round(img.naturalHeight * oScale);
      ctx.drawImage(img, 0, labelH + Math.max(0, (tH - oH) / 2), half, oH);
    } catch {
      /* left side stays blank */
    }
  }
  ctx.drawImage(translatedCanvas, half + 12, labelH, half, tH);
  return out.toDataURL("image/jpeg", 0.85);
}

/**
 * Render the live review image for one page.
 * Returns null only when there is nothing to show yet (no source at all).
 */
export async function renderLivePage(
  page: BookPage,
  opts: { mode?: LiveViewMode; file?: File | null } = {},
): Promise<LiveRender | null> {
  const mode = opts.mode ?? "translated";
  if (!page) return null;

  const src = await resolvePageImage(page, opts.file);
  if (mode === "original") {
    if (src) return { dataUrl: src, kind: "image" };
    return renderTextPage(page, "original");
  }

  if (src) {
    // Typeset the translation at the recorded positions for BOTH non-original
    // modes, so "Side by side" composes the original page against the typeset
    // result instead of silently falling back to the untouched page image.
    const bubbles = await renderBubbles(page, src);
    const regions = bubbles ? null : await renderRegions(page, src);
    const placed = bubbles ?? regions;
    if (placed) {
      if (mode === "both") {
        return {
          dataUrl: await composeSideBySide(src, await canvasFromDataUrl(placed.dataUrl)),
          kind: placed.kind,
        };
      }
      return placed;
    }
    if (page.translated || page.bubbles?.length) {
      const panel = await renderPanel(page, src);
      if (mode === "both") {
        return {
          dataUrl: await composeSideBySide(src, await canvasFromDataUrl(panel.dataUrl)),
          kind: "panel",
        };
      }
      return panel;
    }
    return { dataUrl: src, kind: "image" };
  }

  if (!page.source && !page.translated) return null;
  return renderTextPage(page, mode);
}
