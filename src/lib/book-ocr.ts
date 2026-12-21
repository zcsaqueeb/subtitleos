// OCR for scanned PDFs (image-only pages without a text layer).
//
// The Book & Manga translator used to reject scanned PDFs and demand a switch
// to Visual mode. That is no longer necessary: when a PDF has no selectable
// text we OCR the pages locally with Tesseract.js (loaded on demand) and feed
// the recognized text through the regular text pipeline — so scanned books
// translate like any other text file and download back as a PDF with the
// original layout, images and styling untouched (only the text is replaced).
//
// Word/line bounding boxes from the OCR are converted into the same PDF user
// space geometry that extractPdfText() records for text PDFs, which is what
// lets the PDF export typeset translations at the original positions.

import type { PdfPageGeometry, PdfTextBlock, PdfTextLine } from "./book-extract";

/** App language code → Tesseract traineddata code (best-effort). */
const TESS_LANG: Record<string, string> = {
  en: "eng",
  es: "spa",
  fr: "fra",
  de: "deu",
  it: "ita",
  pt: "por",
  "pt-br": "por",
  "pt-pt": "por",
  ru: "rus",
  zh: "chi_sim",
  "zh-hant": "chi_tra",
  yue: "chi_tra",
  ja: "jpn",
  ko: "kor",
  ar: "ara",
  fa: "fas",
  prs: "fas",
  ps: "pus",
  he: "heb",
  yi: "yid",
  hi: "hin",
  "hi-Latn": "eng",
  bn: "ben",
  ur: "urd",
  ta: "tam",
  te: "tel",
  kn: "kan",
  ml: "mal",
  gu: "guj",
  pa: "pan",
  sa: "san",
  ne: "nep",
  si: "sin",
  am: "amh",
  tr: "tur",
  vi: "vie",
  th: "tha",
  lo: "lao",
  km: "khm",
  my: "mya",
  id: "ind",
  ms: "msa",
  jv: "jav",
  su: "sun",
  fil: "fil",
  pl: "pol",
  nl: "nld",
  uk: "ukr",
  ro: "ron",
  el: "ell",
  hu: "hun",
  cs: "ces",
  sk: "slk",
  sl: "slv",
  sv: "swe",
  da: "dan",
  fi: "fin",
  nb: "nor",
  is: "isl",
  bg: "bul",
  hr: "hrv",
  sr: "srp",
  bs: "bos",
  mk: "mkd",
  lt: "lit",
  lv: "lav",
  et: "est",
  ca: "cat",
  gl: "glg",
  eu: "eus",
  oc: "oci",
  scn: "ita",
  sq: "sqi",
  af: "afr",
  cy: "cym",
  ga: "gle",
  eo: "epo",
  la: "lat",
  mt: "mlt",
  az: "aze",
  kk: "kaz",
  ky: "kir",
  uz: "uzb",
  tg: "tgk",
  mn: "mon",
  be: "bel",
  hy: "hye",
  ka: "kat",
  tt: "tat",
  ug: "uig",
  sw: "swa",
};

/** Best Tesseract language for an app language code (falls back to English). */
export function tesseractLangFor(appLang: string | undefined): string {
  if (!appLang) return "eng";
  const direct = TESS_LANG[appLang];
  if (direct) return direct;
  const base = TESS_LANG[appLang.split(/[-_]/)[0].toLowerCase()];
  return base ?? "eng";
}

export type OcrProgress = (message: string) => void;

export type OcrCancel = { cancelled: boolean };

export type OcrResult = {
  /** 1-based page numbers that were OCR'd, ascending. pages/geometry/images align to this. */
  pageNumbers: number[];
  pages: Array<{ label: string; text: string }>;
  /** Low-resolution preview image per OCR'd page (parallel to pages) for the live review. */
  images: Array<string | null>;
  /** Page geometry (PDF user space) per OCR'd page, parallel to pages. */
  geometry: PdfPageGeometry[];
  lang: string;
};

/** Width cap for the per-page preview images kept on BookPage (live review). */
const PREVIEW_MAX_WIDTH = 880;
const PREVIEW_QUALITY = 0.68;

/** Downscale a rendered page canvas into a compact JPEG preview data URL. */
function previewFromCanvas(canvas: HTMLCanvasElement): string | null {
  try {
    if (!canvas.width || !canvas.height) return null;
    const scale = Math.min(1, PREVIEW_MAX_WIDTH / canvas.width);
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(canvas.width * scale));
    out.height = Math.max(1, Math.round(canvas.height * scale));
    const ctx = out.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
    return out.toDataURL("image/jpeg", PREVIEW_QUALITY);
  } catch {
    return null;
  }
}

/** Render one PDF page (from an open doc) to a white-background canvas for OCR. */
async function renderPdfPageCanvas(
  doc: any,
  pageNumber: number,
  maxWidth = 1700,
): Promise<{ canvas: HTMLCanvasElement; viewportHeightPt: number; viewportWidthPt: number }> {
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
  return {
    canvas,
    viewportHeightPt: base.height,
    viewportWidthPt: base.width,
  };
}

/** Convert tesseract.js line entries into PdfTextLine entries in PDF user space. */
function linesFromOcrBlocks(
  data: any,
  imgHeight: number,
  imgWidth: number,
  heightPt: number,
  widthPt: number,
): PdfTextLine[] {
  const sy = heightPt / imgHeight;
  const sx = widthPt / imgWidth;
  const out: PdfTextLine[] = [];
  const blocks = Array.isArray(data?.blocks) ? data.blocks : [];
  for (const block of blocks) {
    for (const para of block?.paragraphs ?? []) {
      for (const line of para?.lines ?? []) {
        const words = Array.isArray(line?.words) ? line.words : [];
        const text = (line?.text ?? "").replace(/\s+/g, " ").trim();
        if (!text) continue;
        // Use the union of word boxes (falls back to the line box when the
        // model returns no word split).
        const boxes = words.length
          ? words.map((w: any) => w?.bbox).filter((b: any) => b && Number.isFinite(b.x0))
          : [line?.bbox];
        const valid = boxes.filter(
          (b: any) =>
            b && Number.isFinite(b.x0) && Number.isFinite(b.y1) && b.x1 > b.x0 && b.y1 > b.y0,
        );
        if (!valid.length) continue;
        const x = Math.min(...valid.map((b: any) => b.x0)) * sx;
        const xMax = Math.max(...valid.map((b: any) => b.x1)) * sx;
        const yTop = Math.min(...valid.map((b: any) => b.y0));
        const yBottom = Math.max(...valid.map((b: any) => b.y1));
        // PDF user space: origin bottom-left, y grows upward. The bottom of
        // the ink box is a good baseline approximation for typesetting.
        const y = (imgHeight - yBottom) * sy;
        const h = Math.max(4, (yBottom - yTop) * sy);
        const w = Math.max(1, xMax - x);
        out.push({ x, y, w, h, text });
      }
    }
  }
  // Reading order: top → bottom (geometry helpers assume sorted input).
  out.sort((a, b) => b.y - a.y || a.x - b.x);
  return out;
}

/**
 * OCR pages of a PDF: recognize text, record line geometry (so the PDF export
 * can typeset translations onto the original pages) and capture a compact
 * preview image per page (for the live review).
 *
 * By default every page from 1..maxPages is read. Pass `opts.pages` to OCR a
 * specific subset — mixed PDFs (part digital, part scanned) use that to OCR
 * only the pages without a text layer.
 */
export async function ocrPdf(
  file: File,
  opts: {
    sourceLang?: string;
    /** Explicit 1-based page numbers to read (ascending, deduped). Default: all up to maxPages. */
    pages?: number[];
    maxPages?: number;
    onProgress?: OcrProgress;
    cancel?: OcrCancel;
  } = {},
): Promise<OcrResult> {
  const { openPdfDoc, groupPdfLinesIntoBlocks, MAX_OCR_PAGES } = await import("./book-extract");
  const lang = tesseractLangFor(opts.sourceLang);
  const onProgress = opts.onProgress;
  const cancel = opts.cancel;
  const maxPages = Math.min(opts.maxPages ?? MAX_OCR_PAGES, MAX_OCR_PAGES);

  const doc = await openPdfDoc(file);
  let pageNumbers: number[];
  if (opts.pages?.length) {
    pageNumbers = Array.from(new Set(opts.pages.filter((n) => n >= 1 && n <= doc.numPages))).sort(
      (a, b) => a - b,
    );
  } else {
    pageNumbers = Array.from({ length: Math.min(doc.numPages, maxPages) }, (_, i) => i + 1);
  }
  // The hard cap keeps a single extraction from stalling for half an hour.
  const truncated = pageNumbers.length > maxPages;
  if (truncated) pageNumbers = pageNumbers.slice(0, maxPages);

  onProgress?.("Loading the OCR engine (one-time)…");
  const { createWorker } = await import("tesseract.js");

  const pages: OcrResult["pages"] = [];
  const images: Array<string | null> = [];
  const geometry: PdfPageGeometry[] = [];
  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;

  try {
    // Legacy data is not needed; LSTM-only keeps the download small.
    worker = await createWorker(lang, 1);
    await worker.setParameters({
      user_defined_dpi: "150",
      // Keep inter-word spacing so line geometry stays aligned with the text.
      preserve_interword_spaces: "1",
    });
    for (const [k, pageNumber] of pageNumbers.entries()) {
      if (cancel?.cancelled) throw new Error("Cancelled");
      onProgress?.(`Reading scanned page ${pageNumber} (OCR ${k + 1}/${pageNumbers.length})…`);
      const { canvas, viewportHeightPt, viewportWidthPt } = await renderPdfPageCanvas(
        doc,
        pageNumber,
      );
      const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
      const text = (data?.text ?? "").replace(/[ \t]+\n/g, "\n").trim();
      const lines = linesFromOcrBlocks(
        data,
        canvas.height,
        canvas.width,
        viewportHeightPt,
        viewportWidthPt,
      );
      const blocks: PdfTextBlock[] = lines.length ? groupPdfLinesIntoBlocks(lines) : [];
      geometry.push({
        width: viewportWidthPt,
        height: viewportHeightPt,
        blocks,
      });
      pages.push({ label: `Page ${pageNumber}`, text });
      images.push(previewFromCanvas(canvas));
    }
  } finally {
    try {
      await worker?.terminate();
    } catch {
      /* best-effort cleanup */
    }
  }

  if (truncated)
    onProgress?.(
      `OCR read ${pageNumbers.length} scanned pages — split the PDF to translate the rest.`,
    );
  return { pageNumbers, pages, images, geometry, lang };
}
