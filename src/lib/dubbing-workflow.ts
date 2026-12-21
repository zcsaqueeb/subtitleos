import { captionsToSrt, parseTimedCaptions } from "./media-tools";

export type DubCue = {
  id: string;
  start_ms: number;
  end_ms: number;
  text: string;
};

/** Rough spoken-duration estimate, mirroring the studio engine's heuristics. */
export function estimateSpeechMs(text: string): number {
  const t = (text ?? "").trim();
  if (!t) return 0;
  const words = t.split(/\s+/).filter(Boolean).length;
  return Math.max(500, Math.round((words / 155) * 60000 + t.length * 55));
}

/**
 * TTS pace factor that squeezes a clip into its original cue window.
 * Returns 1 (natural pace) when the line already fits; otherwise a speed-up
 * factor clamped to the same range the Multi-Character engine uses.
 */
export function paceForWindow(estimatedMs: number, windowMs: number, max = 1.15): number {
  if (!estimatedMs || !windowMs) return 1;
  const ratio = estimatedMs / Math.max(1, windowMs * 0.92);
  if (ratio <= 1) return 1;
  return Math.min(max, Math.max(1, ratio));
}

/**
 * Convert parsed SRT cues (seconds) into timed dub cues (milliseconds).
 * `texts` optionally overrides each cue's text (translated line-by-line).
 */
export function buildDubCues(
  cues: Array<{ start: number; end: number; text: string }>,
  texts?: Array<string | undefined>,
): DubCue[] {
  const out: DubCue[] = [];
  cues.forEach((c, i) => {
    const text = (texts?.[i] ?? c.text ?? "").trim();
    if (!text) return;
    const start = Math.max(0, Math.round(c.start * 1000));
    const end = Math.max(start + 200, Math.round(c.end * 1000));
    out.push({ id: `c${i}`, start_ms: start, end_ms: end, text });
  });
  return out;
}

export function dubAudioFilter(offset: number, end: number | null, volume: number): string {
  const trimStart = Math.max(0, -offset);
  const duration = end == null ? null : Math.max(0, end - Math.max(0, offset));
  const trim = `atrim=start=${trimStart}${duration == null ? "" : `:duration=${duration}`},asetpts=PTS-STARTPTS`;
  return `${trim},adelay=${Math.max(0, Math.round(offset * 1000))}:all=1,volume=${volume.toFixed(2)},apad`;
}

export function normalizeDubScript(text: string): string {
  const cues = parseTimedCaptions(text);
  return cues.length ? captionsToSrt(cues) : text.trim();
}

export function mediaExtension(mime: string): string {
  return mime.includes("wav")
    ? "wav"
    : mime.includes("webm")
      ? "webm"
      : mime.includes("ogg")
        ? "ogg"
        : "mp3";
}
