// Client-side audio duration measurement using the Web Audio API.
// After a TTS render the server only knows a text-based estimate; decoding the
// real audio here gives the validation gate true rendered durations.

let sharedCtx: AudioContext | null = null;

function getCtx(): AudioContext {
  if (!sharedCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error("Web Audio is not available in this browser.");
    sharedCtx = new Ctor();
  }
  return sharedCtx;
}

export async function decodeAudio(dataUrlOrBlobUrl: string): Promise<AudioBuffer> {
  const res = await fetch(dataUrlOrBlobUrl);
  if (!res.ok) throw new Error(`Audio download failed (${res.status})`);
  const buf = await res.arrayBuffer();
  return await getCtx().decodeAudioData(buf.slice(0));
}

/** Decoded duration of a data-URL / blob-URL audio clip, in whole ms. */
export async function measureAudioMs(dataUrlOrBlobUrl: string): Promise<number> {
  const audio = await decodeAudio(dataUrlOrBlobUrl);
  return Math.round((audio.duration || 0) * 1000);
}
