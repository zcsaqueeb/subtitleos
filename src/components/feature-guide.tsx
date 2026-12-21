// Shared in-app "How to use" guide system for every studio feature.
// Same visual language as the dubbing studio guides (sections, steps, tips),
// plus a first-run hook and a toolbar button so each feature ships a guide
// that opens automatically on the first visit.
//
// Add a new guide: write <FeatureGuideDialog id="burn" …/> — content lives in
// GUIDE_CONTENT below. Wording stays here so it is easy to update in one place.

import { type ReactNode, useEffect, useState } from "react";
import {
  BadgeCheck,
  BookOpenText,
  Boxes,
  CircleCheck,
  CircleHelp,
  Clapperboard,
  Columns2,
  FileStack,
  FileText,
  Film,
  Flame,
  Languages,
  Lightbulb,
  Mic,
  MonitorPlay,
  ScanText,
  ScrollText,
  SlidersHorizontal,
  Sparkles,
  Type,
  Upload,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/* ------------------------------------------------------------------ */
/* Primitives (shared with the dubbing guides)                         */
/* ------------------------------------------------------------------ */

export function GuideKbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="mx-0.5 inline-flex min-w-6 items-center justify-center rounded border border-border bg-muted px-1 py-0.5 font-mono text-[10px] font-bold text-foreground">
      {children}
    </kbd>
  );
}

export function GuideSection({
  icon: Icon,
  title,
  kicker,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  kicker?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border bg-card/60 p-4">
      <h3 className="flex items-center gap-2 text-sm font-extrabold">
        <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon className="size-4" />
        </span>
        {title}
        {kicker && (
          <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {kicker}
          </span>
        )}
      </h3>
      <div className="mt-2.5 space-y-2 text-[13px] leading-relaxed text-foreground/85">
        {children}
      </div>
    </section>
  );
}

export function GuideSteps({ children }: { children: ReactNode }) {
  return <ol className="ml-1 space-y-1.5">{children}</ol>;
}

export function GuideStep({ children }: { children: ReactNode }) {
  return (
    <li className="flex gap-2">
      <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
      <span className="min-w-0">{children}</span>
    </li>
  );
}

export function GuideTip({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-1.5 rounded-lg border border-gold/40 bg-gold/10 px-2.5 py-1.5 text-xs text-foreground/90">
      <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-gold" />
      <span>{children}</span>
    </p>
  );
}

export const GUIDE_SCROLL_CLASS = "max-h-[min(72vh,42rem)] space-y-3 overflow-y-auto pr-1";

/* ------------------------------------------------------------------ */
/* First-run hook + toolbar button                                     */
/* ------------------------------------------------------------------ */

/** Opens the guide automatically on the first visit to a feature. */
export function useFirstRunGuide(storageKey: string): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    try {
      if (!localStorage.getItem(storageKey)) {
        localStorage.setItem(storageKey, "1");
        setOpen(true);
      }
    } catch {
      /* private mode — skip the first-run guide */
    }
  }, [storageKey]);
  return [open, setOpen];
}

/** Compact "How to use" button for feature headers/toolbars. */
export function GuideButton({
  onClick,
  label = "How to use",
}: {
  onClick: () => void;
  label?: string;
}) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} title="Open the step-by-step guide">
      <CircleHelp className="size-3.5" /> {label}
    </Button>
  );
}

/* ------------------------------------------------------------------ */
/* Feature guide content                                               */
/* ------------------------------------------------------------------ */

type GuideId = "translator" | "batch" | "transcribe" | "burn" | "editor" | "book" | "summarize";

const GUIDE_META: Record<
  GuideId,
  { title: string; blurb: string; icon: React.ComponentType<{ className?: string }> }
> = {
  translator: {
    title: "Subtitle Translator — how to use",
    blurb:
      "Translate any subtitle track line by line, review the result and download it in the same timing. Works with free engines or your own AI key.",
    icon: Languages,
  },
  batch: {
    title: "Batch ZIP Translator — how to use",
    blurb:
      "Drop a whole ZIP of subtitle files (or many files at once), translate them into one or several languages and download everything organized.",
    icon: FileStack,
  },
  transcribe: {
    title: "Transcribe — how to use",
    blurb:
      "Turn spoken audio or video into editable, timed subtitles. Starts free with on-device Whisper — plug in a cloud key for speed and quality.",
    icon: Mic,
  },
  burn: {
    title: "Burn Subtitles — how to use",
    blurb:
      "Render subtitles permanently into your video with full control over font, colors, position and timing — exported locally in your browser.",
    icon: Flame,
  },
  editor: {
    title: "Video Editor — how to use",
    blurb:
      "Trim clips, add titles, music, looks and captions, then export a finished MP4 — all on this device, nothing uploaded.",
    icon: Film,
  },
  book: {
    title: "Book & Manga Translation — how to use",
    blurb:
      "Translate whole books, EPUBs, comics and scanned manga page by page — the translation lands exactly where the original text sits.",
    icon: BookOpenText,
  },
  summarize: {
    title: "Video & Audio Summary — how to use",
    blurb:
      "Get a clean summary, key points and chapters from any long video, lecture or podcast — transcribed and condensed on your terms.",
    icon: Sparkles,
  },
};

function GuideBody({ id }: { id: GuideId }) {
  switch (id) {
    case "translator":
      return (
        <>
          <GuideSection icon={WorkflowIcon} title="The workflow at a glance" kicker="30 seconds">
            <GuideSteps>
              <GuideStep>Paste subtitles or upload an SRT / VTT / ASS / TXT file.</GuideStep>
              <GuideStep>Pick source (or auto-detect) and target language.</GuideStep>
              <GuideStep>Press Translate — the timing of every cue is preserved.</GuideStep>
              <GuideStep>Review each line, fix anything, then download in any format.</GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Upload} title="1 · Load your subtitles">
            <GuideSteps>
              <GuideStep>
                Click the upload button or drop a file. Plain text works too — it is chunked and
                timed automatically.
              </GuideStep>
              <GuideStep>
                The source panel is fully editable; paste from anywhere and the cue list rebuilds.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Languages} title="2 · Choose engines & languages">
            <GuideSteps>
              <GuideStep>
                <b>Free engines</b> (GTX / Google endpoint) need no key — great for everyday runs.
              </GuideStep>
              <GuideStep>
                <b>Your own AI provider</b> (OpenAI, Gemini, Claude, DeepSeek…) gives context-aware
                translation; set it in <b>Settings → Provider</b>.
              </GuideStep>
              <GuideStep>
                Auto-detect works for both paths; you can also pin the source language.
              </GuideStep>
            </GuideSteps>
            <GuideTip>
              If a free engine rate-limits your IP, the app automatically falls back to the next
              engine — wait a moment and retry, or switch to your own provider key.
            </GuideTip>
          </GuideSection>
          <GuideSection icon={SlidersHorizontal} title="3 · Review & polish">
            <GuideSteps>
              <GuideStep>
                Switch to the <b>Cue review</b> tab to see source and translation side by side per
                cue, edit inline.
              </GuideStep>
              <GuideStep>
                The <b>Text</b> tab shows the full translated subtitle file — edit it directly if
                you prefer.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={BadgeCheck} title="4 · Download">
            <GuideSteps>
              <GuideStep>
                Export as SRT, VTT, ASS or TXT. Timestamps stay identical to the upload.
              </GuideStep>
              <GuideStep>
                Recent runs are kept locally — reopen them from the history panel.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
        </>
      );

    case "batch":
      return (
        <>
          <GuideSection icon={WorkflowIcon} title="The workflow at a glance" kicker="30 seconds">
            <GuideSteps>
              <GuideStep>Drop a ZIP of subtitle files, or pick several files at once.</GuideStep>
              <GuideStep>Choose one target language or a whole list of languages.</GuideStep>
              <GuideStep>
                Run the batch — progress, retries and failures are shown per file.
              </GuideStep>
              <GuideStep>Download a single organized ZIP with every result.</GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Boxes} title="1 · What you can drop">
            <GuideSteps>
              <GuideStep>
                A ZIP containing .srt / .vtt / .ass / .txt files — nested folders are flattened and
                named clearly.
              </GuideStep>
              <GuideStep>Or plain loose files — mix formats freely in one batch.</GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Languages} title="2 · Languages">
            <GuideSteps>
              <GuideStep>
                Pick one language for a simple batch, or add several — every file is translated into
                each language.
              </GuideStep>
              <GuideStep>
                Output names include the language code, e.g.{" "}
                <code className="font-mono text-xs">episode-01.hi.srt</code>.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={BadgeCheck} title="3 · Results & failures">
            <GuideSteps>
              <GuideStep>
                Each file shows per-engine status; transient failures retry automatically.
              </GuideStep>
              <GuideStep>
                The final ZIP mirrors your input: successful files under their language folders, a
                report lists anything that failed.
              </GuideStep>
            </GuideSteps>
            <GuideTip>
              Big batches? Keep each ZIP under ~200 files per run — you can always run several
              batches back to back.
            </GuideTip>
          </GuideSection>
        </>
      );

    case "transcribe":
      return (
        <>
          <GuideSection icon={WorkflowIcon} title="The workflow at a glance" kicker="1 minute">
            <GuideSteps>
              <GuideStep>Upload a video or audio file (up to 3 GB / ~3 hours).</GuideStep>
              <GuideStep>Pick an STT provider — the free on-device Whisper needs no key.</GuideStep>
              <GuideStep>Press Transcribe — long files are chunked and run in parallel.</GuideStep>
              <GuideStep>Review, optionally translate, then download SRT / VTT / TXT.</GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Mic} title="1 · STT providers">
            <GuideSteps>
              <GuideStep>
                <b>On-device Whisper (default)</b> — free and private, the audio never leaves this
                device. First run downloads the model (~25–45 MB) and caches it.
              </GuideStep>
              <GuideStep>
                <b>Cloud providers</b> (OpenAI Whisper, Deepgram, Groq…) are much faster — add your
                key in the STT settings dropdown on this page.
              </GuideStep>
              <GuideStep>
                Pause at any time — finished chunks are kept and transcription resumes where it
                stopped.
              </GuideStep>
            </GuideSteps>
            <GuideTip>
              Choose <b>Whisper Base</b> instead of Tiny for noticeably better accuracy; the model
              choice lives in the STT settings dropdown.
            </GuideTip>
          </GuideSection>
          <GuideSection icon={ScanText} title="2 · While it runs">
            <GuideSteps>
              <GuideStep>
                The chunk diagnostics table shows every chunk's status, provider and time — click a
                row for details.
              </GuideStep>
              <GuideStep>
                Copy the diagnostics report before reloading if you want to report an issue.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Wand2} title="3 · After transcribing">
            <GuideSteps>
              <GuideStep>
                AI-clean rewrites raw speech into readable subtitles using your AI provider
                (optional).
              </GuideStep>
              <GuideStep>
                Translate the result into any language, then download SRT / VTT / TXT.
              </GuideStep>
              <GuideStep>
                Every run is saved locally — restore or delete it from the History panel.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
        </>
      );

    case "burn":
      return (
        <>
          <GuideSection icon={WorkflowIcon} title="The workflow at a glance" kicker="1 minute">
            <GuideSteps>
              <GuideStep>Drop a video and a subtitle file (.srt / .vtt / .ass).</GuideStep>
              <GuideStep>Style the captions — presets, font, colors, outline, position.</GuideStep>
              <GuideStep>Scrub the live preview to check every scene.</GuideStep>
              <GuideStep>Export the MP4 — rendering happens locally in your browser.</GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Upload} title="1 · Files & timing">
            <GuideSteps>
              <GuideStep>
                Video formats: MP4 / WebM / MOV / MKV / AVI. Optional custom font (.ttf / .otf /
                .woff2) is embedded into the render.
              </GuideStep>
              <GuideStep>
                <b>Timing offset</b> nudges every caption earlier (negative) or later (positive) if
                the subtitles drift — applied at render time.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Type} title="2 · Style">
            <GuideSteps>
              <GuideStep>
                Start from a preset — Netflix, YouTube, Anime fansub, Cinema — then fine-tune font,
                size, colors, outline, shadow and background box.
              </GuideStep>
              <GuideStep>
                <b>Bottom / top margin</b> and alignment control exactly where captions sit; the
                preview updates live.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={MonitorPlay} title="3 · Preview & export">
            <GuideSteps>
              <GuideStep>
                The preview approximates the final render — scrub the video or step through cues
                with the arrows.
              </GuideStep>
              <GuideStep>
                Set the output name, press export and keep the tab focused until the render finishes
                (large files take a while — everything stays on this device).
              </GuideStep>
            </GuideSteps>
            <GuideTip>
              Long videos render faster with a smaller resolution preset — quality differences are
              mostly invisible after compression.
            </GuideTip>
          </GuideSection>
        </>
      );

    case "editor":
      return (
        <>
          <GuideSection icon={WorkflowIcon} title="The workflow at a glance" kicker="1 minute">
            <GuideSteps>
              <GuideStep>Import video, audio or images into the Media panel.</GuideStep>
              <GuideStep>Build the timeline: arrange, trim, split and reorder clips.</GuideStep>
              <GuideStep>Add titles, captions, music and color looks.</GuideStep>
              <GuideStep>Export MP4 (H.264) — rendered locally, nothing uploaded.</GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Film} title="1 · Media & timeline">
            <GuideSteps>
              <GuideStep>
                Drop files into the Media tab, then add them to the timeline. Up to 3 GB per file.
              </GuideStep>
              <GuideStep>
                Select a clip to edit source in/out points, speed, volume, mirror, rotation and crop
                in the right panel.
              </GuideStep>
              <GuideStep>
                Undo <GuideKbd>Ctrl</GuideKbd>+<GuideKbd>Z</GuideKbd> / redo{" "}
                <GuideKbd>Ctrl</GuideKbd>+<GuideKbd>Shift</GuideKbd>+<GuideKbd>Z</GuideKbd> work
                across every edit.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Type} title="2 · Titles, captions & looks">
            <GuideSteps>
              <GuideStep>
                <b>Titles</b> — add styled text at any timecode; drag it on the timeline to move.
              </GuideStep>
              <GuideStep>
                <b>Captions</b> — import an SRT/VTT to overlay subtitles; style them once.
              </GuideStep>
              <GuideStep>
                <b>Looks</b> — brightness, contrast and quick color grades apply per clip.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={MonitorPlay} title="3 · Export">
            <GuideSteps>
              <GuideStep>
                Pick aspect ratio (16:9, 9:16, 1:1, 4:5, 21:9) for the target platform.
              </GuideStep>
              <GuideStep>
                Choose MP4 H.264 or WebM, resolution and quality, then export. Keep the tab focused
                while rendering.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
        </>
      );

    case "book":
      return (
        <>
          <GuideSection icon={WorkflowIcon} title="The workflow at a glance" kicker="2 minutes">
            <GuideSteps>
              <GuideStep>Drop a PDF, EPUB, DOCX, CBZ, FB2, HTML, RTF, TXT or MD file.</GuideStep>
              <GuideStep>Pick source (auto-detect) and target language.</GuideStep>
              <GuideStep>
                Press Translate book — pages complete one by one with a live review.
              </GuideStep>
              <GuideStep>
                Download in the original format (or any other) with layout preserved.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={ScrollText} title="1 · Text mode vs Visual mode">
            <GuideSteps>
              <GuideStep>
                <b>Text mode (default)</b> — extracts the text layer, translates it, and places it
                back in the same blocks. Free engines work here.
              </GuideStep>
              <GuideStep>
                <b>Visual mode (manga & scans)</b> — sends page images to a vision LLM (OpenAI,
                Gemini, Claude) and overlays translation in the original bubbles. Needs your API
                key.
              </GuideStep>
              <GuideStep>
                Scanned PDFs without a text layer are OCR'd automatically in text mode — no extra
                setup.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Columns2} title="2 · Live review while it runs">
            <GuideSteps>
              <GuideStep>
                <b>Live review</b> shows the current page rendered as the final book, refreshing as
                translations land.
              </GuideStep>
              <GuideStep>
                <b>Pages</b> lists every page with status — jump anywhere, check any page.
              </GuideStep>
              <GuideStep>
                <b>Translated / Original / Side by side</b> — compare the result against the source
                at the same location.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={BadgeCheck} title="3 · Stop, resume & download">
            <GuideSteps>
              <GuideStep>Stop mid-book at any time — progress is saved on this device.</GuideStep>
              <GuideStep>
                Resume later from the “Saved on this device” card at the bottom (or Restart from
                page 1).
              </GuideStep>
              <GuideStep>
                Download as PDF (same layout as the upload), EPUB, DOCX, HTML, TXT and more — pick
                the format before downloading.
              </GuideStep>
            </GuideSteps>
            <GuideTip>
              Keep the tab open while a book runs — closing the tab pauses the run; everything
              already translated is kept.
            </GuideTip>
          </GuideSection>
        </>
      );

    case "summarize":
      return (
        <>
          <GuideSection icon={WorkflowIcon} title="The workflow at a glance" kicker="1 minute">
            <GuideSteps>
              <GuideStep>Upload or link a long video, lecture or podcast.</GuideStep>
              <GuideStep>
                The audio is transcribed (on-device Whisper or your STT provider) and condensed.
              </GuideStep>
              <GuideStep>Read the summary, key points and chapters — then download them.</GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Sparkles} title="1 · What you get">
            <GuideSteps>
              <GuideStep>A concise abstract of the whole material in plain language.</GuideStep>
              <GuideStep>Key points with timestamps you can jump to.</GuideStep>
              <GuideStep>Chapter breakdown for longer videos.</GuideStep>
            </GuideSteps>
          </GuideSection>
          <GuideSection icon={Wand2} title="2 · Quality tips">
            <GuideSteps>
              <GuideStep>
                Summaries use your AI provider (Settings → Provider); the free tier still
                transcribes but summarizes best with a key.
              </GuideStep>
              <GuideStep>
                For lectures in another language, transcribe first, translate, then summarize the
                translation.
              </GuideStep>
            </GuideSteps>
          </GuideSection>
        </>
      );
  }
}

const WorkflowIcon = Clapperboard;

/** One dialog for every feature — content selected by id. */
export function FeatureGuideDialog({
  id,
  open,
  onOpenChange,
}: {
  id: GuideId;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const meta = GUIDE_META[id];
  const Icon = meta.icon;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Icon className="size-5 text-primary" /> {meta.title}
          </DialogTitle>
          <DialogDescription>{meta.blurb}</DialogDescription>
        </DialogHeader>
        <div className={GUIDE_SCROLL_CLASS}>
          <GuideBody id={id} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

export type { GuideId };
