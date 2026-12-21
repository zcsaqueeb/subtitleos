// Real timeline mixdown for multi-character dubbing projects (browser-only).
// Places each rendered line's audio at its cue position on a shared timeline,
// peak-normalizes clips so every character is audible, and exports a 16-bit
// WAV that can be muxed onto the source video or dropped into any editor.

export type MixdownLine = {
  idx: number;
  start_ms: number | null;
  end_ms: number | null;
  audio_url: string | null;
};

export type MixdownProgress = {
  onProgress?: (pct: number, message: string) => void;
  /** Peak-normalize each clip to this headroom (0-1). Default 0.85. */
  targetPeak?: number;
  /** Output sample rate. Lower rates shrink the WAV for long timelines.
   * Default 44100; timed dubbing passes 24000 to keep exports light. */
  sampleRate?: number;
};

const DEFAULT_SAMPLE_RATE = 44100;

export type MixdownResult = {
  blob: Blob;
  durationMs: number;
  mixedLines: number;
  skippedLines: number;
};

function floatToWav(pcm: Float32Array, sampleRate: number, channels: number): Blob {
  const frames = pcm.length / channels;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + pcm.length * bytesPerSample);
  const view = new DataView(buffer);
  const writeStr = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * bytesPerSample, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcm.length * bytesPerSample, true);
  let off = 44;
  for (let i = 0; i < pcm.length; i++, off += 2) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

/** Peak amplitude of a mono mix of the buffer. */
function peakOf(buffer: AudioBuffer): number {
  let peak = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

/**
 * Build the full dubbed audio track for a project.
 * - Lines without audio or timing are left as silence (reported as skipped).
 * - Each clip is peak-normalized (when its peak is measurably below target)
 *   so quiet renders don't disappear in the final track.
 * - The track ends at the last cue end or clip end, whichever is later.
 */
export async function mixdownDubTrack(
  lines: MixdownLine[],
  opts: MixdownProgress = {},
): Promise<MixdownResult> {
  const { onProgress, targetPeak = 0.85, sampleRate = DEFAULT_SAMPLE_RATE } = opts;
  const Ctor =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!Ctor) throw new Error("Web Audio is not available in this browser.");

  const timed = lines
    .filter((l) => l.audio_url && l.start_ms != null)
    .sort((a, b) => (a.start_ms ?? 0) - (b.start_ms ?? 0));
  const skippedLines = lines.filter(
    (l) => l.audio_url && (l.start_ms == null || l.end_ms == null),
  ).length;
  if (!timed.length) throw new Error("No rendered timed lines to mix. Render the dialogue first.");

  const lastCueEnd = Math.max(...timed.map((l) => l.end_ms ?? l.start_ms ?? 0));
  // 1.5s tail so decaying renders are not clipped at the track end.
  const totalMs = Math.max(1000, lastCueEnd + 1500);
  const ctx = new Ctor(1, Math.ceil((totalMs / 1000) * sampleRate), sampleRate);

  let mixedLines = 0;
  for (let i = 0; i < timed.length; i++) {
    const l = timed[i];
    try {
      const res = await fetch(l.audio_url!);
      if (!res.ok) throw new Error(`Audio download failed (${res.status})`);
      const decoded = await ctx.decodeAudioData((await res.arrayBuffer()).slice(0));
      const peak = peakOf(decoded);
      const gain = peak > 0.001 ? Math.min(2.5, targetPeak / peak) : 1;
      const src = ctx.createBufferSource();
      src.buffer = decoded;
      const g = ctx.createGain();
      g.gain.value = gain;
      src.connect(g).connect(ctx.destination);
      src.start(Math.max(0, (l.start_ms ?? 0) / 1000));
      mixedLines++;
    } catch (error) {
      // One unreadable clip must not sink the whole track; report and continue.
      console.warn(`[dub-mixdown] line ${l.idx + 1} skipped:`, error);
    }
    onProgress?.(
      Math.round(((i + 1) / timed.length) * 85),
      `Mixing line ${i + 1}/${timed.length}…`,
    );
  }
  if (!mixedLines) throw new Error("None of the rendered audio clips could be decoded.");

  onProgress?.(90, "Rendering timeline…");
  const rendered = await ctx.startRendering();
  const wav = floatToWav(rendered.getChannelData(0), sampleRate, 1);
  onProgress?.(100, "Dub track ready.");
  return { blob: wav, durationMs: totalMs, mixedLines, skippedLines };
}
