// Client-side book/comic file parsing: PDF text extraction, page rendering
// for visual (manga) mode, EPUB chapter extraction and plain text. Runs fully
// in the browser — files are never uploaded for storage.
import * as pako from "pako";
import type { BookTextRegion } from "./book-library";

export type ExtractedPage = {
  label: string;
  text: string;
  /** Compact page preview (scanned pages OCR'd from images) for the live review. */
  image?: string;
  /** Normalized original text locations, when the page has geometry. */
  regions?: BookTextRegion[];
};

export type ExtractedBook = {
  kind: "text" | "visual";
  pages: ExtractedPage[];
};

const MAX_PAGES = 500;

/** Upper bound for OCR runs (scanned PDFs). OCR is ~2-5 s per page, so this
 * keeps the one-shot extraction from stalling for half an hour; the message
 * tells the user how many pages were read. */
export const MAX_OCR_PAGES = 150;

let pdfjsPromise: Promise<any> | null = null;
async function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const pdfjs = await import("pdfjs-dist");
      const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      return pdfjs;
    })();
  }
  return pdfjsPromise;
}

export function isPdf(file: File) {
  return /\.pdf$/i.test(file.name) || file.type === "application/pdf";
}
export function isEpub(file: File) {
  return /\.epub$/i.test(file.name) || file.type === "application/epub+zip";
}
export function isDocx(file: File) {
  return (
    /\.docx$/i.test(file.name) ||
    file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
}
export function isCbz(file: File) {
  return /\.cbz$/i.test(file.name) || file.type === "application/vnd.comicbook+zip";
}
export function isFb2(file: File) {
  return /\.fb2$/i.test(file.name) || file.type === "application/x-fictionbook+xml";
}
export function isHtml(file: File) {
  return /\.x?html?$/i.test(file.name) || /^text\/html$/i.test(file.type);
}
export function isRtf(file: File) {
  return /\.rtf$/i.test(file.name) || /^application\/rtf$/i.test(file.type);
}

/** Every extension the Book & Manga translator can open. */
export const BOOK_ACCEPT =
  ".pdf,.epub,.docx,.cbz,.fb2,.txt,.md,.html,.htm,.rtf," +
  "application/pdf,application/epub+zip," +
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document," +
  "application/vnd.comicbook+zip,application/x-fictionbook+xml,text/plain,text/html";

export function isSupportedBook(file: File) {
  return (
    isPdf(file) ||
    isEpub(file) ||
    isDocx(file) ||
    isCbz(file) ||
    isFb2(file) ||
    isHtml(file) ||
    isRtf(file) ||
    /\.(txt|md)$/i.test(file.name)
  );
}

/** Original file extension (without dot) — used for "download back in the same format". */
export function sourceFormatOf(file: File | null | undefined): string {
  if (!file) return "txt";
  const m = file.name.toLowerCase().match(/\.([a-z0-9]+)$/);
  if (m) return m[1];
  if (isPdf(file)) return "pdf";
  if (isEpub(file)) return "epub";
  if (isDocx(file)) return "docx";
  if (isCbz(file)) return "cbz";
  return "txt";
}

// ---------------------------------------------------------------------------
// DOCX (Word) — word/document.xml paragraphs, chunked like plain text.
// ---------------------------------------------------------------------------
const CHUNK_CHARS = 2500;
const CHUNK_PARAS = 20;

function chunkParagraphs(paragraphs: Array<{ label?: string; text: string }>): ExtractedBook {
  const pages: ExtractedBook["pages"] = [];
  let buf: string[] = [];
  let label = "";
  let chars = 0;
  const flush = () => {
    const text = buf.join("\n\n").trim();
    if (text) pages.push({ label: label || `Section ${pages.length + 1}`, text });
    buf = [];
    chars = 0;
    label = "";
  };
  for (const p of paragraphs) {
    if (p.label) flush();
    if (buf.length && (chars + p.text.length > CHUNK_CHARS || buf.length >= CHUNK_PARAS)) flush();
    if (!buf.length && p.label) label = p.label;
    buf.push(p.text);
    chars += p.text.length;
  }
  flush();
  return { kind: "text", pages: pages.slice(0, MAX_PAGES) };
}

export async function extractDocx(file: File): Promise<ExtractedBook> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const docFile = zip.file("word/document.xml");
  if (!docFile) throw new Error("This DOCX has no word/document.xml — is it a real Word file?");
  const xml = new TextDecoder("utf-8").decode(
    gunzipIfDeflate(new Uint8Array(await docFile.async("arraybuffer"))),
  );
  const dom = new DOMParser().parseFromString(xml, "application/xml");
  const paragraphs: Array<{ label?: string; text: string }> = [];
  for (const p of Array.from(dom.getElementsByTagName("w:p"))) {
    let text = "";
    for (const node of p.getElementsByTagName("w:t")) text += node.textContent ?? "";
    for (const br of p.getElementsByTagName("w:br")) {
      if ((br.getAttribute("w:type") ?? "") === "page") text += "\n\n";
    }
    text = text
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!text) continue;
    const style = p.getElementsByTagName("w:pStyle")[0]?.getAttribute("w:val")?.toLowerCase() ?? "";
    const heading = /^(title|heading ?\d|tocheading|subtitle)$/.test(style)
      ? text.slice(0, 60)
      : undefined;
    paragraphs.push({ label: heading, text });
  }
  if (!paragraphs.length) throw new Error("No readable text found in this DOCX.");
  return chunkParagraphs(paragraphs);
}

// ---------------------------------------------------------------------------
// FB2 (FictionBook) — sections become pages.
// ---------------------------------------------------------------------------
export async function extractFb2(file: File): Promise<ExtractedBook> {
  const raw = await file.text();
  const dom = new DOMParser().parseFromString(raw, "application/xml");
  const bodies = Array.from(dom.getElementsByTagName("body")).filter(
    (b) => (b.getAttribute("name") ?? "main") === "main",
  );
  const pages: ExtractedBook["pages"] = [];
  const walk = (section: Element, depth: number) => {
    const title = Array.from(section.children)
      .find((c) => c.localName === "title")
      ?.textContent?.trim()
      .replace(/\s+/g, " ")
      .slice(0, 60);
    const paras: string[] = [];
    for (const child of Array.from(section.children)) {
      if (child.localName === "title") continue;
      if (child.localName === "section") {
        walk(child, depth + 1);
        continue;
      }
      const text = (child.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text) paras.push(text);
    }
    if (paras.length)
      pages.push({ label: title || `Section ${pages.length + 1}`, text: paras.join("\n\n") });
  };
  for (const body of bodies) {
    for (const child of Array.from(body.children)) {
      if (child.localName === "section") walk(child, 0);
      else {
        const text = (child.textContent ?? "").trim();
        if (text) pages.push({ label: `Section ${pages.length + 1}`, text });
      }
    }
  }
  if (!pages.length) throw new Error("No readable text found in this FB2 file.");
  return { kind: "text", pages: pages.slice(0, MAX_PAGES) };
}

// ---------------------------------------------------------------------------
// HTML & RTF
// ---------------------------------------------------------------------------
export async function extractHtml(file: File): Promise<ExtractedBook> {
  const raw = await file.text();
  const text = stripHtml(raw);
  if (!text) throw new Error("No readable text found in this HTML file.");
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return chunkParagraphs([{ label: titleMatch?.[1]?.trim().slice(0, 60) || undefined, text }]);
}

/** Minimal RTF de-formatter: control words out, \'hh escapes decoded. */
function rtfToText(rtf: string): string {
  let out = "";
  let i = 0;
  let depth = 0;
  let parblank = 0;
  while (i < rtf.length) {
    const c = rtf[i];
    if (c === "{") {
      depth++;
      i++;
    } else if (c === "}") {
      depth = Math.max(0, depth - 1);
      i++;
    } else if (c === "\\") {
      const m = rtf.slice(i).match(/^\\([a-z]+)(-?\d+)? ?/i);
      if (m) {
        const word = m[1].toLowerCase();
        if (word === "par") out += "\n";
        else if (word === "line") out += "\n";
        else if (word === "page") out += "\n\n";
        else if (word === "tab") out += "\t";
        else if (word === "emdash") out += "\u2014";
        else if (word === "endash") out += "\u2013";
        else if (word === "quote") out += '"';
        else if (word === "lquote") out += "\u2018";
        else if (word === "rquote") out += "\u2019";
        else if (word === "ldblquote") out += "\u201C";
        else if (word === "rdblquote") out += "\u201D";
        else if (word === "bullet") out += "\u2022";
        i += m[0].length;
      } else if (/^\\'([0-9a-f]{2})/i.test(rtf.slice(i))) {
        out += String.fromCharCode(parseInt(rtf.slice(i + 2, i + 4), 16));
        i += 4;
      } else if (/^\\\*/.test(rtf.slice(i))) {
        // \* destination — skip the whole group
        let d = 0;
        let j = i + 2;
        for (; j < rtf.length; j++) {
          if (rtf[j] === "{") d++;
          else if (rtf[j] === "}") {
            if (d === 0) break;
            d--;
          }
        }
        i = j + 1;
      } else if (/^\\[{}\\]/.test(rtf.slice(i))) {
        out += rtf[i + 1];
        i += 2;
      } else {
        i += 2; // unknown control symbol
      }
    } else {
      if (c === "\r" || c === "\n") {
        parblank++;
        i++;
      } else if (c === "\t") {
        out += "\t";
        i++;
      } else {
        if (parblank > 1 && !out.endsWith("\n\n")) out += "\n";
        parblank = 0;
        out += c;
        i++;
      }
    }
  }
  return out
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

export async function extractRtf(file: File): Promise<ExtractedBook> {
  const text = rtfToText(await file.text());
  if (!text) throw new Error("No readable text found in this RTF file.");
  return chunkParagraphs([{ text }]);
}

// ---------------------------------------------------------------------------
// CBZ (comic book zip) — visual mode, images extracted lazily per page.
// ---------------------------------------------------------------------------
const IMAGE_RX = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
type JSZipType = InstanceType<typeof import("jszip")>;
const cbzCache = new WeakMap<File, Promise<JSZipType>>();

async function getCbzZip(file: File): Promise<JSZipType> {
  let cached = cbzCache.get(file);
  if (!cached) {
    cached = (async () => {
      const { default: JSZip } = await import("jszip");
      return JSZip.loadAsync(await file.arrayBuffer());
    })();
    cbzCache.set(file, cached);
  }
  return cached;
}

export async function cbzEntries(file: File): Promise<string[]> {
  const zip = await getCbzZip(file);
  return Object.keys(zip.files)
    .filter((n) => IMAGE_RX.test(n) && !/__MACOSX/.test(n))
    .sort((a, b) => {
      const na = Number(a.replace(/\D+/g, "")) || 0;
      const nb = Number(b.replace(/\D+/g, "")) || 0;
      return na && nb && na !== nb ? na - nb : a.localeCompare(b, undefined, { numeric: true });
    })
    .slice(0, MAX_PAGES);
}

/** Render one CBZ page to a JPEG data URL (visual / manga mode). */
export async function renderCbzPageImage(
  file: File,
  pageNumber: number,
  maxWidth = 1400,
  quality = 0.85,
): Promise<{ dataUrl: string; text: string }> {
  const zip = await getCbzZip(file);
  const entries = await cbzEntries(file);
  const entry = zip.file(entries[pageNumber - 1] ?? "");
  if (!entry) throw new Error(`Page ${pageNumber} is missing from this comic archive.`);
  const blob = new Blob([await entry.async("arraybuffer")]);
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(2.2, Math.max(1, maxWidth / bitmap.width));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { dataUrl: canvas.toDataURL("image/jpeg", quality), text: "" };
}

/** Total renderable pages for any visual-mode source. */
export async function visualPageCount(file: File): Promise<number> {
  if (isCbz(file)) return (await cbzEntries(file)).length;
  return pdfPageCount(file);
}

/** Render one page image from any visual-mode source (PDF or CBZ). */
export async function renderVisualPage(file: File, pageNumber: number) {
  if (isCbz(file)) return renderCbzPageImage(file, pageNumber);
  return renderPdfPageImage(file, pageNumber);
}

// ---------------------------------------------------------------------------
// PDF text geometry — line boxes + paragraph blocks in PDF user space
// (origin bottom-left, y grows upward). Recorded while extracting so the
// PDF export can typeset translations onto the ORIGINAL pages (layout,
// images and styling untouched; only the text is replaced).
// ---------------------------------------------------------------------------
export type PdfTextLine = {
  x: number; // left edge
  y: number; // baseline (from bottom)
  w: number; // width
  h: number; // font height ≈ font size
  text: string;
};

export type PdfTextBlock = {
  lines: PdfTextLine[];
  x: number; // bbox left
  yBottom: number; // bbox bottom (from bottom)
  w: number; // bbox width
  h: number; // bbox height
  lineHeight: number; // median font height of the block's lines
  fontSize: number;
};

export type PdfPageGeometry = { width: number; height: number; blocks: PdfTextBlock[] };

const pdfGeometryStore = new WeakMap<File, PdfPageGeometry[]>();

/** Geometry recorded by the last extractPdfText() run for this file, if any. */
export function getPdfGeometry(file: File | null | undefined): PdfPageGeometry[] | undefined {
  if (!file) return undefined;
  const geo = pdfGeometryStore.get(file);
  return geo && geo.length ? geo : undefined;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Record page geometry for a file (used by the OCR path for scanned PDFs). */
export function storePdfGeometry(file: File, geometry: PdfPageGeometry[]): void {
  if (geometry.length) pdfGeometryStore.set(file, geometry);
}

/**
 * Group raw text lines (already sorted top→bottom, same visual line) into
 * paragraph-like blocks: a new block starts when the vertical gap jumps, the
 * font size changes significantly, or the line sits in a different column.
 * Exported for tests.
 */
export function groupPdfLinesIntoBlocks(rawLines: PdfTextLine[]): PdfTextBlock[] {
  const blocks: PdfTextBlock[] = [];
  for (const line of rawLines) {
    const prev = blocks[blocks.length - 1];
    if (prev) {
      const prevLast = prev.lines[prev.lines.length - 1];
      const gap = prevLast.y - line.y; // baselines descend as we go down
      const sizeRef = Math.max(prev.lineHeight, line.h);
      const sizeJump = Math.abs(prevLast.h - line.h) > Math.max(prevLast.h, line.h) * 0.32;
      const prevXMax = Math.max(...prev.lines.map((l) => l.x + l.w));
      const overlapsColumn = line.x < prevXMax - 2 && line.x + line.w > prev.x + 2;
      if (gap > 0 && gap < sizeRef * 1.75 && !sizeJump && overlapsColumn) {
        prev.lines.push(line);
        prev.x = Math.min(prev.x, line.x);
        prev.yBottom = Math.min(prev.yBottom, line.y - line.h * 0.26);
        prev.lineHeight = median(prev.lines.map((l) => l.h));
        continue;
      }
    }
    blocks.push({
      lines: [line],
      x: line.x,
      yBottom: line.y - line.h * 0.26,
      w: line.w,
      h: line.h * 1.14,
      lineHeight: line.h,
      fontSize: line.h,
    });
  }
  for (const b of blocks) {
    const xMax = Math.max(...b.lines.map((l) => l.x + l.w));
    b.w = Math.max(1, xMax - b.x);
    b.h = Math.max(1, Math.max(...b.lines.map((l) => l.y + l.h * 0.88)) - b.yBottom);
    b.lineHeight = b.lineHeight || median(b.lines.map((l) => l.h)) || 11;
    b.fontSize = b.lineHeight;
  }
  return blocks.filter((b) => b.lines.some((l) => l.text.trim()));
}

/** Extract text per page from a (non-scanned) PDF, recording line geometry. */
export async function extractPdfText(file: File): Promise<ExtractedBook> {
  const pdfjs = await getPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, enableScripting: false })
    .promise;
  const pages: ExtractedBook["pages"] = [];
  const geometry: PdfPageGeometry[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, MAX_PAGES); i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    // Group items into visual lines by baseline Y, keeping their boxes.
    const items = (content.items as any[]).filter((it) => typeof it.str === "string");
    type RawLine = { y: number; parts: Array<{ x: number; str: string; w: number; h: number }> };
    const rawLines: RawLine[] = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const t = it.transform ?? [];
      // Skip rotated or vertical (CJK ttb) text — it cannot be safely overlaid.
      const rotated = Math.abs(t[1] ?? 0) > 0.02 || Math.abs(t[2] ?? 0) > 0.02;
      if (rotated || it.dir === "ttb") continue;
      const y = Math.round((t[5] ?? 0) * 2) / 2;
      const h = Math.abs(t[3] ?? 0) || it.height || 10;
      const w = it.width ?? it.str.length * h * 0.5;
      let line = rawLines.find((l) => Math.abs(l.y - y) < 3);
      if (!line) {
        line = { y, parts: [] };
        rawLines.push(line);
      }
      line.parts.push({ x: t[4] ?? 0, str: it.str, w, h });
    }
    rawLines.sort((a, b) => b.y - a.y);
    const lines: PdfTextLine[] = [];
    for (const l of rawLines) {
      l.parts.sort((a, b) => a.x - b.x);
      const partH = Math.max(...l.parts.map((p) => p.h));
      // Join parts with a space unless the previous part ends mid-word.
      let text = "";
      let prevEnd = 0;
      for (const p of l.parts) {
        if (text && p.x - prevEnd > partH * 0.18 && !text.endsWith("-")) text += " ";
        else if (text.endsWith("-")) text = text.slice(0, -1); // de-hyphenate
        text += p.str;
        prevEnd = p.x + p.w;
      }
      text = text.trim();
      if (!text) continue;
      const x = Math.min(...l.parts.map((p) => p.x));
      const xMax = Math.max(...l.parts.map((p) => p.x + p.w));
      const h = median(l.parts.map((p) => p.h));
      lines.push({ x, y: l.y, w: Math.max(1, xMax - x), h, text });
    }
    const blocks = groupPdfLinesIntoBlocks(lines);
    geometry.push({ width: viewport.width, height: viewport.height, blocks });
    const text = blocks
      .map((b) =>
        b.lines
          .map((ln) => ln.text)
          .join(" ")
          .replace(/(?!^)\s{2,}/g, " ")
          .trim(),
      )
      .join("\n\n")
      .replace(/[ \t]+\n/g, "\n")
      .trim();
    pages.push({ label: `Page ${i}`, text });
  }
  pdfGeometryStore.set(file, geometry);
  return { kind: "text", pages };
}

/** Render one PDF page to a JPEG data URL (visual / manga mode). */
export async function renderPdfPageImage(
  file: File,
  pageNumber: number,
  maxWidth = 1400,
  quality = 0.85,
): Promise<{ dataUrl: string; text: string }> {
  const doc = await openPdfDoc(file);
  const dataUrl = await renderPdfPageDataUrl(doc, pageNumber, maxWidth, quality);
  // Best-effort embedded text (useful as the "original" side on scans with a text layer).
  let text = "";
  try {
    const page = await doc.getPage(Math.min(pageNumber, doc.numPages));
    const content = await page.getTextContent();
    text = (content.items as any[])
      .map((it) => it.str ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    /* scanned page — no text layer */
  }
  return { dataUrl, text };
}

export async function pdfPageCount(file: File): Promise<number> {
  const pdfjs = await getPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, enableScripting: false })
    .promise;
  return doc.numPages;
}

/** Open a pdfjs document once (callers can render many pages from it). */
export async function openPdfDoc(file: File) {
  const pdfjs = await getPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  return pdfjs.getDocument({ data, isEvalSupported: false, enableScripting: false }).promise;
}

/** Render one page of an OPEN pdfjs document to a JPEG data URL. */
export async function renderPdfPageDataUrl(
  doc: any,
  pageNumber: number,
  maxWidth = 1400,
  quality = 0.85,
): Promise<string> {
  const page = await doc.getPage(Math.min(pageNumber, doc.numPages));
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2.2, Math.max(1, maxWidth / base.width));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport } as any).promise;
  return canvas.toDataURL("image/jpeg", quality);
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<h(\d)[^>]*>/gi, "\n\n")
    .replace(/<\/h\d>/gi, "\n\n")
    .replace(/<p[^>]*>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function gunzipIfDeflate(buf: Uint8Array): Uint8Array {
  try {
    if (buf[0] === 0x1f && buf[1] === 0x8b) return pako.ungzip(buf) as unknown as Uint8Array;
  } catch {
    /* fall through */
  }
  return buf;
}

/** Extract EPUB chapters as pages (uses the spine order when available). */
export async function extractEpub(file: File): Promise<ExtractedBook> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  // Parse the spine from content.opf for correct reading order.
  let order: string[] = [];
  let opfPath: string | null = null;
  {
    const container = zip.file("META-INF/container.xml");
    if (container) {
      const xml = new DOMParser().parseFromString(
        await container.async("string"),
        "application/xml",
      );
      opfPath = xml.querySelector("rootfile")?.getAttribute("full-path") ?? null;
    }
  }
  if (opfPath) {
    const opfFile = zip.file(opfPath);
    if (opfFile) {
      const xml = new DOMParser().parseFromString(await opfFile.async("string"), "application/xml");
      const base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
      const manifest = new Map<string, string>();
      xml.querySelectorAll("manifest > item").forEach((item) => {
        const id = item.getAttribute("id");
        const href = item.getAttribute("href");
        if (id && href) manifest.set(id, base + href);
      });
      xml.querySelectorAll("spine > itemref").forEach((ref) => {
        const idref = ref.getAttribute("idref");
        const href = idref ? manifest.get(idref) : null;
        if (href) order.push(href);
      });
    }
  }
  if (!order.length) {
    order = Object.keys(zip.files)
      .filter((n) => /\.x?html?$/i.test(n) && !/^META-INF\//i.test(n))
      .sort();
  }
  const pages: ExtractedBook["pages"] = [];
  for (const path of order) {
    const entry = zip.file(path);
    if (!entry) continue;
    const buf = gunzipIfDeflate(new Uint8Array(await entry.async("arraybuffer")));
    const html = new TextDecoder("utf-8").decode(buf);
    const text = stripHtml(html);
    if (!text) continue;
    const title =
      text
        .split("\n")
        .find((l) => l.trim().length > 2)
        ?.trim()
        .slice(0, 60) ?? "";
    pages.push({ label: title || path.split("/").pop() || `Chapter ${pages.length + 1}`, text });
    if (pages.length >= MAX_PAGES) break;
  }
  if (!pages.length) throw new Error("No readable text found in this EPUB.");
  return { kind: "text", pages };
}

/** Plain-text / markdown: split into ~2500-char chunks at paragraph boundaries. */
export async function extractPlainText(file: File): Promise<ExtractedBook> {
  const raw = await file.text();
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) throw new Error("This text file is empty.");
  const paragraphs = normalized.split(/\n{2,}/);
  const pages: ExtractedBook["pages"] = [];
  let buf: string[] = [];
  let chars = 0;
  for (const p of paragraphs) {
    if (buf.length && (chars + p.length > 2500 || buf.length >= 20)) {
      pages.push({ label: `Section ${pages.length + 1}`, text: buf.join("\n\n") });
      buf = [];
      chars = 0;
    }
    buf.push(p);
    chars += p.length;
  }
  if (buf.length) pages.push({ label: `Section ${pages.length + 1}`, text: buf.join("\n\n") });
  return { kind: "text", pages: pages.slice(0, MAX_PAGES) };
}

export type ExtractBookOptions = {
  /** Progress message while reading the file (shown in the busy stage). */
  onProgress?: (message: string) => void;
  /** Source language for OCR of scanned pages (app language code). */
  sourceLang?: string;
  /** Cooperative cancellation shared with the run. */
  cancel?: { cancelled: boolean };
};

/**
 * Pages of an extracted PDF that need OCR: every page whose text layer is
 * missing/too sparse to be a real page of prose. Mixed PDFs (a few scanned
 * chapters inside a digital book) OCR only those pages instead of the whole
 * file. Exported for tests.
 */
export function pickOcrPages(pages: Array<{ text: string }>): number[] {
  const out: number[] = [];
  pages.forEach((p, i) => {
    if (p.text.replace(/\s+/g, "").length <= MIN_PAGE_TEXT_CHARS) out.push(i + 1);
  });
  return out;
}

/** Minimum non-whitespace characters for a page to count as digital text. */
const MIN_PAGE_TEXT_CHARS = 40;

function hasReadableText(pages: ExtractedBook["pages"]): boolean {
  return pages.some((p) => p.text.replace(/\s+/g, "").length > 40);
}

/**
 * Convert one page's PDF-space geometry into normalized, top-left-origin
 * regions (same convention as manga bubble bboxes) that survive on the
 * saved BookPage — translations can then be placed at the original text
 * locations without the source file. Exported for tests.
 */
export function regionsFromGeometry(geo: PdfPageGeometry | undefined): BookTextRegion[] {
  if (!geo || !geo.width || !geo.height) return [];
  const W = geo.width;
  const H = geo.height;
  const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
  const out: BookTextRegion[] = [];
  for (const b of geo.blocks) {
    if (!b.lines.some((l) => l.text.trim())) continue;
    const yTopPx = Math.max(0, H - (b.yBottom + b.h)); // PDF y-up → top-left
    out.push({
      x: clamp01(b.x / W),
      y: clamp01(yTopPx / H),
      w: Math.max(0.01, Math.min(1, b.w / W)),
      h: Math.max(0.005, Math.min(1, b.h / H)),
      fontSize: b.fontSize > 0 ? b.fontSize / H : undefined,
    });
  }
  return out;
}

/**
 * Merge OCR results over an extraction: the whole-file scan path builds pages
 * purely from the OCR output; the hybrid path patches only the scanned pages
 * (text, preview image and geometry) and keeps the digital pages untouched.
 */
function mergeOcrIntoExtracted(
  extracted: ExtractedBook,
  result: {
    pageNumbers: number[];
    pages: Array<{ label: string; text: string }>;
    images: Array<string | null>;
    geometry: PdfPageGeometry[];
  },
  wholeFile: boolean,
): ExtractedBook {
  if (wholeFile) {
    const pages: ExtractedPage[] = result.pageNumbers.map((n, i) => ({
      label: result.pages[i]?.label ?? `Page ${n}`,
      text: result.pages[i]?.text ?? "",
      image: result.images[i] ?? undefined,
      regions: regionsFromGeometry(result.geometry[i]),
    }));
    return { kind: "text", pages };
  }
  const pages = extracted.pages.map((p) => ({ ...p }));
  for (const [i, n] of result.pageNumbers.entries()) {
    const idx = n - 1;
    if (idx < 0 || idx >= pages.length) continue;
    pages[idx] = {
      ...pages[idx],
      text: result.pages[i]?.text ?? pages[idx].text,
      image: result.images[i] ?? undefined,
      regions: regionsFromGeometry(result.geometry[i]),
    };
  }
  return { kind: "text", pages };
}

/** Decide how to parse an uploaded book/comic file.
 *
 * PDFs always stay on the text path: pages without a selectable text layer
 * (scans) are OCR'd locally with Tesseract.js instead of demanding a switch
 * to Visual mode — and only THOSE pages: a mixed PDF keeps its digital text
 * and OCRs the scanned pages in place. Visual mode remains available as an
 * option, but it is never forced. */
export async function extractBook(
  file: File,
  visual: boolean,
  opts: ExtractBookOptions = {},
): Promise<ExtractedBook> {
  if (isPdf(file)) {
    if (visual) return { kind: "visual", pages: [] }; // pages rendered lazily per batch
    let extracted: ExtractedBook;
    try {
      extracted = await extractPdfText(file);
    } catch (e) {
      // Encrypted/corrupt PDFs can reject text extraction — OCR may still read
      // the rendered pages, so fall through instead of failing outright.
      if (opts.cancel?.cancelled) throw e;
      extracted = { kind: "text", pages: [] };
    }

    const wholeFile = !extracted.pages.length;
    const scanPages = wholeFile ? [] : pickOcrPages(extracted.pages);
    if (!wholeFile && !scanPages.length) {
      // Fully digital PDF — attach normalized text regions from the recorded
      // geometry so translations can be placed at the original locations.
      const geometry = getPdfGeometry(file) ?? [];
      if (geometry.length) {
        return {
          kind: "text",
          pages: extracted.pages.map((p, i) => ({
            ...p,
            regions: regionsFromGeometry(geometry[i]),
          })),
        };
      }
      return extracted;
    }

    // Scanned / partially scanned PDF → OCR the pages without a text layer,
    // keeping the layout-preserving geometry so the download still typesets
    // translations onto the original pages.
    const { ocrPdf } = await import("./book-ocr");
    try {
      const result = await ocrPdf(file, {
        sourceLang: opts.sourceLang,
        pages: wholeFile ? undefined : scanPages,
        onProgress: opts.onProgress,
        cancel: opts.cancel,
      });
      if (hasReadableText(result.pages)) {
        // Full-length geometry: digital pages keep their recorded blocks,
        // OCR'd pages use the OCR-derived ones.
        const baseGeometry = wholeFile
          ? []
          : (getPdfGeometry(file) ?? []).slice(0, extracted.pages.length);
        const geometry: PdfPageGeometry[] = baseGeometry.length
          ? baseGeometry
          : extracted.pages.map(() => ({ width: 0, height: 0, blocks: [] }));
        for (const [i, n] of result.pageNumbers.entries()) {
          const idx = n - 1;
          if (idx < 0) continue;
          // Fill any gap first (whole-file scans start from an empty array).
          while (geometry.length < idx) geometry.push({ width: 0, height: 0, blocks: [] });
          geometry[idx] = result.geometry[i];
        }
        storePdfGeometry(file, geometry);
        // OCR covers at most MAX_OCR_PAGES — tell the user when a longer scan
        // was truncated so they know to split the file for the rest.
        if (wholeFile && result.pages.length >= MAX_OCR_PAGES)
          opts.onProgress?.(
            `OCR read the first ${MAX_OCR_PAGES} pages — split the PDF to translate the rest.`,
          );
        return mergeOcrIntoExtracted(extracted, result, wholeFile);
      }
      if (!wholeFile && extracted.pages.length) {
        // The scanned pages read as blank — keep whatever digital text exists.
        return extracted;
      }
    } catch (e) {
      if (opts.cancel?.cancelled || (e instanceof Error && e.message === "Cancelled"))
        throw new Error("Cancelled");
      // Engine load failure (offline) or a page-render problem: explain and
      // offer the alternatives — do NOT force Visual mode.
      if (!wholeFile && extracted.pages.length) return extracted;
      throw new Error(
        "Could not read this scanned PDF: " +
          (e instanceof Error ? e.message : String(e)) +
          " — check your connection (the OCR engine downloads once), or try Visual mode (manga & scans) to translate the page images with a vision model.",
      );
    }
    throw new Error(
      "No readable text found in this PDF — the pages may be blank or too low-resolution to read. " +
        "If it is an image-only scan you can also try Visual mode (manga & scans), which translates the page images with a vision model.",
    );
  }
  if (isCbz(file)) {
    // Comic archives are always visual; page count is resolved by the caller.
    if (!(await cbzEntries(file)).length)
      throw new Error("This CBZ contains no images. Pick a comic archive with page pictures.");
    return { kind: "visual", pages: [] };
  }
  if (isEpub(file)) return extractEpub(file);
  if (isDocx(file)) return extractDocx(file);
  if (isFb2(file)) return extractFb2(file);
  if (isHtml(file)) return extractHtml(file);
  if (isRtf(file)) return extractRtf(file);
  return extractPlainText(file);
}
