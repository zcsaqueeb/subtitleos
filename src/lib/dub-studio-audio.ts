// SubtitleOS Movie Dubbing Studio — audio DSP utilities.
// Shared effect chain (live + offline render), WAV encoding, waveform peaks,
// speech-onset detection and the offline mixdown used at export time.
// All processing is non-destructive: source blobs are never modified.

import type { StudioVoiceFx } from "./dub-studio-model";
import { FX_LABEL } from "./dub-studio-model";

// ---------------------------------------------------------------------------
// WAV encoding (16-bit PCM) — single shared writer
// ---------------------------------------------------------------------------

export function encodeWav(channels: Float32Array[], sampleRate: number): Blob {
  const length = channels[0]?.length ?? 0;
  const numChannels = Math.max(1, channels.length);
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const data = channels[ch] ?? channels[0];
      const sample = Math.max(-1, Math.min(1, data[i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: "audio/wav" });
}

// ---------------------------------------------------------------------------
// Voice effect chain — used identically for live monitoring / recording and
// for the offline export render, so what you hear is what you get.
// ---------------------------------------------------------------------------

export type FxContext = {
  createBiquadFilter: AudioContext["createBiquadFilter"];
  createDelay: AudioContext["createDelay"];
  createGain: AudioContext["createGain"];
  createDynamicsCompressor: AudioContext["createDynamicsCompressor"];
  sampleRate: number;
};

type MiniCtx = Pick<
  AudioContext,
  "createBiquadFilter" | "createDelay" | "createGain" | "createDynamicsCompressor" | "sampleRate"
>;

/**
 * Build the effect chain for a voice preset. Returns the final node the
 * caller should connect into its destination / track input.
 */
export function buildStudioFx(ctx: MiniCtx, fx: StudioVoiceFx): AudioNode {
  const f = (type: BiquadFilterType, freq: number, gain = 0, q = 1) => {
    const n = ctx.createBiquadFilter();
    n.type = type;
    n.frequency.value = freq;
    n.gain.value = gain;
    n.Q.value = q;
    return n;
  };
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = fx === "studio" ? -18 : -24;
  comp.ratio.value = fx === "studio" ? 4 : 3;
  comp.attack.value = 0.004;
  comp.release.value = 0.18;

  let last: AudioNode | null = null;
  const chain = (...nodes: AudioNode[]) => {
    for (const n of nodes) {
      if (last) last.connect(n);
      last = n;
    }
  };

  switch (fx) {
    case "warm":
      chain(f("lowshelf", 250, 5), f("highshelf", 6000, -3));
      break;
    case "deep":
      chain(f("lowshelf", 180, 8), f("peaking", 1200, -4, 1), f("lowpass", 5000));
      break;
    case "bright":
      chain(f("highshelf", 4000, 6), f("highpass", 90));
      break;
    case "radio":
      chain(f("highpass", 400), f("lowpass", 3200), f("peaking", 1500, 6, 1.2));
      break;
    case "studio":
      // Light presence lift + gentle de-esser around 6.5 kHz.
      chain(f("highpass", 70), f("peaking", 2800, 2.5, 0.9), f("peaking", 6500, -2.5, 2.2));
      break;
    case "echo": {
      const input = ctx.createGain();
      const mix = ctx.createGain();
      const delay = ctx.createDelay(1);
      delay.delayTime.value = 0.18;
      const fb = ctx.createGain();
      fb.gain.value = 0.3;
      input.connect(mix);
      input.connect(delay);
      delay.connect(fb);
      fb.connect(delay);
      delay.connect(mix);
      last = input;
      // Route the echo mix through the tail.
      mix.connect(comp);
      last = comp;
      return last;
    }
    case "natural":
    default:
      break;
  }
  chain(comp);
  return last ?? comp;
}

export const fxLabel = (fx: StudioVoiceFx) => FX_LABEL[fx];

// ---------------------------------------------------------------------------
// Waveform peaks — min/max pairs per bucket, normalized to 0..1
// ---------------------------------------------------------------------------

export function computePeaks(buffer: AudioBuffer, buckets = 900): Float32Array {
  const out = new Float32Array(buckets);
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / buckets));
  let peak = 0.0001;
  for (let b = 0; b < buckets; b++) {
    const start = b * step;
    const end = Math.min(data.length, start + step);
    let max = 0;
    for (let i = start; i < end; i += 2) {
      const v = Math.abs(data[i]);
      if (v > max) max = v;
    }
    out[b] = max;
    if (max > peak) peak = max;
  }
  for (let b = 0; b < buckets; b++) out[b] = out[b] / peak;
  return out;
}

/** Decode any Blob into an AudioBuffer via a temporary AudioContext. */
export async function decodeBlob(blob: Blob, ctx?: BaseAudioContext): Promise<AudioBuffer> {
  const arrayBuffer = await blob.arrayBuffer();
  if (ctx) return ctx.decodeAudioData(arrayBuffer.slice(0));
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const temp = new Ctor();
  try {
    return await temp.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    void temp.close().catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------
// Speech activity detection (for alignment suggestions)
// ---------------------------------------------------------------------------

/**
 * Find the first moment with sustained speech energy in a decoded buffer.
 * Returns null for an effectively silent recording.
 */
export function speechOnsetMs(buffer: AudioBuffer, threshold = 0.035): number | null {
  const data = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const win = Math.floor(sr * 0.02); // 20 ms windows
  let loudRun = 0;
  const needed = 8; // ~160 ms of continuous energy
  for (let i = 0; i + win < data.length; i += win) {
    let sum = 0;
    for (let j = i; j < i + win; j += 2) sum += data[j] * data[j];
    const rms = Math.sqrt(sum / (win / 2));
    if (rms > threshold) {
      loudRun++;
      if (loudRun >= needed) return Math.round(((i - (needed - 1) * win) / sr) * 1000);
    } else {
      loudRun = 0;
    }
  }
  return null;
}

/** Rough speech ratio (0..1) — used for the recording quality hint. */
export function speechRatio(buffer: AudioBuffer, threshold = 0.03): number {
  const data = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const win = Math.floor(sr * 0.02);
  let loud = 0;
  let total = 0;
  for (let i = 0; i + win < data.length; i += win) {
    let sum = 0;
    for (let j = i; j < i + win; j += 2) sum += data[j] * data[j];
    total++;
    if (Math.sqrt(sum / (win / 2)) > threshold) loud++;
  }
  return total ? loud / total : 0;
}

/**
 * Alignment suggestion for a take against its dialogue window:
 * how many ms the take's first speech should move to land on the cue start.
 */
export function suggestOffsetMs(
  buffer: AudioBuffer,
  dialogueStartMs: number,
  takeStartMs: number,
  leadMs: number,
): number | null {
  const onset = speechOnsetMs(buffer);
  if (onset == null) return null;
  const speechAbs = takeStartMs + onset;
  const target = dialogueStartMs - leadMs;
  return Math.round(target - speechAbs);
}

// ---------------------------------------------------------------------------
// Offline mixdown — renders every audible clip through the same signal path
// as the live engine (track gain/pan, clip gain, fades, voice FX, master
// EQ + compressor). Used for the WAV the exporter feeds into ffmpeg.
// ---------------------------------------------------------------------------

export type MixdownSource = { key: string; buffer: AudioBuffer };

export type StudioMixdownOptions = {
  sampleRate?: number;
  /** master(ms, elapsed) — progress 0..1 with a short label. */
  onProgress?: (pct: number, label: string) => void;
};

export type StudioMixdownInput = {
  durationMs: number;
  tracks: Array<{
    id: string;
    volume: number;
    pan: number;
    muted: boolean;
    solo: boolean;
  }>;
  clips: Array<{
    id: string;
    sourceId: string;
    trackId: string;
    startMs: number;
    durationMs: number;
    trimInMs: number;
    gain: number;
    fadeInMs: number;
    fadeOutMs: number;
    muted: boolean;
    fx: StudioVoiceFx; // applied for take clips (asset clips: passthrough)
    isTake: boolean;
  }>;
  buffers: Map<string, AudioBuffer>; // mediaKey -> decoded buffer
  mixer: {
    masterVolume: number;
    eqLowDb: number;
    eqMidDb: number;
    eqHighDb: number;
    compressorEnabled: boolean;
    compressorThresholdDb: number;
    compressorRatio: number;
  };
};

export async function renderStudioMixdown(
  input: StudioMixdownInput,
  opts: StudioMixdownOptions = {},
): Promise<{ blob: Blob; durationMs: number; mixedClips: number; skippedClips: number }> {
  const sampleRate = opts.sampleRate ?? 44100;
  const durationSec = Math.max(0.5, input.durationMs / 1000);
  const OfflineCtor =
    (window as unknown as { OfflineAudioContext?: typeof OfflineAudioContext })
      .OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtor) throw new Error("Offline audio rendering is not supported in this browser.");
  const ctx = new OfflineCtor(2, Math.ceil(durationSec * sampleRate) + sampleRate, sampleRate);

  // Master chain: EQ -> optional compressor -> master gain.
  const eqLow = ctx.createBiquadFilter();
  eqLow.type = "lowshelf";
  eqLow.frequency.value = 200;
  eqLow.gain.value = input.mixer.eqLowDb;
  const eqMid = ctx.createBiquadFilter();
  eqMid.type = "peaking";
  eqMid.frequency.value = 1500;
  eqMid.Q.value = 0.9;
  eqMid.gain.value = input.mixer.eqMidDb;
  const eqHigh = ctx.createBiquadFilter();
  eqHigh.type = "highshelf";
  eqHigh.frequency.value = 5000;
  eqHigh.gain.value = input.mixer.eqHighDb;
  const master = ctx.createGain();
  master.gain.value = input.mixer.masterVolume;

  eqLow.connect(eqMid).connect(eqHigh);
  let tail: AudioNode = eqHigh;
  if (input.mixer.compressorEnabled) {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = input.mixer.compressorThresholdDb;
    comp.ratio.value = input.mixer.compressorRatio;
    comp.attack.value = 0.005;
    comp.release.value = 0.2;
    eqHigh.connect(comp);
    tail = comp;
  }
  tail.connect(master);
  master.connect(ctx.destination);

  const soloActive = input.tracks.some((t) => t.solo);
  const audible = (t: { muted: boolean; solo: boolean }) => (soloActive ? t.solo : !t.muted);

  const trackNodes = new Map<string, { gain: GainNode; pan: StereoPannerNode }>();
  for (const track of input.tracks) {
    const gain = ctx.createGain();
    gain.gain.value = audible(track) ? track.volume : 0;
    const pan = ctx.createStereoPanner();
    pan.pan.value = track.pan;
    gain.connect(pan);
    pan.connect(eqLow);
    trackNodes.set(track.id, { gain, pan });
  }

  let mixed = 0;
  let skipped = 0;
  const total = input.clips.filter((c) => !c.muted).length || 1;
  let done = 0;

  for (const clip of input.clips) {
    const nodes = trackNodes.get(clip.trackId);
    if (!nodes || clip.muted || !audible({ muted: clip.muted, solo: false })) {
      if (!clip.muted) skipped++;
      continue;
    }
    const buffer =
      input.buffers.get(`take:${clip.sourceId}`) ?? input.buffers.get(`asset:${clip.sourceId}`);
    if (!buffer) {
      skipped++;
      continue;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    // Clip gain + fades.
    const clipGain = ctx.createGain();
    const t0 = clip.startMs / 1000;
    const t1 = t0 + clip.durationMs / 1000;
    const fi = Math.max(0, Math.min(clip.fadeInMs, clip.durationMs)) / 1000;
    const fo = Math.max(0, Math.min(clip.fadeOutMs, clip.durationMs)) / 1000;
    clipGain.gain.setValueAtTime(fi > 0 ? 0.0001 : clip.gain, t0);
    if (fi > 0) clipGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, clip.gain), t0 + fi);
    if (fo > 0) {
      clipGain.gain.setValueAtTime(Math.max(0.0001, clip.gain), Math.max(t0, t1 - fo));
      clipGain.gain.exponentialRampToValueAtTime(0.0001, t1);
    }

    let head: AudioNode = src;
    if (clip.isTake && clip.fx !== "natural") {
      head = buildStudioFx(ctx, clip.fx);
      src.connect(head);
    }
    src.connect(clipGain);
    clipGain.connect(nodes.gain);

    const when = Math.max(0, t0);
    const offsetSec = Math.max(0, Math.min(buffer.duration - 0.01, clip.trimInMs / 1000));
    const playSec = Math.max(0.02, Math.min(clip.durationMs / 1000, buffer.duration - offsetSec));
    try {
      src.start(when, offsetSec, playSec);
      mixed++;
    } catch {
      skipped++;
    }
    done++;
    opts.onProgress?.(done / total, `Mixing clip ${done}/${total}`);
  }

  const rendered = await ctx.startRendering();
  const left = rendered.getChannelData(0);
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;
  opts.onProgress?.(1, "Encoding WAV");
  const blob = encodeWav([Float32Array.from(left), Float32Array.from(right)], sampleRate);
  return {
    blob,
    durationMs: Math.round((rendered.duration || durationSec) * 1000),
    mixedClips: mixed,
    skippedClips: skipped,
  };
}
