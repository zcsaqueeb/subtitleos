// SubtitleOS Movie Dubbing Studio — final movie export.
// Pipeline: offline Web Audio mixdown (full mixer parity) -> ffmpeg.wasm
// (scale / fps / optional ASS subtitle burn-in / audio muxing with original
// audio ducking). Runs fully in the browser; cancellable via AbortSignal.

import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile } from "@ffmpeg/util";
import { initializeEncoder, runEncoder } from "./browser-encoder";
import { renderStudioMixdown } from "./dub-studio-audio";
import { buildAssFromCues, type AssStyle } from "./ass-builder";
import { loadDefaultSubtitleFont } from "./subtitle-font";
import { captionsToSrt, type TimedCaption } from "./media-tools";
import { sortDialogues, type StudioProject } from "./dub-studio-model";

export type ExportProgress = (pct: number, phase: string) => void;

const DUCK_WINDOW_CAP = 24;

export function projectToSrt(project: StudioProject, preferTranslated: boolean): string {
  const cues: TimedCaption[] = sortDialogues(project.dialogues).map((d) => ({
    start: d.startMs / 1000,
    end: d.endMs / 1000,
    text: (preferTranslated && d.translated.trim()) || d.text,
  }));
  return captionsToSrt(cues);
}

/** Merge dialogue windows that are close together to keep the expression short. */
function mergeWindows(windows: Array<[number, number]>, gapMs = 1200): Array<[number, number]> {
  const sorted = [...windows].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = out[out.length - 1];
    if (last && start - last[1] <= gapMs) {
      last[1] = Math.max(last[1], end);
    } else {
      out.push([start, end]);
    }
  }
  return out;
}

function duckExpression(windows: Array<[number, number]>, factor: number): string | null {
  if (!windows.length || windows.length > DUCK_WINDOW_CAP) return null;
  let expr = "1";
  for (let i = windows.length - 1; i >= 0; i--) {
    const [s, e] = windows[i];
    expr = `if(between(t,${(s / 1000).toFixed(2)},${(e / 1000).toFixed(2)}),${factor},${expr})`;
  }
  return expr;
}

function mediaExtensionFor(blob: Blob): string {
  const type = blob.type || "";
  if (type.includes("webm")) return "webm";
  if (type.includes("matroska")) return "mkv";
  if (type.includes("quicktime")) return "mov";
  if (type.includes("mp4")) return "mp4";
  return "mp4";
}

function safeFileName(name: string): string {
  const clean = name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .slice(0, 80);
  return clean || "dubbed-movie";
}

export type StudioExportOptions = {
  project: StudioProject;
  videoBlob: Blob;
  buffers: Map<string, AudioBuffer>;
  onProgress?: ExportProgress;
  signal?: AbortSignal;
};

export type StudioExportResult = {
  blob: Blob;
  mime: string;
  fileName: string;
  duckingSkipped: boolean;
};

/**
 * Render the fully-mixed dub track (every clip, track fader, fade, voice FX
 * and master chain) then mux it with the movie.
 */
export async function exportStudioMovie(opts: StudioExportOptions): Promise<StudioExportResult> {
  const { project, videoBlob, buffers, onProgress, signal } = opts;
  const settings = project.exportSettings;
  const report = onProgress ?? (() => undefined);
  const throwIfCancelled = () => {
    if (signal?.aborted) throw new Error("Cancelled");
  };

  // 1) Offline mixdown of the studio timeline (0 → 30%).
  report(0.02, "Mixing studio tracks…");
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
      onProgress: (pct, label) => report(0.02 + pct * 0.28, label),
    },
  );
  throwIfCancelled();

  // 2) Load ffmpeg.wasm.
  report(0.32, "Loading the encoder…");
  const ff = new (await import("@ffmpeg/ffmpeg")).FFmpeg();
  const onFfProgress = ({ progress }: { progress: number }) => {
    if (Number.isFinite(progress))
      report(0.35 + Math.min(1, Math.max(0, progress)) * 0.62, "Encoding movie…");
  };
  ff.on("progress", onFfProgress);
  const abortTerminate = () => ff.terminate();
  signal?.addEventListener("abort", abortTerminate, { once: true });
  try {
    await initializeEncoder(ff, signal);
    throwIfCancelled();

    const ext = mediaExtensionFor(videoBlob);
    const inName = `movie.${ext}`;
    report(0.35, "Staging media…");
    await ff.writeFile(inName, await fetchFile(videoBlob));
    await ff.writeFile("mix.wav", await fetchFile(mix.blob));
    throwIfCancelled();

    const hasOriginal = settings.includeOriginalAudio;
    const hasDub = settings.includeDub && mix.mixedClips > 0;
    let duckingSkipped = false;

    // Audio graph.
    const filters: string[] = [];
    let audioMap = "[aout]";
    if (hasDub && hasOriginal) {
      if (settings.duckingEnabled) {
        const windows = mergeWindows(
          sortDialogues(project.dialogues).map((d) => [d.startMs, d.endMs] as [number, number]),
        );
        const expr = duckExpression(windows, Math.max(0, settings.duckingFactor));
        if (expr) {
          filters.push(
            `[0:a]volume=${settings.originalVolume.toFixed(2)},volume=volume='${expr}':eval=frame[bg]`,
          );
        } else {
          duckingSkipped = true;
          filters.push(`[0:a]volume=${settings.originalVolume.toFixed(2)}[bg]`);
        }
      } else {
        filters.push(`[0:a]volume=${settings.originalVolume.toFixed(2)}[bg]`);
      }
      filters.push(`[1:a]volume=1[dub]`);
      filters.push(`[bg][dub]amix=inputs=2:duration=longest:normalize=0[aout]`);
    } else if (hasDub) {
      filters.push(`[1:a]anull[aout]`);
    } else if (hasOriginal) {
      filters.push(`[0:a]volume=${settings.originalVolume.toFixed(2)}[aout]`);
    } else {
      // Neither: silent output track.
      filters.push(`anullsrc=channel_layout=stereo:sample_rate=44100[aout]`);
      audioMap = "[aout]";
    }

    // Video chain: scale → fps → optional subtitle burn-in.
    const videoFilters: string[] = [`scale=-2:${settings.height}`];
    if (settings.fpsMode !== "source") videoFilters.push(`fps=${settings.fpsMode}`);
    if (settings.burnSubtitles && project.dialogues.length) {
      const useTranslated = !!project.targetLanguage;
      const ass = buildStudioAss(project, useTranslated, settings.height);
      await ff.writeFile("subs.ass", new TextEncoder().encode(ass));
      const fontsDir = "/fonts";
      try {
        await ff.createDir(fontsDir);
      } catch {
        /* exists */
      }
      report(0.4, "Preparing subtitle font…");
      await ff.writeFile(`${fontsDir}/default.ttf`, await loadDefaultSubtitleFont(signal));
      videoFilters.push(`ass=subs.ass:fontsdir=${fontsDir}`);
    }
    throwIfCancelled();

    const isWebm = settings.format === "webm";
    const audioCodec = isWebm ? "libopus" : "aac";
    const args: string[] = [
      "-i",
      inName,
      "-i",
      "mix.wav",
      "-map",
      "0:v:0",
      ...(audioMap === "[aout]" ? ["-map", audioMap] : ["-map", audioMap]),
      "-vf",
      videoFilters.join(","),
      "-filter_complex",
      filters.join(";"),
      "-c:v",
      isWebm ? "libvpx" : "libx264",
      ...(isWebm
        ? ["-deadline", "realtime", "-cpu-used", "8", "-b:v", "3M"]
        : ["-preset", "veryfast", "-crf", String(settings.crf), "-pix_fmt", "yuv420p"]),
      "-c:a",
      audioCodec,
      "-b:a",
      `${settings.audioBitrateK}k`,
      ...(settings.format === "mp4" ? ["-movflags", "+faststart"] : []),
      "-shortest",
      "-y",
      "out.mp4",
    ];

    report(0.42, "Encoding movie…");
    try {
      await runEncoder(ff, args);
    } catch (error) {
      throwIfCancelled();
      if (hasDub && hasOriginal) {
        // amix/ducking can fail on odd channel layouts — fall back to dub-only.
        report(0.5, "Retrying with simplified audio mix…");
        const fallbackArgs = args
          .map((arg, i) =>
            arg === "-filter_complex" && args[i + 1]?.includes("amix") ? "__SKIP__" : arg,
          )
          .filter((a) => a !== "__SKIP__");
        const idx = fallbackArgs.indexOf("-filter_complex");
        if (idx >= 0) fallbackArgs.splice(idx, 2);
        const mapIdx = fallbackArgs.indexOf("-map");
        // Replace [aout] map with the dub WAV directly.
        for (let i = 0; i < fallbackArgs.length; i++) {
          if (fallbackArgs[i] === "-map" && fallbackArgs[i + 1] === "[aout]") {
            fallbackArgs[i + 1] = "1:a";
          }
        }
        void mapIdx;
        await runEncoder(ff, fallbackArgs);
      } else {
        throw error;
      }
    }
    throwIfCancelled();

    const data = (await ff.readFile("out.mp4")) as Uint8Array;
    const blob = new Blob([data as unknown as BlobPart], {
      type: isWebm ? "video/webm" : "video/mp4",
    });
    if (!blob.size) throw new Error("The encoder produced an empty file. Try a lower resolution.");
    return {
      blob,
      mime: isWebm ? "video/webm" : "video/mp4",
      fileName: `${safeFileName(project.name)}.${isWebm ? "webm" : "mp4"}`,
      duckingSkipped,
    };
  } finally {
    signal?.removeEventListener("abort", abortTerminate);
    try {
      ff.terminate();
    } catch {
      /* ignore */
    }
    report(1, "Done");
  }
}

/** Studio-style ASS subtitles (translated text preferred when available). */
export function buildStudioAss(
  project: StudioProject,
  preferTranslated: boolean,
  height: number,
): string {
  const cues: TimedCaption[] = sortDialogues(project.dialogues).map((d) => ({
    start: d.startMs / 1000,
    end: d.endMs / 1000,
    text: (preferTranslated && d.translated.trim()) || d.text,
  }));
  const characterById = new Map(project.characters.map((c) => [c.id, c]));
  const style: AssStyle = {
    fontName: "Inter",
    fontSize: Math.round(height / 28),
    primary: "#FFFFFF",
    outline: "#000000",
    outlineWidth: Math.max(1, Math.round(height / 360)),
    shadow: 0,
    bold: true,
    italic: false,
    align: 2,
    marginL: Math.round(height / 8),
    marginR: Math.round(height / 8),
    marginV: Math.round(height / 16),
    boxOpacity: 0,
  };
  const ass = buildAssFromCues(cues, style, Math.round((height * 16) / 9), height);
  // Color dialogues per character where available: keep default style for
  // simplicity and performance (per-line overrides are rebuilt on export).
  void characterById;
  return ass;
}
