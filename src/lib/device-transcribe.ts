// On-device speech recognition (and long-text on-device TTS helpers) using
// @huggingface/transformers. Runs entirely in the browser (WASM/WebGPU):
// no API key, no upload — audio never leaves the device.
//
// Used by the "device" transcription provider so Transcribe, Voice Dubbing
// and the Multi-Character Studio work with zero setup.

type Timestamp = [number, number | null];

type WhisperChunk = { text: string; timestamp: Timestamp };

type WhisperOutput = { text: string; chunks?: WhisperChunk[] };

type AsrPipeline = (
  audio: Float32Array,
  options: Record<string, unknown>,
) => Promise<WhisperOutput>;

export const DEVICE_ASR_MODELS = [
  {
    label: "Whisper Tiny (fast, ~25 MB)",
    value: "Xenova/whisper-tiny",
  },
  {
    label: "Whisper Base (better, ~45 MB)",
    value: "Xenova/whisper-base",
  },
  {
    label: "Whisper Small (best, ~120 MB)",
    value: "Xenova/whisper-small",
  },
] as const;

export const DEFAULT_DEVICE_ASR_MODEL = "Xenova/whisper-base";

// Lazily loaded ASR pipeline, one instance per model id (kept for the session).
const pipelineCache = new Map<string, Promise<AsrPipeline>>();

function modelIdFromConfig(model?: string): string {
  const raw = (model ?? "").trim().toLowerCase();
  if (raw.includes("tiny")) return "Xenova/whisper-tiny";
  if (raw.includes("base") || raw === "whisper-1") return "Xenova/whisper-base";
  if (raw.includes("small")) return "Xenova/whisper-small";
  if (raw.startsWith("xenova/") || raw.startsWith("onnx-community/")) return raw;
  return DEFAULT_DEVICE_ASR_MODEL;
}

async function loadAsrPipeline(
  modelId: string,
  onProgress?: (pct: number, label: string) => void,
): Promise<AsrPipeline> {
  const cached = pipelineCache.get(modelId);
  if (cached) return cached;
  const promise = (async () => {
    const t = await import("@huggingface/transformers");
    const seen = new Map<string, number>();
    const progress_callback = (p: { status?: string; file?: string; progress?: number }) => {
      if (!onProgress) return;
      if (p?.status === "progress" && typeof p.progress === "number") {
        const file = p.file ?? "model";
        seen.set(file, p.progress);
        const values = [...seen.values()];
        const avg = values.reduce((a, b) => a + b, 0) / values.length;
        onProgress(Math.round(avg), `Loading Whisper model (${Math.round(avg)}%)`);
      } else if (p?.status === "ready") {
        onProgress(100, "Whisper ready");
      }
    };
    // Model downloads can stall on flaky networks — retry the load a couple
    // of times; finished files stay in the browser cache, so each retry
    // effectively resumes from where the previous one got to.
    let transcriber: AsrPipeline | undefined;
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        onProgress?.(0, `Retrying model download (${attempt + 1}/3)…`);
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
      try {
        transcriber = (await t.pipeline("automatic-speech-recognition", modelId, {
          dtype: "q8",
          progress_callback,
        })) as unknown as AsrPipeline;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!transcriber) {
      throw new Error(
        `Could not download the on-device Whisper model (network issue): ${
          lastErr instanceof Error ? lastErr.message : String(lastErr)
        }. Press Transcribe / Dub it again — finished parts are cached and the download resumes.`,
      );
    }
    return transcriber;
  })();
  pipelineCache.set(modelId, promise);
  // If the load fails, drop the failed promise so the next attempt retries.
  promise.catch(() => pipelineCache.delete(modelId));
  return promise;
}

/** Decode any audio/video blob to mono 16 kHz Float32 PCM. */
export async function decodeToPcm16k(blob: Blob): Promise<Float32Array> {
  const AudioCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) throw new Error("This browser cannot decode audio on-device.");
  const ctx = new AudioCtor();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    // Mixdown to mono
    let mono: Float32Array;
    if (decoded.numberOfChannels === 1) {
      mono = new Float32Array(decoded.getChannelData(0));
    } else {
      const left = decoded.getChannelData(0);
      const right = decoded.getChannelData(1);
      mono = new Float32Array(left.length);
      for (let i = 0; i < left.length; i++) mono[i] = (left[i] + right[i]) / 2;
    }
    // Resample to 16 kHz via OfflineAudioContext
    const targetRate = 16000;
    if (Math.abs(decoded.sampleRate - targetRate) < 1) return mono;
    const offline = new OfflineAudioContext(
      1,
      Math.max(1, Math.ceil(decoded.duration * targetRate)),
      targetRate,
    );
    const src = offline.createBufferSource();
    // Re-wrap the mono samples in a 1-channel buffer at the original rate
    const buf = ctx.createBuffer(1, mono.length, decoded.sampleRate);
    buf.getChannelData(0).set(mono);
    src.buffer = buf;
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    return new Float32Array(rendered.getChannelData(0));
  } finally {
    void ctx.close().catch(() => {});
  }
}

function pad2(n: number): string {
  return n.toFixed(0).padStart(2, "0");
}

function srtTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${pad2(h)}:${pad2(m)}:${pad2(ss)},${String(ms).padStart(3, "0")}`;
}

export function deviceChunksToSrt(chunks: WhisperChunk[]): string {
  const out: string[] = [];
  let n = 1;
  for (const c of chunks) {
    const text = (c.text ?? "").trim();
    if (!text) continue;
    const [start, end] = c.timestamp ?? [0, null];
    const startSec = start ?? 0;
    const endSec = end ?? startSec + Math.max(1, text.length / 14);
    out.push(
      `${n}\n${srtTime(startSec)} --> ${srtTime(Math.max(endSec, startSec + 0.4))}\n${text}`,
    );
    n += 1;
  }
  return out.join("\n\n");
}

export type DeviceTranscribeResult = {
  text: string;
  srt: string;
  model: string;
};

export function isDeviceTranscriptionProvider(providerId?: string): boolean {
  return providerId === "device";
}

/** Whether Whisper is fed an explicit spoken-language hint. */
function whisperLanguageHint(lang?: string): string | undefined {
  const l = (lang ?? "").trim().toLowerCase();
  if (!l || l === "auto" || l.length < 2) return undefined;
  return l;
}

/**
 * Transcribe one media chunk fully on-device.
 * Returns transcript text plus a timestamped SRT (chunk-level timing).
 */
export async function deviceTranscribeBlob(
  blob: Blob,
  opts: {
    language?: string;
    model?: string;
    onProgress?: (pct: number, label: string) => void;
  } = {},
): Promise<DeviceTranscribeResult> {
  const modelId = modelIdFromConfig(opts.model);
  opts.onProgress?.(4, "Decoding audio…");
  const pcm = await decodeToPcm16k(blob);
  if (!pcm.length) throw new Error("No decodable audio found in this chunk.");
  opts.onProgress?.(8, "Loading Whisper model…");
  const asr = await loadAsrPipeline(modelId, opts.onProgress);
  opts.onProgress?.(12, "Transcribing on-device…");

  const language = whisperLanguageHint(opts.language);
  const baseOptions: Record<string, unknown> = {
    return_timestamps: true,
    chunk_length_s: 30,
    stride_length_s: 5,
    task: "transcribe",
  };

  let output: WhisperOutput;
  try {
    output = await asr(pcm, language ? { ...baseOptions, language } : baseOptions);
  } catch (err) {
    // Some model/language combinations reject the language hint — retry auto.
    if (language) {
      output = await asr(pcm, baseOptions);
    } else {
      throw err instanceof Error ? err : new Error(String(err));
    }
  }

  const text = (output?.text ?? "").replace(/\s+/g, " ").trim();
  const srt = output?.chunks?.length ? deviceChunksToSrt(output.chunks) : "";
  opts.onProgress?.(100, "Done");
  if (!text) throw new Error("No speech found in this part. The transcript is kept for resume.");
  return { text, srt, model: modelId };
}

// ---------------------------------------------------------------------------
// On-device TTS for long text: split into sentence-sized chunks, synthesize
// each with the browser SpeechT5 engine, then concat into one WAV.
// ---------------------------------------------------------------------------

async function decodePcm(blob: Blob): Promise<{ data: Float32Array; rate: number }> {
  const AudioCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtor();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const ch = decoded.getChannelData(0);
    return { data: new Float32Array(ch), rate: decoded.sampleRate };
  } finally {
    void ctx.close().catch(() => {});
  }
}

function floatToWav(pcm: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const writeStr = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint32(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  let off = 44;
  for (let i = 0; i < pcm.length; i++, off += 2) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export function splitForSpeechT5(text: string, maxChars = 420): string[] {
  const sentences = text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const parts: string[] = [];
  let current = "";
  for (const s of sentences) {
    if (s.length > maxChars) {
      if (current) parts.push(current);
      current = "";
      for (let i = 0; i < s.length; i += maxChars) parts.push(s.slice(i, i + maxChars));
      continue;
    }
    if ((current + " " + s).trim().length > maxChars) {
      if (current) parts.push(current);
      current = s;
    } else {
      current = (current + " " + s).trim();
    }
  }
  if (current) parts.push(current);
  return parts.length ? parts : [text.slice(0, maxChars)];
}

/**
 * Long-text on-device synthesis. Returns a single WAV blob. Slow but free —
 * the fallback path when no cloud TTS key is configured.
 */
export async function synthesizeBrowserLong(
  text: string,
  opts: {
    characterId?: string;
    onProgress?: (pct: number, label: string) => void;
  } = {},
): Promise<Blob> {
  const { synthesizeBrowser } = await import("@/lib/browser-clone");
  const parts = splitForSpeechT5(text);
  const decoded: Array<{ data: Float32Array; rate: number }> = [];
  for (let i = 0; i < parts.length; i++) {
    opts.onProgress?.(
      Math.round((i / parts.length) * 90),
      `On-device voice: part ${i + 1}/${parts.length}…`,
    );
    const blob = await synthesizeBrowser({ text: parts[i], characterId: opts.characterId });
    decoded.push(await decodePcm(blob));
  }
  if (!decoded.length) throw new Error("The on-device engine produced no audio.");
  const rate = decoded[0].rate;
  const gap = Math.round(rate * 0.18); // small pause between parts
  const total =
    decoded.reduce((a, d) => a + d.data.length, 0) + gap * Math.max(0, decoded.length - 1);
  const merged = new Float32Array(total);
  let off = 0;
  for (let i = 0; i < decoded.length; i++) {
    let d = decoded[i].data;
    if (decoded[i].rate !== rate) {
      // Crude linear resample if the engine ever returns a different rate.
      const ratio = decoded[i].rate / rate;
      const out = new Float32Array(Math.round(d.length / ratio));
      for (let j = 0; j < out.length; j++) {
        const src = j * ratio;
        const i0 = Math.floor(src);
        const i1 = Math.min(d.length - 1, i0 + 1);
        out[j] = d[i0] + (d[i1] - d[i0]) * (src - i0);
      }
      d = out;
    }
    merged.set(d, off);
    off += d.length + gap;
  }
  opts.onProgress?.(100, "On-device voice ready");
  return floatToWav(merged, rate);
}
