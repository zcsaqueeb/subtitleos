import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  BookOpen,
  Upload,
  Languages,
  Loader2,
  Download,
  Copy,
  Pause,
  Play,
  Square,
  Image as ImageIcon,
  FileText,
  Trash2,
  RefreshCw,
  X,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
  List,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { FeatureGuideDialog, GuideButton, useFirstRunGuide } from "@/components/feature-guide";
import { Button } from "@/components/ui/button";
import { PageHeading } from "@/components/workspace-ui";
import { ProviderSettings, useProviderConfig } from "@/components/provider-settings";
import { getProvider } from "@/lib/translation/registry";
import { LanguagePicker } from "@/components/language-picker";
import { translateBookChunk, translateMangaPage } from "@/lib/book-translate.functions";
import {
  extractBook,
  renderVisualPage,
  visualPageCount,
  isSupportedBook,
  isPdf,
  isCbz,
  BOOK_ACCEPT,
  sourceFormatOf,
} from "@/lib/book-extract";
import {
  downloadBook,
  bookFileName,
  BOOK_EXPORT_FORMATS,
  originalFormatChoice,
  type BookExportFormat,
} from "@/lib/book-export";
import {
  saveBook,
  getBook,
  listBooks,
  deleteBook,
  type BookJob,
  type BookPage,
} from "@/lib/book-library";
import { renderLivePage, type LiveRender, type LiveViewMode } from "@/lib/book-live-view";

export const Route = createFileRoute("/_authenticated/book")({
  head: () => ({
    meta: [
      { title: "Book & Manga Translation — SubtitleOS" },
      {
        name: "description",
        content:
          "Translate complete books, EPUBs, TXT files and manga/scanned PDFs page by page. Everything stays on this device; you bring the AI provider.",
      },
      { property: "og:title", content: "Book & Manga Translation — SubtitleOS" },
      {
        property: "og:description",
        content:
          "Translate complete books and manga PDFs page by page, with your own AI providers.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <AppShell>
      <BookTranslator />
    </AppShell>
  ),
});

const CHUNK_PARAGRAPHS = 8;
// Render at most this many page cards at once — a 500-page book would freeze
// the tab if every card (with images) stayed in the DOM.
const PAGE_WINDOW = 25;
// Persist to IndexedDB at most every few seconds instead of on every page.
const PERSIST_INTERVAL = 3000;

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Live review — one page rendered "as it will look", refreshed while the
// translation runs: translated text typeset back at the original text
// locations (speech bubbles for manga, paragraph regions for PDFs/scans),
// or a clean reading page for imageless books.
// ---------------------------------------------------------------------------
const READER_MODES: Array<{ id: LiveViewMode; label: string }> = [
  { id: "translated", label: "Translated" },
  { id: "original", label: "Original" },
  { id: "both", label: "Side by side" },
];

function readerKindLabel(kind: LiveRender["kind"]): string {
  switch (kind) {
    case "bubbles":
      return "speech bubbles typeset in place";
    case "regions":
      return "text placed at the original blocks";
    case "panel":
      return "translation panel below the page";
    case "image":
      return "original page";
    default:
      return "typeset reading page";
  }
}

function BookReader({
  pages,
  running,
  file,
}: {
  pages: BookPage[];
  running: boolean;
  file: File | null;
}) {
  const [pageNumber, setPageNumber] = useState(1);
  const [mode, setMode] = useState<LiveViewMode>("translated");
  const [follow, setFollow] = useState(true);
  const [render, setRender] = useState<LiveRender | null>(null);
  const [busy, setBusy] = useState(false);
  const [jump, setJump] = useState("");

  const total = pages.length;
  const clamped = Math.max(1, Math.min(pageNumber, Math.max(1, total)));
  useEffect(() => {
    if (pageNumber !== clamped) setPageNumber(clamped);
  }, [pageNumber, clamped]);

  const page = useMemo(() => pages.find((p) => p.index === clamped) ?? null, [pages, clamped]);

  // Follow the translation live: jump to the page currently being worked on.
  useEffect(() => {
    if (!running || !follow) return;
    const working = pages.find((p) => p.status === "working");
    if (working && working.index !== clamped) setPageNumber(working.index);
  }, [pages, running, follow, clamped]);

  // Re-render the review whenever the displayed page's data changes — this is
  // what makes the preview "live" while paragraphs stream in.
  useEffect(() => {
    if (!page) {
      setRender(null);
      return;
    }
    let cancelled = false;
    setBusy(true);
    renderLivePage(page, { mode, file })
      .then((r) => {
        if (!cancelled) setRender(r);
      })
      .catch(() => {
        if (!cancelled) setRender(null);
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, mode, file]);

  function go(delta: number) {
    setPageNumber(Math.max(1, Math.min(total, clamped + delta)));
  }
  function jumpTo() {
    const n = Number.parseInt(jump, 10);
    if (Number.isFinite(n)) setPageNumber(Math.max(1, Math.min(total, n)));
    setJump("");
  }

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            className="h-8 px-2"
            disabled={clamped <= 1}
            onClick={() => go(-1)}
            aria-label="Previous page"
          >
            <ChevronLeft /> Prev
          </Button>
          <span className="min-w-28 text-center text-xs text-muted-foreground">
            Page {clamped} / {total}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-8 px-2"
            disabled={clamped >= total}
            onClick={() => go(1)}
            aria-label="Next page"
          >
            Next <ChevronRight />
          </Button>
          <input
            type="number"
            min={1}
            max={total}
            value={jump}
            onChange={(e) => setJump(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") jumpTo();
            }}
            onBlur={jumpTo}
            placeholder="#"
            aria-label="Jump to page"
            className="h-8 w-16 rounded-md border border-border bg-card px-2 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {running && (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={follow}
                onChange={(e) => setFollow(e.target.checked)}
                className="size-3.5 accent-primary"
              />
              Follow translation
            </label>
          )}
          <div
            className="flex overflow-hidden rounded-lg border border-border"
            role="group"
            aria-label="Review view"
          >
            {READER_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                className={`px-3 py-1.5 text-xs transition ${
                  mode === m.id
                    ? "bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground hover:bg-muted"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div
        key={mode}
        className="studio-tab-panel relative flex min-h-72 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/40 p-3"
      >
        {busy && (
          <div className="absolute right-3 top-3 z-10 flex items-center gap-1.5 rounded-full bg-background/85 px-2.5 py-1 text-[11px] text-muted-foreground shadow-sm">
            <Loader2 className="size-3 animate-spin" /> Rendering…
          </div>
        )}
        {render ? (
          <img
            src={render.dataUrl}
            alt={`Live review of page ${clamped}`}
            className="max-h-[68vh] w-auto max-w-full rounded-lg bg-background object-contain shadow-md"
          />
        ) : (
          <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-muted-foreground">
            <BookOpen className="size-6" />
            {page?.status === "pending"
              ? "This page has not been translated yet — the review appears here as soon as text arrives."
              : "Nothing to preview for this page yet."}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-2">
          <span className="font-medium text-foreground">{page?.label ?? `Page ${clamped}`}</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] ${
              page?.status === "done"
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : page?.status === "error"
                  ? "bg-destructive/15 text-destructive"
                  : page?.status === "working"
                    ? "bg-primary/10 text-primary"
                    : "bg-muted text-muted-foreground"
            }`}
          >
            {page?.status ?? "pending"}
          </span>
          {render && <span>· {readerKindLabel(render.kind)}</span>}
        </span>
        <span>
          The download uses these same positions — original layout, images and styling kept.
        </span>
      </div>
    </div>
  );
}

function BookTranslator() {
  const [guideOpen, setGuideOpen] = useFirstRunGuide("subtitleos.book.guide-v1");
  const [file, setFile] = useState<File | null>(null);
  const [visual, setVisual] = useState(false);
  const [visualAvailable, setVisualAvailable] = useState(false);
  const [pages, setPages] = useState<BookPage[]>([]);
  const [book, setBook] = useState<BookJob | null>(null);
  const [jobName, setJobName] = useState("");
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [busyStage, setBusyStage] = useState("");
  const [error, setError] = useState("");
  const [provider, setProvider] = useProviderConfig();
  const [targetLang, setTargetLang] = useState("en");
  const [sourceLang, setSourceLang] = useState("auto");
  const [library, setLibrary] = useState<Awaited<ReturnType<typeof listBooks>>>([]);
  const [dragging, setDragging] = useState(false);
  const pausedRef = useRef(false);
  const cancelRef = useRef(false);
  const runTranslateChunk = useServerFn(translateBookChunk);
  const runMangaPage = useServerFn(translateMangaPage);

  // ---- Visual mode preflight ------------------------------------------------
  // Manga/scanned pages are translated by a vision-capable LLM (OpenAI,
  // Gemini, Claude…) with the user's OWN API key. Detect misconfiguration
  // up front (wrong provider type / missing key) and tell the user instead
  // of failing on page 1 with a server error.
  const visionSpec = getProvider(provider.providerId);
  const visionReady = !!visionSpec && visionSpec.category === "llm";
  const visionMissingKey = visionReady && !!visionSpec.requiresApiKey && !provider.apiKey;
  function visualProblemFor(jobKind?: string): "provider" | "key" | null {
    // With a known job kind (resuming) trust it; otherwise judge by the fresh
    // run's intent (Visual mode ticked / CBZ upload).
    const intended = jobKind ? jobKind === "visual" : visual || (!!file && isCbz(file));
    if (!intended) return null;
    return !visionReady ? "provider" : visionMissingKey ? "key" : null;
  }
  function visualProblemText(problem: "provider" | "key"): string {
    if (problem === "provider")
      return (
        "Visual mode needs a vision-capable LLM with your own API key — OpenAI, Gemini or " +
        "Claude. The selected provider is a text translator, so scanned pages cannot be " +
        "translated with it. Open Provider settings and pick an LLM provider, or untick " +
        "Visual mode to translate selectable text instead."
      );
    return (
      `No API key yet for ${visionSpec?.label ?? "the selected vision provider"}. ` +
      "Visual mode sends page images to your own account — open Provider settings and " +
      "paste your API key to translate scanned pages."
    );
  }

  useEffect(() => {
    void listBooks()
      .then(setLibrary)
      .catch(() => {});
  }, []);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  useEffect(
    () => () => {
      cancelRef.current = true;
    },
    [],
  );

  // Park between pages / chunks while the user has Pause held. Stop always
  // wins over pause, so a paused run can still be stopped.
  async function waitPaused() {
    while (pausedRef.current && !cancelRef.current) await new Promise((r) => setTimeout(r, 250));
  }

  function reset() {
    setFile(null);
    setPages([]);
    setBook(null);
    setJobName("");
    setRunning(false);
    setPaused(false);
    setBusyStage("");
    setError("");
    cancelRef.current = true;
  }

  function pickFile(next: File | null) {
    if (running) return;
    setError("");
    if (!next) return;
    if (!isSupportedBook(next)) {
      setError("Choose a PDF, EPUB, DOCX, CBZ, FB2, HTML, RTF, TXT or Markdown file.");
      return;
    }
    const pdf = isPdf(next);
    setVisualAvailable(pdf);
    setVisual(false);
    setFile(next);
    setJobName(next.name.replace(/\.[a-z0-9]+$/i, ""));
    setPages([]);
    setBook(null);
  }

  // Authoritative mutable copy of the pages for the active run — React state
  // updates asynchronously, so library snapshots read this instead.
  const workingRef = useRef<BookPage[]>([]);

  // Extraction has its own cancel flag: the run cancel starts as "true" in
  // reset(), but extraction happens BEFORE the run begins, so it must not
  // inherit that. Marked cancelled on unmount like cancelRef.
  const extractCancelRef = useRef({ cancelled: false });
  useEffect(
    () => () => {
      extractCancelRef.current.cancelled = true;
    },
    [],
  );

  function updatePage(index: number, patch: Partial<BookPage>) {
    workingRef.current = workingRef.current.map((p) =>
      p.index === index ? { ...p, ...patch } : p,
    );
    setPages(workingRef.current);
  }

  async function buildJob(extracted: Awaited<ReturnType<typeof extractBook>>): Promise<BookJob> {
    const job: BookJob = {
      id: crypto.randomUUID(),
      name: jobName || file?.name || "Book",
      kind: extracted.kind,
      sourceLang,
      targetLang,
      providerId: provider.providerId,
      sourceName: file?.name,
      sourceFormat: sourceFormatOf(file),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pages: extracted.pages.map((p, i) => ({
        index: i + 1,
        label: p.label,
        source: p.text,
        translated: "",
        status: "pending" as const,
        // Scan previews + original text locations (live review & typesetting).
        image: p.image,
        regions: p.regions,
      })),
    };
    return job;
  }

  // Throttled library snapshot — writing a whole book (with page images) into
  // IndexedDB after every single page caused visible stalls on long books.
  const lastPersistRef = useRef(0);
  const persist = useCallback(async (job: BookJob, force = false) => {
    const now = Date.now();
    if (!force && now - lastPersistRef.current < PERSIST_INTERVAL) return;
    lastPersistRef.current = now;
    try {
      await saveBook({ ...job, pages: workingRef.current, updatedAt: Date.now() });
      void listBooks()
        .then(setLibrary)
        .catch(() => {});
    } catch {
      /* library is best-effort */
    }
  }, []);

  async function loadProviderErrorHint(): Promise<string> {
    return "Pick a provider in Provider settings. Text translation works with any provider (free ones need no key); manga/scanned pages need a vision-capable LLM with your own API key (OpenAI, Gemini or Claude).";
  }

  async function translateTextPage(job: BookJob, page: BookPage): Promise<string> {
    const paragraphs = splitParagraphs(page.source);
    if (!paragraphs.length) return "";
    const out: string[] = [];
    for (let i = 0; i < paragraphs.length; i += CHUNK_PARAGRAPHS) {
      await waitPaused();
      if (cancelRef.current) break;
      const slice = paragraphs.slice(i, i + CHUNK_PARAGRAPHS);
      const r = await runTranslateChunk({
        data: {
          providerId: provider.providerId,
          apiKey: provider.apiKey || undefined,
          url: provider.url || undefined,
          model: provider.model || undefined,
          region: provider.region || undefined,
          apiVersion: provider.apiVersion || undefined,
          folderId: provider.folderId || undefined,
          sourceLang: sourceLang === "auto" ? "auto" : sourceLang,
          targetLang,
          paragraphs: slice,
        },
      });
      out.push(...(r as { translations: string[] }).translations);
      updatePage(page.index, {
        status: "working",
        translated: [...out, ...paragraphs.slice(i + CHUNK_PARAGRAPHS).map(() => "")]
          .filter(Boolean)
          .join("\n\n"),
      });
    }
    return out.join("\n\n");
  }

  async function translateVisualPage(job: BookJob, page: BookPage): Promise<void> {
    if (!file)
      throw new Error("The source file is needed to render pages. Re-open the file to continue.");
    await waitPaused();
    if (cancelRef.current) throw new Error("Cancelled");
    const { dataUrl, text } = await renderVisualPage(file, page.index);
    updatePage(page.index, { image: dataUrl, source: text, status: "working" });
    const context = workingRef.current
      .filter((p) => p.status === "done" && p.translated)
      .slice(-2)
      .map((p) => p.translated.slice(0, 600))
      .join("\n");
    await waitPaused();
    if (cancelRef.current) throw new Error("Cancelled");
    const r = await runMangaPage({
      data: {
        providerId: provider.providerId,
        apiKey: provider.apiKey || undefined,
        url: provider.url || undefined,
        model: provider.model || undefined,
        apiVersion: provider.apiVersion || undefined,
        targetLang,
        imageDataUrl: dataUrl,
        context: context || undefined,
      },
    });
    const res = r as { bubbles: Array<{ original: string; translation: string }>; text: string };
    updatePage(page.index, {
      status: "done",
      bubbles: res.bubbles,
      translated: res.text,
    });
  }

  async function start(resumeJob?: BookJob, forceFresh = false) {
    setError("");
    if (running) return;
    // Resume in place right after Stop/Pause: same file still selected, the
    // interrupted run still in memory, and real progress to keep. Pressing
    // the primary button then CONTINUES instead of wiping everything.
    const inPlaceResume =
      !resumeJob &&
      !forceFresh &&
      !!book &&
      !!file &&
      book.sourceName === file.name &&
      workingRef.current.length > 0;
    const runKind = resumeJob?.kind ?? (inPlaceResume ? book!.kind : undefined);
    const visualProblem = visualProblemFor(runKind);
    if (visualProblem) {
      setError(visualProblemText(visualProblem));
      return;
    }
    try {
      let job = resumeJob;
      let working: BookPage[] = [];
      if (job) {
        working = job.pages.map((p) => ({ ...p }));
        // Visual mode needs the source file for pages that were never rendered.
        if (
          job.kind === "visual" &&
          !file &&
          working.some((p) => p.status === "pending" && !p.image)
        ) {
          setError(
            "Re-open the original PDF to render the remaining pages, or export what is already translated.",
          );
          setPages(working);
          setBook(job);
          return;
        }
      } else if (inPlaceResume) {
        // Keep every finished page, continue from the first pending one — no
        // re-extraction (no second OCR pass), nothing lost. The current
        // provider/language settings apply to the pages still to come.
        job = {
          ...book!,
          sourceLang,
          targetLang,
          providerId: provider.providerId,
          updatedAt: Date.now(),
        };
        working = workingRef.current.map((p) => ({ ...p }));
      } else {
        if (!file) {
          setError("Choose a book file first.");
          return;
        }
        if (!provider.providerId) {
          setError(await loadProviderErrorHint());
          return;
        }
        // Drop any previous run's list while the fresh extraction is under way.
        workingRef.current = [];
        setPages([]);
        setBook(null);
        setBusyStage("Reading file…");
        extractCancelRef.current = { cancelled: false };
        const extracted = await extractBook(file, visual, {
          onProgress: setBusyStage,
          sourceLang,
          cancel: extractCancelRef.current,
        });
        setBusyStage("");
        job = await buildJob(extracted);
        if (job.kind === "visual") {
          const total = await visualPageCount(file);
          working = Array.from({ length: Math.min(total, 500) }, (_, i) => ({
            index: i + 1,
            label: `Page ${i + 1}`,
            source: "",
            translated: "",
            status: "pending" as const,
          }));
          job.pages = working;
        } else {
          working = job.pages;
        }
      }
      setBook(job);
      workingRef.current = working;
      setPages(working);
      setRunning(true);
      setPaused(false);
      pausedRef.current = false;
      cancelRef.current = false;

      let done = working.filter((p) => p.status === "done").length;
      const total = working.length;
      if ((resumeJob || inPlaceResume) && done)
        toast.info(`Resumed "${job.name}" — ${done}/${total} pages already translated.`);

      for (const page of working) {
        if (cancelRef.current) break;
        await waitPaused();
        if (cancelRef.current) break;
        if (page.status === "done" || page.status === "skipped") continue;
        try {
          if (job.kind === "visual") {
            await translateVisualPage(job, page);
          } else {
            updatePage(page.index, { status: "working", error: undefined });
            const translated = await translateTextPage(job, page);
            updatePage(page.index, { status: cancelRef.current ? "pending" : "done", translated });
          }
          done += 1;
        } catch (e: any) {
          const message = e instanceof Error ? e.message : String(e);
          if (cancelRef.current || message === "Cancelled") {
            // Stopped by the user (or paused-then-stopped): keep the page for
            // Resume instead of flagging an error.
            updatePage(page.index, { status: "pending" });
            break;
          }
          updatePage(page.index, { status: "error", error: message });
          setError(`Page ${page.index}: ${message}`);
          // Stop the run on provider/config errors so the user can fix them.
          if (/API key|provider|Unknown provider|vision|LLM/i.test(message)) break;
        } finally {
          setBusyStage("");
        }
        // Snapshot into the local library (throttled; always flush at the end).
        await persist(job);
      }
      await persist(job, true);
      if (!cancelRef.current) {
        const failed = workingRef.current.filter((p) => p.status === "error").length;
        toast.success(
          `Finished "${job.name}" — ${done}/${total} pages${failed ? `, ${failed} failed` : ""}.`,
        );
      }
    } catch (e: any) {
      const message = e instanceof Error ? e.message : "Could not process this book.";
      if (!cancelRef.current && message !== "Cancelled") setError(message);
    } finally {
      setRunning(false);
      setPaused(false);
      setBusyStage("");
    }
  }

  async function resumeFromLibrary(entry: BookJob) {
    const job = await getBook(entry.id);
    if (!job) {
      toast.error("This saved book could not be opened.");
      return;
    }
    setJobName(job.name);
    setTargetLang(job.targetLang);
    setSourceLang(job.sourceLang);
    setVisual(job.kind === "visual");
    setVisualAvailable(job.kind === "visual");
    await start(job);
  }

  const doneCount = pages.filter((p) => p.status === "done").length;
  const failedCount = pages.filter((p) => p.status === "error").length;
  const progressPct = pages.length
    ? Math.round(((doneCount + failedCount) / pages.length) * 100)
    : 0;
  // The interrupted run can be continued in place (same file, pages left):
  // Resume keeps done pages and retries failed/pending ones.
  const canResumeInPlace =
    !!book &&
    !!file &&
    book.sourceName === file.name &&
    pages.length > 0 &&
    doneCount < pages.length;

  // ---- exports: default to the format the user uploaded ----
  const [bilingual, setBilingual] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [formatChoice, setFormatChoice] = useState<BookExportFormat | "">("");
  const [exportName, setExportName] = useState("");
  // Results view: the live review reader or the per-page worklist. The reader
  // is the default — it shows the page as the final book will look, live.
  const [viewMode, setViewMode] = useState<"reader" | "list">("reader");
  const originalFormat = book ? originalFormatChoice(book.sourceFormat) : null;
  const effectiveFormat: BookExportFormat =
    formatChoice || originalFormat || (book?.kind === "visual" ? "pdf" : "txt");

  function pageText(p: BookPage): string {
    if (p.bubbles?.length) return p.bubbles.map((b) => b.translation).join("\n");
    return p.translated;
  }
  const [pageWindow, setPageWindow] = useState(0);
  const clampedWindow = Math.max(
    0,
    Math.min(pageWindow, Math.floor(Math.max(0, pages.length - 1) / PAGE_WINDOW) * PAGE_WINDOW),
  );
  const visiblePages = pages.slice(clampedWindow, clampedWindow + PAGE_WINDOW);
  const totalWindows = Math.max(1, Math.ceil(pages.length / PAGE_WINDOW));

  useEffect(() => {
    if (pageWindow !== clampedWindow) setPageWindow(clampedWindow);
  }, [pageWindow, clampedWindow]);

  async function exportTo(format: BookExportFormat) {
    if (!book || exporting) return;
    setExporting(true);
    try {
      // `book.pages` is the snapshot from run start; the live per-page status,
      // translations and page images live in the `pages` state — export that.
      const live: BookJob = pages.length ? { ...book, pages } : book;
      await downloadBook(live, format, {
        bilingual,
        file,
        fileName: exportName.trim() || undefined,
      });
      toast.success(`Saved ${format.toUpperCase()} — check your downloads.`);
    } catch (e) {
      toast.error(
        `Could not build ${format.toUpperCase()}: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeading
        eyebrow="Books & comics"
        title="Book & Manga Translation"
        description="Translate complete books, EPUBs, Word documents, CBZ comics and manga/scanned PDFs page by page — translated text is placed at the original text locations, with a live review while it runs."
        actions={<GuideButton onClick={() => setGuideOpen(true)} />}
      />

      <section className="grid gap-4 rounded-2xl border border-border bg-card p-5 lg:grid-cols-[1fr_auto]">
        <div className="space-y-3">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              pickFile(e.dataTransfer.files?.[0] ?? null);
            }}
            className={`flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-5 text-center transition ${dragging ? "border-primary bg-primary/5" : "border-border"}`}
          >
            <Upload className="size-5 text-primary" />
            <p className="text-sm">
              Drop a <strong>PDF</strong> (book or manga), <strong>EPUB</strong>,{" "}
              <strong>DOCX</strong>, <strong>CBZ</strong> comic, <strong>FB2</strong>,{" "}
              <strong>HTML</strong>, <strong>RTF</strong>, <strong>TXT</strong> or{" "}
              <strong>MD</strong> file, or
            </p>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground">
              Choose file
              <input
                type="file"
                accept={BOOK_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  pickFile(e.target.files?.[0] ?? null);
                  e.target.value = "";
                }}
              />
            </label>
            {file && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <FileText className="size-3.5" /> {file.name}{" "}
                <button type="button" onClick={reset} aria-label="Remove file">
                  <X className="size-3.5" />
                </button>
              </p>
            )}
          </div>
          {visualAvailable && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={visual}
                disabled={running}
                onChange={(e) => setVisual(e.target.checked)}
                className="mt-1 size-4 accent-primary"
              />
              <span>
                <ImageIcon className="mr-1 inline size-4 text-primary" />
                <strong>Visual mode (manga & scans)</strong> — translate page images with a
                vision-capable LLM (OpenAI, Gemini or Claude). Needs your API key and costs more per
                page. Optional — scanned PDFs are OCR'd automatically without it.
              </span>
            </label>
          )}
          {(() => {
            const visualProblem = visualProblemFor(book?.kind);
            if (!visualProblem) return null;
            return (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-gold/50 bg-gold/10 p-3 text-xs"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-gold" />
                <span>{visualProblemText(visualProblem)}</span>
              </div>
            );
          })()}
        </div>
        <div className="flex flex-col justify-center gap-3 lg:w-72">
          <ProviderSettings config={provider} onChange={setProvider} />
          <div className="flex items-center gap-2">
            <Languages className="size-4 text-muted-foreground" />
            <LanguagePicker
              value={sourceLang}
              onChange={setSourceLang}
              includeAuto
              label="Source language"
              className="w-full"
            />
          </div>
          <div className="flex items-center gap-2">
            <Languages className="size-4 text-muted-foreground" />
            <LanguagePicker
              value={targetLang}
              onChange={setTargetLang}
              label="Target language"
              className="w-full"
            />
          </div>
          {!running ? (
            <div className="flex flex-col gap-2">
              <Button
                onClick={() => start(undefined, pages.length > 0 && !canResumeInPlace)}
                disabled={
                  !file ||
                  (!canResumeInPlace &&
                    !!pages.length &&
                    pages.every((p) => p.status === "pending" && !visual))
                }
              >
                <BookOpen />{" "}
                {canResumeInPlace
                  ? `Resume translation (${doneCount}/${pages.length})`
                  : pages.length
                    ? "Restart from page 1"
                    : "Translate book"}
              </Button>
              {canResumeInPlace && (
                <Button variant="outline" onClick={() => start(undefined, true)}>
                  <RefreshCw /> Start over from page 1
                </Button>
              )}
            </div>
          ) : (
            <div className="flex gap-2">
              {paused ? (
                <Button
                  onClick={() => {
                    setPaused(false);
                    pausedRef.current = false;
                  }}
                >
                  <Play /> Resume
                </Button>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => {
                    setPaused(true);
                    pausedRef.current = true;
                  }}
                >
                  <Pause /> Pause
                </Button>
              )}
              <Button
                variant="destructive"
                onClick={() => {
                  cancelRef.current = true;
                }}
              >
                <Square /> Stop
              </Button>
            </div>
          )}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <span className="break-words">{error}</span>
        </div>
      )}
      {busyStage && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {busyStage}
        </p>
      )}

      {pages.length > 0 && book && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 font-display text-lg">
                <BookOpen className="size-5 text-primary" />
                {book.name}
              </h2>
              <p className="text-xs text-muted-foreground">
                {book.kind === "visual" ? "Visual (manga) mode" : "Text mode"} · {doneCount}/
                {pages.length} pages translated{failedCount ? ` · ${failedCount} failed` : ""}
              </p>
            </div>
            <div className="flex flex-col items-end gap-2">
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={bilingual}
                  onChange={(e) => setBilingual(e.target.checked)}
                  className="size-3.5 accent-primary"
                />
                Bilingual (keep original text)
              </label>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="whitespace-nowrap">File name (optional)</span>
                <input
                  type="text"
                  value={exportName}
                  disabled={exporting}
                  onChange={(e) => setExportName(e.target.value)}
                  placeholder={
                    book
                      ? bookFileName(book, effectiveFormat).replace(/\.[a-z0-9]+$/i, "")
                      : "leave empty for auto"
                  }
                  aria-label="Download file name (optional)"
                  className="h-9 w-52 rounded-md border border-border bg-card px-2 text-sm text-foreground sm:w-64"
                />
              </label>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <select
                  aria-label="Export format"
                  value={effectiveFormat}
                  disabled={exporting}
                  onChange={(e) => setFormatChoice(e.target.value as BookExportFormat)}
                  className="h-9 rounded-md border border-border bg-card px-2 text-sm"
                >
                  {BOOK_EXPORT_FORMATS.filter((f) => !f.visualOnly || book.kind === "visual").map(
                    (f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                        {f.id === originalFormat ? " — same as upload" : ""}
                      </option>
                    ),
                  )}
                </select>
                <Button
                  size="sm"
                  disabled={!doneCount || exporting}
                  onClick={() => exportTo(effectiveFormat)}
                >
                  {exporting ? <Loader2 className="animate-spin" /> : <Download />}
                  {exporting ? "Building…" : `Download ${effectiveFormat.toUpperCase()}`}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {originalFormat
                  ? `Upload was a ${originalFormat.toUpperCase()} — the translation comes back as ${originalFormat.toUpperCase()} (or pick any other format).`
                  : "Pick any format: PDF, EPUB, DOCX, CBZ, TXT, Markdown, HTML or FB2."}
              </p>
            </div>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="flex overflow-hidden rounded-lg border border-border"
              role="group"
              aria-label="Results view"
            >
              <button
                type="button"
                onClick={() => setViewMode("reader")}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs transition ${
                  viewMode === "reader"
                    ? "bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground hover:bg-muted"
                }`}
              >
                <Eye className="size-3.5" /> Live review
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs transition ${
                  viewMode === "list"
                    ? "bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground hover:bg-muted"
                }`}
              >
                <List className="size-3.5" /> Pages
              </button>
            </div>
            {viewMode === "reader" && (
              <p className="text-xs text-muted-foreground">
                Translated text is placed exactly where the original text sits — bubbles for manga,
                paragraph blocks for books and scans.
              </p>
            )}
          </div>
          {viewMode === "reader" ? (
            <div key={`reader-${pageWindow}-${clampedWindow}`} className="studio-tab-panel">
              <BookReader pages={pages} running={running} file={file} />
            </div>
          ) : (
            <>
              {pages.length > PAGE_WINDOW && (
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    Showing {clampedWindow + 1}–
                    {Math.min(clampedWindow + PAGE_WINDOW, pages.length)} of {pages.length} pages
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2"
                      disabled={clampedWindow === 0}
                      onClick={() => setPageWindow(Math.max(0, clampedWindow - PAGE_WINDOW))}
                    >
                      Previous
                    </Button>
                    <span>
                      {Math.floor(clampedWindow / PAGE_WINDOW) + 1}/{totalWindows}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2"
                      disabled={clampedWindow + PAGE_WINDOW >= pages.length}
                      onClick={() => setPageWindow(clampedWindow + PAGE_WINDOW)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
              <ul className="space-y-3">
                {visiblePages.map((p) => (
                  <li key={p.index} className="rounded-xl border border-border bg-card p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">{p.label}</h3>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] ${
                          p.status === "done"
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : p.status === "error"
                              ? "bg-destructive/15 text-destructive"
                              : p.status === "working"
                                ? "bg-primary/10 text-primary"
                                : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                    {p.error && <p className="mt-2 text-xs text-destructive">{p.error}</p>}
                    <div className="mt-3 grid gap-3 lg:grid-cols-2">
                      <div className="rounded-lg bg-muted/40 p-3">
                        <p className="mb-1 text-[11px] font-medium uppercase text-muted-foreground">
                          Original
                        </p>
                        {p.image && (
                          <img
                            src={p.image}
                            alt={`Page ${p.index}`}
                            className="mb-2 max-h-72 w-auto rounded border border-border"
                          />
                        )}
                        <p className="max-h-56 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed">
                          {p.source || "—"}
                        </p>
                      </div>
                      <div className="rounded-lg bg-primary/5 p-3">
                        <div className="mb-1 flex items-center justify-between">
                          <p className="text-[11px] font-medium uppercase text-primary">
                            Translation
                          </p>
                          {pageText(p) && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => {
                                void navigator.clipboard.writeText(pageText(p));
                                toast.success("Page translation copied");
                              }}
                            >
                              <Copy className="size-3" /> Copy
                            </Button>
                          )}
                        </div>
                        {p.bubbles?.length ? (
                          <ul className="max-h-56 space-y-2 overflow-y-auto text-sm">
                            {p.bubbles.map((b, i) => (
                              <li
                                key={i}
                                className="rounded-md border border-border bg-background p-2"
                              >
                                <p className="text-[11px] text-muted-foreground">{b.original}</p>
                                <p className="mt-0.5">{b.translation}</p>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="max-h-56 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed">
                            {pageText(p) || "—"}
                          </p>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {library.length > 0 && (
        <section className="border-t border-border pt-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-medium">
              <RefreshCw className="size-4 text-muted-foreground" /> Saved on this device
            </h2>
          </div>
          <ul className="space-y-2">
            {library.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{entry.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {entry.kind === "visual" ? "Manga" : "Text"} · {entry.targetLang.toUpperCase()}{" "}
                    · {entry.pages.filter((p) => p.status === "done").length}/{entry.pages.length}{" "}
                    pages · {new Date(entry.updatedAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => resumeFromLibrary(entry)}
                    disabled={running}
                  >
                    Resume
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    aria-label={`Delete ${entry.name}`}
                    onClick={async () => {
                      await deleteBook(entry.id);
                      void listBooks().then(setLibrary);
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <FeatureGuideDialog id="book" open={guideOpen} onOpenChange={setGuideOpen} />
    </div>
  );
}
