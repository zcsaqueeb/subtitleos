// Movie Dubbing Studio — final export panel.
// Real ffmpeg.wasm pipeline: offline mixdown of every clip/track/FX, then
// mux with the movie at the chosen resolution / fps / format, with optional
// subtitle burn-in, original-audio ducking and separate dub audio export.
// Also drives the built-in Sync.so lip-sync hand-off (BYOK) on the rendered
// result: upload the mix + movie, poll the job, download the lip-synced MP4.

import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  Download,
  ExternalLink,
  FileVideo,
  Loader2,
  X,
  FileAudio,
  Captions,
  SmilePlus,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { exportStudioMovie, projectToSrt, type StudioExportResult } from "@/lib/dub-studio-export";
import { renderStudioMixdown } from "@/lib/dub-studio-audio";
import type { StudioExportSettings, StudioProject } from "@/lib/dub-studio-model";
import { createLipSyncUpload, startLipSync, pollLipSync } from "@/lib/dub.functions";
import { getUserSyncSoKey } from "@/lib/user-connectors";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: StudioProject;
  videoBlob: Blob | null;
  buffers: Map<string, AudioBuffer>;
  onSettingsChange: (patch: Partial<StudioExportSettings>) => void;
};

const HEIGHTS: Array<{ value: StudioExportSettings["height"]; label: string }> = [
  { value: 480, label: "480p" },
  { value: 720, label: "720p HD" },
  { value: 1080, label: "1080p Full HD" },
  { value: 1440, label: "1440p QHD" },
  { value: 2160, label: "2160p 4K" },
];

const FPS_MODES: Array<{ value: StudioExportSettings["fpsMode"]; label: string }> = [
  { value: "source", label: "Source" },
  { value: 24, label: "24 fps" },
  { value: 25, label: "25 fps" },
  { value: 30, label: "30 fps" },
  { value: 60, label: "60 fps" },
];

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** PUT media to a short-lived signed upload slot (lip-sync temp store). */
async function uploadTempMedia(url: string, blob: Blob, mime: string): Promise<void> {
  const r = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": mime || "application/octet-stream" },
    body: blob,
  });
  if (!r.ok) throw new Error(`Upload failed (${r.status}).`);
}

export function ExportDialog({
  open,
  onOpenChange,
  project,
  videoBlob,
  buffers,
  onSettingsChange,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [phase, setPhase] = useState("");
  const [result, setResult] = useState<StudioExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Sync.so lip-sync state.
  const [lipBusy, setLipBusy] = useState(false);
  const [lipPhase, setLipPhase] = useState("");
  const [lipError, setLipError] = useState<string | null>(null);
  const [lipUrl, setLipUrl] = useState<string | null>(null);
  const lipAbortRef = useRef(false);
  const runCreateLipSyncUpload = useServerFn(createLipSyncUpload);
  const runStartLipSync = useServerFn(startLipSync);
  const runPollLipSync = useServerFn(pollLipSync);
  const settings = project.exportSettings;
  // Never offer resolutions above the source, but always offer at least 480p
  // (a small upscale keeps tiny clips exportable).
  const sourceHeight = project.videoHeight ? Math.max(480, project.videoHeight) : 2160;
  const availableHeights = HEIGHTS.filter((h) => h.value <= sourceHeight);
  const longMovie = project.videoDurationMs > 20 * 60 * 1000;

  const patch = (p: Partial<StudioExportSettings>) => onSettingsChange(p);

  const runExport = async () => {
    if (!videoBlob) {
      toast.error("Import the movie first.");
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    setPct(0);
    setPhase("Preparing…");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await exportStudioMovie({
        project,
        videoBlob,
        buffers,
        signal: controller.signal,
        onProgress: (p, label) => {
          setPct(Math.round(p * 100));
          setPhase(label);
        },
      });
      setResult(res);
      if (res.duckingSkipped) {
        toast("Dialogue ducking was skipped — the scene has too many dialogue windows.", {
          duration: 6000,
        });
      }
      toast.success("Export finished — download below.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg !== "Cancelled") setError(msg);
    } finally {
      setBusy(false);
      setPhase("");
      abortRef.current = null;
    }
  };

  /** Offline mixdown of the audible dub clips — shared by WAV export and lip-sync. */
  const mixDubAudio = async (
    onProgress: (p: number, label: string) => void,
  ): Promise<{ blob: Blob; mime: string }> => {
    const audible = new Set(
      project.tracks
        .filter((t) => {
          const solo = project.tracks.some((x) => x.solo);
          return solo ? t.solo : !t.muted;
        })
        .map((t) => t.id),
    );
    const clips = project.clips
      .filter((c) => !c.muted && audible.has(c.trackId))
      .map((c) => {
        const take = project.takes.find((t) => t.id === c.sourceId);
        return {
          id: c.id,
          sourceId: c.sourceId,
          trackId: c.trackId,
          startMs: c.startMs,
          durationMs: c.durationMs,
          trimInMs: c.trimInMs,
          gain: c.gain,
          fadeInMs: c.fadeInMs,
          fadeOutMs: c.fadeOutMs,
          muted: c.muted,
          fx: take?.fx ?? "natural",
          isTake: c.sourceKind === "take",
        };
      });
    const mix = await renderStudioMixdown(
      {
        durationMs: Math.max(project.videoDurationMs, 1000),
        tracks: project.tracks.map((t) => ({
          id: t.id,
          volume: t.volume,
          pan: t.pan,
          muted: t.muted,
          solo: t.solo,
        })),
        clips,
        buffers,
        mixer: project.mixer,
      },
      {
        sampleRate: 44100,
        onProgress,
      },
    );
    return { blob: mix.blob, mime: "audio/wav" };
  };

  const exportAudioOnly = async () => {
    setBusy(true);
    setError(null);
    setPhase("Mixing dub track…");
    setPct(5);
    try {
      const mix = await mixDubAudio((p, label) => {
        setPct(5 + Math.round(p * 90));
        setPhase(label);
      });
      downloadBlob(mix.blob, `${project.name.replace(/[\\/:*?"<>|]+/g, "-")}-dub-mix.wav`);
      toast.success("Dub track saved as WAV.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setPhase("");
    }
  };

  // ------------------------------------------------------------------
  // Sync.so lip-sync: original movie picture + our dub mix → lip-synced MP4.
  // ------------------------------------------------------------------
  const runLipSync = async () => {
    if (!videoBlob) {
      toast.error("Import the movie first.");
      return;
    }
    const apiKey = getUserSyncSoKey();
    if (!apiKey) {
      toast.error("Add your Sync.so API key in Settings → Connectors first.", {
        action: { label: "Open Connectors", onClick: () => window.open("/connectors", "_blank") },
      });
      return;
    }
    setLipBusy(true);
    setLipError(null);
    setLipUrl(null);
    lipAbortRef.current = false;
    try {
      setLipPhase("Mixing the dub track…");
      const mix = await mixDubAudio((p) =>
        setLipPhase(`Mixing the dub track… ${Math.round(p * 100)}%`),
      );
      if (mix.blob.size < 1000)
        throw new Error("The dub mix is silent — add takes before lip-sync.");

      setLipPhase("Requesting upload slots…");
      const upl = await runCreateLipSyncUpload({
        data: { videoName: `${project.name.replace(/[\\/:*?"<>|]+/g, "-")}.mp4` },
      });
      setLipPhase("Uploading the movie…");
      await uploadTempMedia(upl.video.signedUrl, videoBlob, videoBlob.type || "video/mp4");
      setLipPhase("Uploading the dub audio…");
      await uploadTempMedia(upl.audio.signedUrl, mix.blob, mix.mime);

      setLipPhase("Queuing Sync.so job…");
      const start = await runStartLipSync({
        data: {
          videoPath: upl.video.path,
          audioPath: upl.audio.path,
          videoName: `${project.name.replace(/[\\/:*?"<>|]+/g, "-")}.mp4`,
          model: "lipsync-2",
          userSyncSoKey: apiKey,
        },
      });
      const jobId = start.jobId;

      // Poll until done (5 s interval, 30 min deadline).
      const deadline = Date.now() + 30 * 60 * 1000;
      let output: string | null = null;
      while (Date.now() < deadline) {
        if (lipAbortRef.current) throw new Error("Cancelled");
        await new Promise((r) => setTimeout(r, 5000));
        if (lipAbortRef.current) throw new Error("Cancelled");
        const p = await runPollLipSync({ data: { jobId, userSyncSoKey: apiKey } });
        setLipPhase(`Sync.so: ${p.status.toLowerCase()}`);
        if (p.status === "COMPLETED" && p.outputUrl) {
          output = p.outputUrl;
          break;
        }
        if (p.status === "FAILED" || p.status === "REJECTED" || p.status === "CANCELED") {
          throw new Error(`Sync.so ${p.status}${p.error ? `: ${p.error}` : ""}`);
        }
      }
      if (!output)
        throw new Error(
          "Sync.so render timed out — check the job later in your Sync.so dashboard.",
        );
      setLipUrl(output);
      toast.success("Lip-sync finished — download below.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg !== "Cancelled") setLipError(msg);
    } finally {
      setLipBusy(false);
      setLipPhase("");
    }
  };

  const downloadLipSynced = async () => {
    if (!lipUrl) return;
    try {
      setLipPhase("Downloading…");
      const r = await fetch(lipUrl);
      if (!r.ok) throw new Error(`fetch ${r.status}`);
      const blob = await r.blob();
      downloadBlob(blob, `${project.name.replace(/[\\/:*?"<>|]+/g, "-")}-lipsynced.mp4`);
    } catch {
      window.open(lipUrl, "_blank", "noreferrer");
    } finally {
      setLipPhase("");
    }
  };

  const exportSrt = () => {
    const srt = projectToSrt(project, !!project.targetLanguage);
    if (!srt) {
      toast.error("No dialogue to export.");
      return;
    }
    downloadBlob(
      new Blob([srt], { type: "text/plain;charset=utf-8" }),
      `${project.name.replace(/[\\/:*?"<>|]+/g, "-")}.srt`,
    );
  };

  const cancel = () => {
    abortRef.current?.abort();
    setBusy(false);
    setPhase("");
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileVideo className="size-5" /> Export the dubbed movie
          </DialogTitle>
          <DialogDescription>
            Everything is rendered in your browser — mixdown, muxing and subtitle burn-in included.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs text-muted-foreground">Format</Label>
              <div className="mt-1 flex gap-1.5">
                {(["mp4", "webm"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    disabled={busy}
                    onClick={() => patch({ format: f })}
                    className={`flex-1 rounded-md border-2 px-2 py-1.5 text-xs font-bold uppercase ${settings.format === f ? "border-foreground bg-comic-yellow text-foreground" : "border-border text-muted-foreground"}`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Frame rate</Label>
              <select
                value={String(settings.fpsMode)}
                disabled={busy}
                onChange={(e) =>
                  patch({
                    fpsMode:
                      e.target.value === "source"
                        ? "source"
                        : (Number(e.target.value) as StudioExportSettings["fpsMode"]),
                  })
                }
                className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2 text-sm"
              >
                {FPS_MODES.map((m) => (
                  <option key={String(m.value)} value={String(m.value)}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <Label className="text-xs text-muted-foreground">
              Resolution {project.videoHeight ? `(source ${project.videoHeight}p)` : ""}
            </Label>
            <div className="mt-1 grid grid-cols-5 gap-1.5">
              {availableHeights.map((h) => (
                <button
                  key={h.value}
                  type="button"
                  disabled={busy}
                  onClick={() => patch({ height: h.value })}
                  className={`rounded-md border-2 px-1 py-1.5 text-[10px] font-bold ${settings.height === h.value ? "border-foreground bg-comic-yellow text-foreground" : "border-border text-muted-foreground"}`}
                  title={h.label}
                >
                  {h.value}p
                </button>
              ))}
            </div>
          </div>

          <div>
            <Label className="text-xs text-muted-foreground">Quality (CRF {settings.crf})</Label>
            <input
              type="range"
              min={18}
              max={32}
              step={1}
              value={settings.crf}
              disabled={busy || settings.format === "webm"}
              onChange={(e) => patch({ crf: Number(e.target.value) })}
              className="mt-1 w-full accent-foreground"
            />
            <p className="text-[10px] text-muted-foreground">
              Lower = better quality, bigger file{" "}
              {settings.format === "webm" ? "(fixed bitrate for WebM)" : ""}
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={settings.includeOriginalAudio}
                onCheckedChange={(v) => patch({ includeOriginalAudio: !!v })}
                disabled={busy}
              />
              Keep the original movie audio ({Math.round(settings.originalVolume * 100)}%)
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={settings.includeDub}
                onCheckedChange={(v) => patch({ includeDub: !!v })}
                disabled={busy}
              />
              Include the dubbed voices
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={settings.burnSubtitles}
                onCheckedChange={(v) => patch({ burnSubtitles: !!v })}
                disabled={busy || !project.dialogues.length}
              />
              Burn subtitles into the video{" "}
              {project.targetLanguage ? `(${project.targetLanguage})` : ""}
            </label>
          </div>

          {busy && (
            <div className="space-y-1.5 rounded-lg border border-border p-3">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <Loader2 className="size-4 animate-spin" /> {phase || "Working…"}{" "}
                {pct > 0 && `${pct}%`}
              </p>
              <Progress value={pct} />
              <Button variant="outline" size="sm" onClick={cancel}>
                <X className="size-3.5" /> Cancel export
              </Button>
            </div>
          )}

          {error && (
            <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          {result && (
            <div className="space-y-2 rounded-lg border-2 border-emerald-500/50 bg-emerald-500/10 p-3">
              <p className="text-sm font-bold">Movie ready — {result.fileName}</p>
              <Button className="w-full" onClick={() => downloadBlob(result.blob, result.fileName)}>
                <Download className="size-4" /> Download ({(result.blob.size / 1048576).toFixed(1)}{" "}
                MB)
              </Button>
            </div>
          )}

          {/* Sync.so lip-sync (BYOK) */}
          <div className="space-y-2 rounded-lg border border-border bg-card p-3">
            <p className="flex items-center gap-1.5 text-sm font-bold">
              <SmilePlus className="size-4" /> Lip-sync with Sync.so
            </p>
            <p className="text-[11px] text-muted-foreground">
              Match the actors&apos; lip movements to your new dub: the original movie picture and
              your dub mix go to Sync.so using your own API key.{" "}
              <a
                href="https://sync.so/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 text-primary hover:underline"
              >
                Get a free trial key <ExternalLink className="size-3" />
              </a>
            </p>
            {lipBusy ? (
              <div className="space-y-1.5">
                <p className="flex items-center gap-2 text-xs">
                  <Loader2 className="size-3.5 animate-spin" /> {lipPhase || "Working…"}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    lipAbortRef.current = true;
                  }}
                >
                  <X className="size-3" /> Stop
                </Button>
              </div>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={runLipSync}
                disabled={busy || !videoBlob}
              >
                <SmilePlus className="size-3.5" /> Start lip-sync render
              </Button>
            )}
            {lipError && (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
                {lipError}
              </p>
            )}
            {lipUrl && (
              <div className="space-y-1.5 rounded-md border-2 border-emerald-500/50 bg-emerald-500/10 p-2">
                <p className="text-xs font-bold">Lip-synced movie ready</p>
                <Button size="sm" className="w-full" onClick={downloadLipSynced}>
                  <Download className="size-3.5" /> Download lip-synced MP4
                </Button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
            <Button onClick={runExport} disabled={busy || !videoBlob} className="flex-1">
              <FileVideo className="size-4" /> Export movie
            </Button>
            <Button variant="outline" onClick={exportAudioOnly} disabled={busy}>
              <FileAudio className="size-4" /> Dub WAV
            </Button>
            <Button
              variant="outline"
              onClick={exportSrt}
              disabled={busy || !project.dialogues.length}
            >
              <Captions className="size-4" /> SRT
            </Button>
          </div>

          {longMovie && (
            <p className="text-[11px] text-amber-600">
              This movie is over 20 minutes — browser encoding can take a while. Keep the tab
              visible; 480p/720p exports finish fastest.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** SRT helper for the toolbar's quick subtitle export. */
export function downloadProjectSrt(project: StudioProject) {
  const srt = projectToSrt(project, !!project.targetLanguage);
  if (!srt) {
    toast.error("No dialogue to export yet.");
    return;
  }
  downloadBlob(
    new Blob([srt], { type: "text/plain;charset=utf-8" }),
    `${project.name.replace(/[\\/:*?"<>|]+/g, "-")}.srt`,
  );
}
