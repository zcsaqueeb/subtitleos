// Browser-only open-source voice synthesis using @huggingface/transformers.
// Runs entirely on-device (WebGPU/WASM); no API key, no upload.
// Quality is meaningfully below cloud providers — labeled "experimental" in UI.
//
// Public API:
//   - saveCloneSample(characterId, blob) — store a sample WAV/MP3 in IndexedDB.
//   - hasCloneSample(characterId)
//   - synthesizeBrowser({ text, characterId? }) — returns a Blob (audio/wav).

const DB_NAME = "subtitleos-browser-clone";
const STORE = "samples";
const MODEL_ID = "Xenova/speecht5_tts";
const VOCODER_ID = "Xenova/speecht5_hifigan";
const DEFAULT_EMBEDDING_URL =
  "https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/speaker_embeddings.bin";

type Sample = { id: string; blob: Blob; savedAt: number };

async function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCloneSample(characterId: string, blob: Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put({ id: characterId, blob, savedAt: Date.now() } satisfies Sample);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function hasCloneSample(characterId: string): Promise<boolean> {
  try {
    const db = await openDb();
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(characterId);
      req.onsuccess = () => resolve(!!req.result);
      req.onerror = () => resolve(false);
    });
  } catch {
    return false;
  }
}

async function getSample(characterId: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    return await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(characterId);
      req.onsuccess = () => resolve((req.result as Sample | undefined)?.blob ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

// Lazily loaded engine (heavy model, ~200MB first download).
//
// NOTE: we do NOT use transformers.js `pipeline("text-to-speech", …)` here.
// In v4.3.x the pipeline (a) marks the task as text-only so the SpeechT5
// processor never loads, and (b) its waveform post-processing assumes a 2-D
// tensor while SpeechT5 returns 1-D — both bugs yield empty/broken audio.
// Assembling tokenizer + model + vocoder manually and calling
// `generate_speech` directly is the documented, working path.
type SpeechT5Engine = {
  tokenizer: any;
  model: any;
  vocoder: any;
  sampleRate: number;
};
let _engine: SpeechT5Engine | null = null;
let _loadingPromise: Promise<SpeechT5Engine> | null = null;

async function loadEngine(onProgress?: (p: number) => void): Promise<SpeechT5Engine> {
  if (_engine) return _engine;
  if (_loadingPromise) return _loadingPromise;
  _loadingPromise = (async () => {
    const t = await import("@huggingface/transformers");
    const opts = {
      dtype: "fp32" as const,
      progress_callback: (p: any) => {
        if (onProgress && typeof p?.progress === "number") onProgress(p.progress);
      },
    };
    const [tokenizer, processor, model, vocoder] = await Promise.all([
      t.AutoTokenizer.from_pretrained(MODEL_ID, opts),
      t.AutoProcessor.from_pretrained(MODEL_ID, opts),
      t.AutoModelForTextToSpectrogram.from_pretrained(MODEL_ID, opts),
      t.AutoModel.from_pretrained(VOCODER_ID, opts),
    ]);
    const sampleRate: number =
      (processor as any)?.feature_extractor?.config?.sampling_rate ?? 16000;
    _engine = { tokenizer, model, vocoder, sampleRate };
    return _engine;
  })();
  return _loadingPromise;
}

async function fetchDefaultSpeakerEmbedding(): Promise<Float32Array> {
  const r = await fetch(DEFAULT_EMBEDDING_URL);
  const buf = await r.arrayBuffer();
  return new Float32Array(buf);
}

// Derive a very rough speaker embedding from the user's sample by taking the
// first 512 mean-pooled float samples of the decoded audio. This is a stand-in:
// true x-vector extraction would need a separate speaker-encoder model. It gives
// the model *some* per-user variation while keeping the runtime lean.
async function embedFromSample(blob: Blob): Promise<Float32Array> {
  const arrayBuf = await blob.arrayBuffer();
  const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
  try {
    const audio = await ctx.decodeAudioData(arrayBuf.slice(0));
    const ch = audio.getChannelData(0);
    const out = new Float32Array(512);
    const step = Math.max(1, Math.floor(ch.length / 512));
    for (let i = 0; i < 512; i++) {
      let sum = 0;
      const start = i * step;
      const end = Math.min(ch.length, start + step);
      for (let j = start; j < end; j++) sum += ch[j];
      out[i] = sum / Math.max(1, end - start);
    }
    // Mix ~30% sample signature into the default embedding for stability.
    const def = await fetchDefaultSpeakerEmbedding();
    const mixed = new Float32Array(def.length);
    for (let i = 0; i < def.length; i++) {
      mixed[i] = def[i] * 0.7 + (out[i % out.length] ?? 0) * 0.3;
    }
    return mixed;
  } finally {
    ctx.close();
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
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  let off = 44;
  for (let i = 0; i < pcm.length; i++, off += 2) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export async function synthesizeBrowser(opts: {
  text: string;
  characterId?: string;
  onLoadProgress?: (p: number) => void;
}): Promise<Blob> {
  const text = opts.text.trim();
  if (!text) throw new Error("Empty text");
  const engine = await loadEngine(opts.onLoadProgress);
  const sample = opts.characterId ? await getSample(opts.characterId) : null;
  const data = sample ? await embedFromSample(sample) : await fetchDefaultSpeakerEmbedding();
  const t = await import("@huggingface/transformers");
  const speaker_embeddings = new t.Tensor("float32", data, [1, data.length]);
  const { input_ids } = engine.tokenizer(text.slice(0, 500), {
    padding: true,
    truncation: true,
  });
  const { waveform } = await engine.model.generate_speech(input_ids, speaker_embeddings, {
    vocoder: engine.vocoder,
  });
  const audio: Float32Array = waveform.data;
  if (!audio || audio.length === 0) {
    throw new Error("The on-device engine produced no audio — try again or use a cloud voice.");
  }
  return floatToWav(audio, engine.sampleRate);
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
