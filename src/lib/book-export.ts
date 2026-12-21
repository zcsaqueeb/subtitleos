// Book & manga translation exports.
//
// The headline feature: download the translation back in the SAME format you
// uploaded. A PDF in, a translated PDF out; EPUB in, EPUB out; DOCX in, DOCX
// out; CBZ in, a typeset comic archive out. Everything is produced locally in
// the browser (canvas text layout + pdf-lib / JSZip), so files never leave the
// device and every world script renders via the OS font stack.
import type { BookJob, BookPage } from "./book-library";
import type { PdfPageGeometry, PdfTextBlock } from "./book-extract";
import { isPdf, getPdfGeometry } from "./book-extract";
export type BookExportFormat = "txt" | "md" | "html" | "pdf" | "epub" | "docx" | "cbz" | "fb2";

export type BookExportOptions = {
  /** Include the original text under each translated paragraph. */
  bilingual?: boolean;
  /** Original file, so missing page images can be re-rendered for CBZ/PDF exports. */
  file?: File | null;
  /** Optional custom download name (extension optional — it is added per format). */
  fileName?: string;
  onProgress?: (done: number, total: number) => void;
};

export const BOOK_EXPORT_FORMATS: Array<{
  id: BookExportFormat;
  label: string;
  visualOnly?: boolean;
  hint: string;
}> = [
  { id: "pdf", label: "PDF", hint: "Print-ready pages, any language" },
  { id: "epub", label: "EPUB", hint: "E-reader book with chapters" },
  { id: "docx", label: "DOCX", hint: "Word document" },
  { id: "cbz", label: "CBZ", hint: "Typeset comic archive", visualOnly: true },
  { id: "txt", label: "TXT", hint: "Plain text" },
  { id: "md", label: "Markdown", hint: "Markdown sections" },
  { id: "html", label: "HTML", hint: "Styled web page" },
  { id: "fb2", label: "FB2", hint: "FictionBook XML" },
];

/** Map an uploaded extension to the export format that mirrors it (null = closest default). */
export function originalFormatChoice(sourceFormat?: string): BookExportFormat | null {
  switch ((sourceFormat || "").toLowerCase()) {
    case "pdf":
      return "pdf";
    case "epub":
      return "epub";
    case "docx":
      return "docx";
    case "cbz":
      return "cbz";
    case "txt":
      return "txt";
    case "md":
    case "markdown":
      return "md";
    case "html":
    case "htm":
    case "xhtml":
      return "html";
    case "fb2":
      return "fb2";
    case "rtf":
      return "docx";
    default:
      return null;
  }
}

export function bookFileName(job: Pick<BookJob, "name" | "targetLang">, ext: string) {
  const safe = job.name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "book";
  return `${safe}.${job.targetLang}.${ext}`;
}

/** Strip a typed extension and make the name file-system safe. */
export function sanitizeExportName(raw: string): string {
  const stripped = raw.replace(/\.[a-z0-9]{1,5}$/i, "").trim();
  // Replace unsafe characters (including control characters, which are kept
  // out of the regex for the no-control-regex rule) with underscores.
  let safe = "";
  let lastWasUnsafe = false;
  for (const ch of stripped) {
    const code = ch.charCodeAt(0);
    const unsafe = /[\\/:*?"<>|]/.test(ch) || code < 0x20 || code === 0x7f;
    if (unsafe) {
      if (!lastWasUnsafe) safe += "_";
      lastWasUnsafe = true;
    } else {
      safe += ch;
      lastWasUnsafe = false;
    }
  }
  return safe.replace(/\s+/g, " ").trim();
}

/** The actual download name: the user's rename when set, otherwise the default. */
export function downloadFileName(
  job: Pick<BookJob, "name" | "targetLang">,
  ext: string,
  custom?: string,
): string {
  const safe = sanitizeExportName(custom ?? "");
  return safe ? `${safe}.${ext}` : bookFileName(job, ext);
}

type Bubble = {
  original: string;
  translation: string;
  bbox?: { x: number; y: number; w: number; h: number };
};

function pageText(p: BookPage): string {
  if (p.bubbles?.length) return p.bubbles.map((b) => b.translation).join("\n");
  return p.translated;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
const escapeHtml = escapeXml;

// ---------------------------------------------------------------------------
// TXT / MD / HTML
// ---------------------------------------------------------------------------
function buildTxt(pages: BookPage[], bilingual: boolean): string {
  return pages
    .map((p) => {
      const body = bilingual && p.source ? `${p.source}\n\n— — —\n\n${pageText(p)}` : pageText(p);
      return `${p.label}\n\n${body}`;
    })
    .join("\n\n\n");
}

function buildMd(pages: BookPage[], bilingual: boolean): string {
  return pages
    .map((p) => {
      const body =
        bilingual && p.source
          ? `> ${p.source.split("\n").join("\n> ")}\n\n${pageText(p)}`
          : pageText(p);
      return `## ${p.label}\n\n${body}`;
    })
    .join("\n\n");
}

function buildHtml(job: BookJob, pages: BookPage[], bilingual: boolean): string {
  const rows = pages
    .map(
      (p) =>
        `<section><h2>${escapeHtml(p.label)}</h2>${
          p.bubbles?.length
            ? `<table>${p.bubbles
                .map(
                  (b) =>
                    `<tr><td>${escapeHtml(b.original)}</td><td>${escapeHtml(b.translation)}</td></tr>`,
                )
                .join("")}</table>`
            : bilingual && p.source
              ? `<pre class="orig">${escapeHtml(p.source)}</pre><pre>${escapeHtml(pageText(p))}</pre>`
              : `<pre style="white-space:pre-wrap">${escapeHtml(pageText(p))}</pre>`
        }${p.image ? `<img src="${p.image}" style="max-width:100%" alt="page ${p.index}" />` : ""}</section>`,
    )
    .join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(job.name)} — ${escapeHtml(job.targetLang)}</title><style>body{font-family:system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;line-height:1.6}table{border-collapse:collapse;width:100%}td{border:1px solid #ccc;padding:.5rem;vertical-align:top}section{margin:2rem 0;border-top:1px solid #eee;padding-top:1rem}pre{white-space:pre-wrap;font-family:inherit;margin:.5rem 0}pre.orig{color:#777;font-size:.9em}</style></head><body><h1>${escapeHtml(job.name)}</h1>${rows}</body></html>`;
}

// ---------------------------------------------------------------------------
// PDF — canvas text layout, rasterized into pdf-lib pages. Works for every
// world script (the browser picks the right OS font per glyph).
// ---------------------------------------------------------------------------
const PDF_W = 1240; // A4 @ 150 dpi
const PDF_H = 1754;
const PDF_MARGIN = 96;

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }
    // Word wrap when the language uses spaces; hard character wrap for CJK runs.
    const tokens = para.includes(" ") ? para.split(/ +/) : Array.from(para);
    let line = "";
    const pushLine = () => {
      lines.push(line);
      line = "";
    };
    for (let token of tokens) {
      // Break oversized tokens (long words / CJK sequences) by character.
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
        if (line) pushLine();
        line = token;
      }
    }
    pushLine();
  }
  return lines;
}

type PdfFont = { size: number; weight: string; color: string; leading: number };

async function renderTextPageCanvas(
  body: Array<{ text: string; font: PdfFont }>,
  heading: string,
): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = PDF_W;
  canvas.height = PDF_H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, PDF_W, PDF_H);
  let y = PDF_MARGIN;
  if (heading) {
    ctx.fillStyle = "#111111";
    ctx.font = `700 34px Inter, "Noto Sans", sans-serif`;
    for (const line of wrapCanvasText(ctx, heading, PDF_W - PDF_MARGIN * 2)) {
      ctx.fillText(line, PDF_MARGIN, y);
      y += 44;
    }
    y += 14;
    ctx.fillStyle = "#d0d0d0";
    ctx.fillRect(PDF_MARGIN, y, PDF_W - PDF_MARGIN * 2, 2);
    y += 30;
  }
  const maxWidth = PDF_W - PDF_MARGIN * 2;
  for (const block of body) {
    ctx.fillStyle = block.font.color;
    ctx.font = `${block.font.weight} ${block.font.size}px Inter, "Noto Sans", sans-serif`;
    const lines = wrapCanvasText(ctx, block.text, maxWidth);
    for (const line of lines) {
      if (y > PDF_H - PDF_MARGIN) break;
      ctx.fillText(line, PDF_MARGIN, y);
      y += block.font.leading;
    }
    y += block.font.size * 0.7; // paragraph gap
    if (y > PDF_H - PDF_MARGIN) break;
  }
  return canvas.toDataURL("image/jpeg", 0.92);
}

async function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => (img.naturalWidth ? resolve(img) : reject(new Error("Empty page image")));
    img.onerror = () => reject(new Error("Page image could not be decoded"));
    img.src = src;
  });
}

async function bubblesPageCanvas(
  page: BookPage,
): Promise<{ dataUrl: string; usedBbox: boolean } | null> {
  if (!page.image) return null;
  let img: HTMLImageElement;
  try {
    img = await loadImageElement(page.image);
  } catch {
    return null;
  }
  const draw = () => {
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const withBox = (page.bubbles ?? []).filter((b) => b.bbox && b.translation);
    if (withBox.length) {
      // Typeset: white box over the original bubble, translated text fitted inside.
      for (const b of withBox) {
        const { x, y, w, h } = b.bbox!;
        const bx = x * canvas.width,
          by = y * canvas.height,
          bw = Math.max(8, w * canvas.width),
          bh = Math.max(8, h * canvas.height);
        ctx.save();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, Math.min(bw, bh) * 0.08);
        ctx.fill();
        ctx.clip();
        let size = Math.max(
          10,
          Math.min((bh / Math.max(1, b.translation.split("\n").length)) * 0.9, bw / 6),
        );
        const maxWidth = bw * 0.9;
        let lines: string[] = [];
        for (; size >= 9; size *= 0.92) {
          ctx.font = `600 ${size}px Inter, "Noto Sans", sans-serif`;
          lines = wrapCanvasText(ctx, b.translation, maxWidth);
          const totalH = lines.length * size * 1.18;
          const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
          if (totalH <= bh * 0.94 && widest <= maxWidth) break;
        }
        ctx.font = `600 ${size}px Inter, "Noto Sans", sans-serif`;
        ctx.fillStyle = "#111111";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const totalH = lines.length * size * 1.18;
        let ly = by + bh / 2 - totalH / 2 + (size * 1.18) / 2;
        for (const line of lines) {
          ctx.fillText(line, bx + bw / 2, ly, maxWidth);
          ly += size * 1.18;
        }
        ctx.restore();
      }
      return { dataUrl: canvas.toDataURL("image/jpeg", 0.9), usedBbox: true };
    }
    // No reliable boxes: keep the page art and add a translation panel below.
    const panelH = Math.max(
      140,
      Math.min(canvas.height * 0.4, (page.bubbles?.length ?? 1) * 56 + 80),
    );
    const out = document.createElement("canvas");
    out.width = canvas.width;
    out.height = canvas.height + panelH;
    const octx = out.getContext("2d")!;
    octx.fillStyle = "#ffffff";
    octx.fillRect(0, 0, out.width, out.height);
    octx.drawImage(canvas, 0, 0);
    octx.fillStyle = "#111111";
    octx.font = `600 ${Math.round(out.width * 0.022)}px Inter, "Noto Sans", sans-serif`;
    octx.textAlign = "left";
    octx.textBaseline = "top";
    const inner = out.width * 0.92;
    let ty = canvas.height + 24;
    const size = Math.round(out.width * 0.022);
    octx.font = `600 ${size}px Inter, "Noto Sans", sans-serif`;
    for (const b of page.bubbles ?? []) {
      for (const line of wrapCanvasText(octx, b.translation, inner)) {
        if (ty > out.height - size)
          return { dataUrl: out.toDataURL("image/jpeg", 0.9), usedBbox: false };
        octx.fillText(line, out.width * 0.04, ty);
        ty += size * 1.3;
      }
      ty += size * 0.5;
    }
    return { dataUrl: out.toDataURL("image/jpeg", 0.9), usedBbox: false };
  };
  return draw();
}

async function dataUrlToBytes(dataUrl: string): Promise<Uint8Array> {
  const resp = await fetch(dataUrl);
  return new Uint8Array(await resp.arrayBuffer());
}

// ---------------------------------------------------------------------------
// PDF overlay — typeset the translation onto the ORIGINAL pages.
//
// Text-PDF uploads keep their exact layout, images, headers and styling;
// only each paragraph's text is replaced: the original block is covered with
// a background patch and the translated paragraph is drawn into the same
// box (auto-fit font, slight downward growth allowed between paragraphs).
// ---------------------------------------------------------------------------
const OVERLAY_SCALE = 2; // canvas pixels per PDF unit
const OVERLAY_PAD = 1.5; // PDF units of padding around each block

type OverlayColors = { patch: string; ink: string };

const DEFAULT_OVERLAY_COLORS: OverlayColors = { patch: "#ffffff", ink: "#111111" };

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

/**
 * Sample the page background right around a text block (inter-line gap and
 * the strips just above/below the block) so the covering patch matches the
 * real background — white on ordinary pages, the band color inside colored
 * headers, etc. Text ink flips light/dark against the patch.
 */
function sampleOverlayColors(
  samplingCtx: CanvasRenderingContext2D,
  pageW: number,
  pageH: number,
  block: PdfTextBlock,
): OverlayColors {
  const W = samplingCtx.canvas.width;
  const H = samplingCtx.canvas.height;
  if (!W || !H) return DEFAULT_OVERLAY_COLORS;
  const sx = W / pageW;
  const sy = H / pageH;
  const px = (x: number) => Math.max(0, Math.min(W - 1, Math.round(x * sx)));
  const py = (y: number) => Math.max(0, Math.min(H - 1, Math.round((pageH - y) * sy)));
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const strip = (y0: number, y1: number) => {
    let a = py(y0);
    let b = py(y1);
    if (b < a) [a, b] = [b, a];
    if (b - a < 1) return;
    const Y = Math.round((a + b) / 2);
    for (let i = 0; i <= 24; i++) {
      const X = px(block.x + (block.w * i) / 24);
      const d = samplingCtx.getImageData(X, Y, 1, 1).data;
      rs.push(d[0]);
      gs.push(d[1]);
      bs.push(d[2]);
    }
  };
  // Cleanest signal: the background band between the first two wrapped lines.
  if (block.lines.length >= 2) {
    const l1 = block.lines[0];
    const l2 = block.lines[1];
    const gapTop = l2.y + l2.h * 0.84;
    const gapBottom = l1.y - l1.h * 0.34;
    if (gapBottom > gapTop) {
      const mid = (gapTop + gapBottom) / 2;
      strip(mid - 1, mid + 1);
    }
  }
  const top = block.yBottom + block.h;
  strip(top + 1, top + 4); // just above the block
  strip(block.yBottom - 4, block.yBottom - 1); // just below the block
  if (!rs.length) return DEFAULT_OVERLAY_COLORS;
  const r = medianOf(rs);
  const g = medianOf(gs);
  const b = medianOf(bs);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return {
    patch: `rgb(${r},${g},${b})`,
    ink: lum > 140 ? "#111111" : "#f5f5f5",
  };
}

async function typesetBlockOnPage(
  pdfDoc: import("pdf-lib").PDFDocument,
  page: import("pdf-lib").PDFPage,
  block: PdfTextBlock,
  paragraph: string,
  colors: OverlayColors = DEFAULT_OVERLAY_COLORS,
): Promise<void> {
  const boxW = block.w + OVERLAY_PAD * 2;
  const baseBoxH = block.h + OVERLAY_PAD * 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(boxW * OVERLAY_SCALE));
  const ctx = canvas.getContext("2d")!;
  const setFont = (px: number) => {
    ctx.font = `400 ${px}px Inter, "Noto Sans", sans-serif`;
  };
  const wrapAt = (px: number) => {
    setFont(px);
    return wrapCanvasText(ctx, paragraph, canvas.width - 6);
  };

  // Fit the paragraph: start at the original font size, allow the box to
  // grow downward (paragraph gaps give room), then shrink as a last resort.
  const startPx = Math.max(7, block.fontSize * OVERLAY_SCALE * 0.96);
  const minPx = Math.max(5, block.fontSize * OVERLAY_SCALE * 0.55);
  const growMax = Math.max(baseBoxH * 0.8, block.lineHeight * 3.2) * OVERLAY_SCALE;
  let fontPx = startPx;
  let lines = wrapAt(fontPx);
  let boxH = baseBoxH * OVERLAY_SCALE;
  for (;;) {
    const need = lines.length * fontPx * 1.32 + 4;
    if (need <= boxH) break;
    if (need <= baseBoxH * OVERLAY_SCALE + growMax) {
      boxH = need;
      break;
    }
    if (fontPx <= minPx) {
      boxH = Math.max(boxH, need);
      break;
    }
    fontPx *= 0.93;
    lines = wrapAt(fontPx);
  }
  canvas.height = Math.max(1, Math.ceil(boxH));
  // Resizing the canvas resets the context — re-apply state before drawing.
  ctx.fillStyle = colors.patch; // cover the original text
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  setFont(fontPx);
  ctx.fillStyle = colors.ink;
  ctx.textBaseline = "top";
  const lead = fontPx * 1.32;
  let ty = (boxH - lines.length * lead) / 2;
  for (const line of lines) {
    if (ty + fontPx > boxH + 1) break;
    if (line) ctx.fillText(line, 4, ty);
    ty += lead;
  }
  const img = await pdfDoc.embedJpg(await dataUrlToBytes(canvas.toDataURL("image/jpeg", 0.95)));
  const drawH = canvas.height / OVERLAY_SCALE;
  const grew = drawH > baseBoxH;
  page.drawImage(img, {
    x: block.x - OVERLAY_PAD,
    y: block.yBottom - OVERLAY_PAD - (grew ? drawH - baseBoxH : 0),
    width: boxW,
    height: drawH,
  });
}

async function buildPdfOverlay(
  pdfBytes: Uint8Array,
  pages: BookPage[],
  geoPages: PdfPageGeometry[],
  opts: BookExportOptions,
  jobName: string,
): Promise<Blob | null> {
  const { PDFDocument } = await import("pdf-lib");
  let pdfDoc: import("pdf-lib").PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  } catch {
    return null;
  }
  pdfDoc.setTitle(`${jobName}`);
  pdfDoc.setProducer("SubtitleOS Book Translation");
  const pageCount = pdfDoc.getPageCount();
  // One pdfjs document + one low-res render per page → background color
  // sampling for the covering patches.
  let pdfjsDoc: Awaited<ReturnType<typeof import("./book-extract").openPdfDoc>> | null = null;
  let renderPage: typeof import("./book-extract").renderPdfPageDataUrl | null = null;
  try {
    const extract = await import("./book-extract");
    pdfjsDoc = await extract.openPdfDoc(opts.file!);
    renderPage = extract.renderPdfPageDataUrl;
  } catch {
    pdfjsDoc = null;
    renderPage = null;
  }
  for (const p of pages) {
    opts.onProgress?.(Math.min(p.index - 1, pageCount), pageCount);
    const pageIndex = p.index - 1;
    if (pageIndex < 0 || pageIndex >= pageCount) continue;
    const paragraphs = pageText(p)
      .split(/\n{2,}/)
      .map((t) => t.trim())
      .filter(Boolean);
    const geo = geoPages[pageIndex];
    if (!geo || !paragraphs.length) continue;
    const page = pdfDoc.getPage(pageIndex);
    const { width: pageW, height: pageH } = page.getSize();
    // Render this page once for background sampling (falls back to white).
    let samplingCtx: CanvasRenderingContext2D | null = null;
    if (pdfjsDoc && renderPage) {
      try {
        const dataUrl = await renderPage(pdfjsDoc, p.index, 900, 0.8);
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error("render decode failed"));
          img.src = dataUrl;
        });
        const cvs = document.createElement("canvas");
        cvs.width = img.naturalWidth;
        cvs.height = img.naturalHeight;
        samplingCtx = cvs.getContext("2d", { willReadFrequently: true })!;
        samplingCtx.drawImage(img, 0, 0);
      } catch {
        samplingCtx = null;
      }
    }
    for (const [j, block] of geo.blocks.entries()) {
      const para = paragraphs[j];
      if (!para) continue; // untranslated block keeps its original text
      const colors = samplingCtx
        ? sampleOverlayColors(samplingCtx, pageW, pageH, block)
        : DEFAULT_OVERLAY_COLORS;
      try {
        await typesetBlockOnPage(pdfDoc, page, block, para, colors);
      } catch {
        /* leave this block untouched */
      }
    }
  }
  opts.onProgress?.(pageCount, pageCount);
  const bytes = await pdfDoc.save();
  return new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
}

async function buildPdf(job: BookJob, pages: BookPage[], opts: BookExportOptions): Promise<Blob> {
  const bilingual = !!opts.bilingual;
  // Layout-preserving overlay for text-PDF uploads: the original pages are
  // kept pixel-identical and only the text is swapped. (Bilingual mode falls
  // back to the re-typeset layout below, which shows both languages.)
  if (job.kind === "text" && !bilingual && opts.file && isPdf(opts.file) && pages.length) {
    const geo = getPdfGeometry(opts.file);
    if (geo?.length) {
      try {
        const bytes = new Uint8Array(await opts.file.arrayBuffer());
        const overlay = await buildPdfOverlay(bytes, pages, geo, opts, job.name);
        if (overlay) return overlay;
      } catch {
        /* fall through to the re-typeset PDF */
      }
    }
  }
  const { PDFDocument } = await import("pdf-lib");
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`${job.name} (${job.targetLang})`);
  pdfDoc.setProducer("SubtitleOS Book Translation");
  for (const [i, p] of pages.entries()) {
    opts.onProgress?.(i, pages.length);
    if (job.kind === "visual") {
      const rendered = await bubblesPageCanvas(p);
      if (rendered) {
        const img = await pdfDoc.embedJpg(await dataUrlToBytes(rendered.dataUrl));
        const page = pdfDoc.addPage([PDF_W, PDF_H]);
        const scale = Math.min(PDF_W / img.width, PDF_H / img.height);
        page.drawImage(img, {
          x: (PDF_W - img.width * scale) / 2,
          y: (PDF_H - img.height * scale) / 2,
          width: img.width * scale,
          height: img.height * scale,
        });
        continue;
      }
    }
    // Text layout. One source page may flow onto multiple PDF pages.
    const blocks: Array<{ text: string; font: PdfFont }> = [];
    if (bilingual && p.source)
      blocks.push({
        text: p.source,
        font: { size: 22, weight: "400", color: "#707070", leading: 32 },
      });
    const translated = pageText(p);
    if (translated)
      blocks.push({
        text: translated,
        font: { size: 26, weight: "400", color: "#111111", leading: 40 },
      });
    // Split long pages into flowable slices at paragraph boundaries.
    const perPageChars = 3400;
    const slices: Array<{ label: string; body: Array<{ text: string; font: PdfFont }> }> = [];
    let current: Array<{ text: string; font: PdfFont }> = [];
    let count = 0;
    for (const b of blocks) {
      const paras = b.text.split("\n\n");
      for (const para of paras) {
        if (current.length && count + para.length > perPageChars) {
          slices.push({ label: p.label, body: current });
          current = [];
          count = 0;
        }
        current.push({ ...b, text: para });
        count += para.length;
      }
    }
    if (current.length || !slices.length) slices.push({ label: p.label, body: current });
    for (const [si, slice] of slices.entries()) {
      const dataUrl = await renderTextPageCanvas(
        slice.body,
        slice.label + (slices.length > 1 ? ` (${si + 1}/${slices.length})` : ""),
      );
      const img = await pdfDoc.embedJpg(await dataUrlToBytes(dataUrl));
      const page = pdfDoc.addPage([PDF_W, PDF_H]);
      page.drawImage(img, { x: 0, y: 0, width: PDF_W, height: PDF_H });
    }
  }
  opts.onProgress?.(pages.length, pages.length);
  const bytes = await pdfDoc.save();
  return new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
}

// ---------------------------------------------------------------------------
// EPUB
// ---------------------------------------------------------------------------
async function buildEpub(job: BookJob, pages: BookPage[], bilingual: boolean): Promise<Blob> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
  );
  const chapters = pages.map((p, i) => {
    const paras = pageText(p)
      .split(/\n{2,}/)
      .filter((t) => t.trim());
    const orig =
      bilingual && p.source
        ? p.source
            .split(/\n{2,}/)
            .map((t) => `<p class="orig">${escapeXml(t.trim())}</p>`)
            .join("\n")
        : "";
    return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escapeXml(job.targetLang)}"><head><title>${escapeXml(p.label)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body><h2>${escapeXml(p.label)}</h2>${orig}${paras
      .map((t) => `<p>${escapeXml(t.trim())}</p>`)
      .join("\n")}</body></html>`;
  });
  chapters.forEach((html, i) => zip.file(`OEBPS/chapter${i + 1}.xhtml`, html));
  zip.file(
    "OEBPS/style.css",
    `body{font-family:serif;line-height:1.6;margin:1em}h2{font-family:sans-serif;font-size:1.1em}p{margin:.6em 0;text-indent:1.2em}p.orig{color:#777;font-size:.9em;text-indent:0}`,
  );
  zip.file(
    "OEBPS/nav.xhtml",
    `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc" id="toc"><h1>Contents</h1><ol>${pages
      .map((p, i) => `<li><a href="chapter${i + 1}.xhtml">${escapeXml(p.label)}</a></li>`)
      .join("")}</ol></nav></body></html>`,
  );
  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${escapeXml(job.targetLang)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:${job.id}</dc:identifier>
    <dc:title>${escapeXml(job.name)}</dc:title>
    <dc:language>${escapeXml(job.targetLang)}</dc:language>
    <dc:creator>SubtitleOS</dc:creator>
    <meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, "Z")}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="style.css" media-type="text/css"/>
    ${pages.map((_, i) => `<item id="ch${i + 1}" href="chapter${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join("\n    ")}
  </manifest>
  <spine>${pages.map((_, i) => `<itemref idref="ch${i + 1}"/>`).join("")}</spine>
</package>`,
  );
  return zip.generateAsync({ type: "blob", mimeType: "application/epub+zip" });
}

// ---------------------------------------------------------------------------
// DOCX (minimal OOXML package — opens in Word/LibreOffice/Google Docs)
// ---------------------------------------------------------------------------
async function buildDocx(job: BookJob, pages: BookPage[], bilingual: boolean): Promise<Blob> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/styles.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:spacing w:before="360" w:after="160"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Original"><w:name w:val="Original"/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:color w:val="808080"/><w:sz w:val="20"/></w:rPr></w:style>
</w:styles>`,
  );
  const para = (text: string, style?: string) =>
    `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
  const body = pages
    .map((p) => {
      const parts = [para(p.label, "Heading1")];
      if (bilingual && p.source)
        p.source.split(/\n{2,}/).forEach((t) => t.trim() && parts.push(para(t.trim(), "Original")));
      pageText(p)
        .split(/\n{2,}/)
        .forEach((t) => t.trim() && parts.push(para(t.trim())));
      return parts.join("\n");
    })
    .join("\n");
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`,
  );
  return zip.generateAsync({
    type: "blob",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

// ---------------------------------------------------------------------------
// FB2
// ---------------------------------------------------------------------------
function buildFb2(job: BookJob, pages: BookPage[], bilingual: boolean): Blob {
  const sections = pages
    .map((p) => {
      const orig =
        bilingual && p.source
          ? p.source
              .split(/\n{2,}/)
              .map((t) => `<p>${escapeXml(t.trim())}</p>`)
              .join("")
          : "";
      return `<section><title><p>${escapeXml(p.label)}</p></title>${orig}${pageText(p)
        .split(/\n{2,}/)
        .map((t) => t.trim() && `<p>${escapeXml(t)}</p>`)
        .filter(Boolean)
        .join("")}</section>`;
    })
    .join("\n");
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><book-title>${escapeXml(job.name)}</book-title><lang>${escapeXml(job.targetLang)}</lang></title-info></description>
<body>${sections}</body>
</FictionBook>`;
  return new Blob([xml], { type: "application/x-fictionbook+xml" });
}

// ---------------------------------------------------------------------------
// CBZ — rebuild the comic archive with translations typeset onto the pages.
// ---------------------------------------------------------------------------
async function buildCbz(job: BookJob, pages: BookPage[], opts: BookExportOptions): Promise<Blob> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const [i, p] of pages.entries()) {
    opts.onProgress?.(i, pages.length);
    let dataUrl = p.image;
    if (!dataUrl && opts.file && job.kind === "visual") {
      try {
        const { renderVisualPage } = await import("./book-extract");
        dataUrl = (await renderVisualPage(opts.file, p.index)).dataUrl;
        p.image = dataUrl;
      } catch {
        /* keep going without this page image */
      }
    }
    if (dataUrl) {
      const rendered = await bubblesPageCanvas({ ...p, image: dataUrl });
      if (rendered) {
        const bytes = await dataUrlToBytes(rendered.dataUrl);
        zip.file(`page-${String(p.index).padStart(3, "0")}.jpg`, bytes);
        continue;
      }
    }
    // Fallback: a text page for anything that could not be composited.
    const text = `## ${p.label}\n\n${pageText(p) || p.source || ""}`;
    zip.file(`page-${String(p.index).padStart(3, "0")}.txt`, text);
  }
  zip.file(
    "ComicInfo.xml",
    `<?xml version="1.0" encoding="utf-8"?>
<ComicInfo><Title>${escapeXml(job.name)}</Title><LanguageISO>${escapeXml(job.targetLang)}</LanguageISO><Translator>SubtitleOS</Translator></ComicInfo>`,
  );
  return zip.generateAsync({ type: "blob", mimeType: "application/vnd.comicbook+zip" });
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------
export async function buildBookFile(
  job: BookJob,
  format: BookExportFormat,
  opts: BookExportOptions = {},
): Promise<{ blob: Blob; filename: string }> {
  const pages = job.pages.filter((p) => p.status === "done" || p.translated || p.bubbles?.length);
  const bilingual = !!opts.bilingual;
  let blob: Blob;
  switch (format) {
    case "pdf":
      blob = await buildPdf(job, pages, opts);
      break;
    case "epub":
      blob = await buildEpub(job, pages, bilingual);
      break;
    case "docx":
      blob = await buildDocx(job, pages, bilingual);
      break;
    case "cbz":
      blob = await buildCbz(job, pages, opts);
      break;
    case "html":
      blob = new Blob([buildHtml(job, pages, bilingual)], { type: "text/html;charset=utf-8" });
      break;
    case "md":
      blob = new Blob([buildMd(pages, bilingual)], { type: "text/markdown;charset=utf-8" });
      break;
    case "fb2":
      blob = buildFb2(job, pages, bilingual);
      break;
    default:
      blob = new Blob([buildTxt(pages, bilingual)], { type: "text/plain;charset=utf-8" });
  }
  return { blob, filename: downloadFileName(job, format, opts.fileName) };
}

export async function downloadBook(
  job: BookJob,
  format: BookExportFormat,
  opts: BookExportOptions = {},
): Promise<void> {
  const { blob, filename } = await buildBookFile(job, format, opts);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
